//! Background writer: a bounded queue drained by one thread that batches
//! lines into size-rotated files with bounded retention (SQP-072).
//!
//! Producers never block. When the queue is full the line is dropped and
//! counted, and the writer reports the gap as soon as it can.

use std::fs::{self, File, OpenOptions};
use std::io::{self, BufWriter, Write};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::mpsc::{self, Receiver, RecvTimeoutError, SyncSender, TrySendError};
use std::time::Duration;

pub const FILE_PREFIX: &str = "suit-diag-";
pub const FILE_SUFFIX: &str = ".log";
pub const WRITER_THREAD: &str = "suit-diag-writer";

/// Rotation and queue limits.
#[derive(Debug, Clone)]
pub struct Limits {
    /// A file is rotated once it would grow past this size.
    pub max_file_bytes: u64,
    /// Oldest files beyond this count are deleted.
    pub max_files: usize,
    /// Lines buffered between producers and the writer thread.
    pub queue: usize,
}

impl Default for Limits {
    fn default() -> Self {
        Self {
            max_file_bytes: 2 * 1024 * 1024,
            max_files: 10,
            queue: 8_192,
        }
    }
}

pub(crate) enum Msg {
    Line(String),
    Flush(SyncSender<()>),
}

/// Producer side, shared by every thread that logs.
pub(crate) struct Queue {
    tx: SyncSender<Msg>,
    pub dropped: Arc<AtomicU64>,
    pub dropped_total: Arc<AtomicU64>,
    pub written: Arc<AtomicU64>,
}

impl Queue {
    pub fn submit(&self, line: String) {
        match self.tx.try_send(Msg::Line(line)) {
            Ok(()) => {}
            Err(TrySendError::Full(_) | TrySendError::Disconnected(_)) => {
                self.dropped.fetch_add(1, Ordering::Relaxed);
                self.dropped_total.fetch_add(1, Ordering::Relaxed);
            }
        }
    }

    /// Waits until every line queued so far is on disk, up to `timeout`.
    pub fn flush(&self, timeout: Duration) -> bool {
        if std::thread::current().name() == Some(WRITER_THREAD) {
            return false;
        }
        let (ack_tx, ack_rx) = mpsc::sync_channel(1);
        // A blocking send here is fine: flush is only called off the hot path
        // (export, shutdown, panic), and the writer drains continuously.
        if self.tx.send(Msg::Flush(ack_tx)).is_err() {
            return false;
        }
        ack_rx.recv_timeout(timeout).is_ok()
    }
}

/// Files of this log, oldest first (names sort chronologically).
pub fn log_files(dir: &Path) -> io::Result<Vec<PathBuf>> {
    let mut files: Vec<PathBuf> = fs::read_dir(dir)?
        .filter_map(|e| e.ok())
        .map(|e| e.path())
        .filter(|p| {
            p.file_name()
                .and_then(|n| n.to_str())
                .is_some_and(|n| n.starts_with(FILE_PREFIX) && n.ends_with(FILE_SUFFIX))
        })
        .collect();
    files.sort();
    Ok(files)
}

struct Writer {
    dir: PathBuf,
    limits: Limits,
    file: Option<BufWriter<File>>,
    size: u64,
    now: fn() -> i64,
}

impl Writer {
    fn open_current(&mut self) -> io::Result<()> {
        // Keep appending to the newest file while it has room, so many short
        // sessions do not each burn a whole retention slot.
        if let Some(last) = log_files(&self.dir)?.pop() {
            let size = fs::metadata(&last)?.len();
            if size < self.limits.max_file_bytes {
                let f = OpenOptions::new().append(true).open(&last)?;
                self.file = Some(BufWriter::with_capacity(64 * 1024, f));
                self.size = size;
                return Ok(());
            }
        }
        self.new_file()
    }

    fn new_file(&mut self) -> io::Result<()> {
        if let Some(mut f) = self.file.take() {
            f.flush()?;
        }
        // Names must sort after every existing file, even if the clock moved
        // backwards or several files were created within one millisecond.
        let newest = log_files(&self.dir)?
            .last()
            .and_then(|p| p.file_name()?.to_str().map(str::to_owned))
            .and_then(|n| {
                n[FILE_PREFIX.len()..n.len() - FILE_SUFFIX.len()]
                    .parse::<i64>()
                    .ok()
            });
        let mut ms = (self.now)().max(newest.map_or(0, |n| n + 1));
        let path = loop {
            let p = self.dir.join(format!("{FILE_PREFIX}{ms:015}{FILE_SUFFIX}"));
            if !p.exists() {
                break p;
            }
            ms += 1;
        };
        let f = OpenOptions::new()
            .create_new(true)
            .append(true)
            .open(&path)?;
        self.file = Some(BufWriter::with_capacity(64 * 1024, f));
        self.size = 0;
        self.prune()
    }

    fn prune(&self) -> io::Result<()> {
        let files = log_files(&self.dir)?;
        let excess = files.len().saturating_sub(self.limits.max_files.max(1));
        for old in &files[..excess] {
            fs::remove_file(old)?;
        }
        Ok(())
    }

    fn write_line(&mut self, line: &str) -> io::Result<()> {
        let len = u64::try_from(line.len())
            .unwrap_or(u64::MAX)
            .saturating_add(1);
        if self.file.is_none() || (self.size > 0 && self.size + len > self.limits.max_file_bytes) {
            self.new_file()?;
        }
        if let Some(f) = self.file.as_mut() {
            f.write_all(line.as_bytes())?;
            f.write_all(b"\n")?;
            self.size += len;
        }
        Ok(())
    }

    fn flush(&mut self) -> io::Result<()> {
        match self.file.as_mut() {
            Some(f) => f.flush(),
            None => Ok(()),
        }
    }
}

/// Starts the writer thread for `dir` and returns the producer queue.
pub(crate) fn spawn(
    dir: &Path,
    limits: Limits,
    now: fn() -> i64,
    gap_line: fn(u64) -> String,
) -> io::Result<Queue> {
    fs::create_dir_all(dir)?;
    let (tx, rx) = mpsc::sync_channel(limits.queue.max(1));
    let queue = Queue {
        tx,
        dropped: Arc::new(AtomicU64::new(0)),
        dropped_total: Arc::new(AtomicU64::new(0)),
        written: Arc::new(AtomicU64::new(0)),
    };
    let mut writer = Writer {
        dir: dir.to_path_buf(),
        limits,
        file: None,
        size: 0,
        now,
    };
    writer.open_current()?;
    let dropped = queue.dropped.clone();
    let written = queue.written.clone();
    std::thread::Builder::new()
        .name(WRITER_THREAD.into())
        .spawn(move || run(writer, rx, dropped, written, gap_line))?;
    Ok(queue)
}

fn run(
    mut w: Writer,
    rx: Receiver<Msg>,
    dropped: Arc<AtomicU64>,
    written: Arc<AtomicU64>,
    gap_line: fn(u64) -> String,
) {
    let mut dirty = false;
    loop {
        let msg = match rx.recv_timeout(Duration::from_millis(500)) {
            Ok(m) => m,
            Err(RecvTimeoutError::Timeout) => {
                if dirty {
                    let _ = w.flush();
                    dirty = false;
                }
                continue;
            }
            Err(RecvTimeoutError::Disconnected) => break,
        };
        // Drain whatever is queued as one batch, then flush once.
        let mut next = Some(msg);
        while let Some(m) = next.take() {
            match m {
                Msg::Line(line) => {
                    let gap = dropped.swap(0, Ordering::Relaxed);
                    if gap > 0 && w.write_line(&gap_line(gap)).is_ok() {
                        written.fetch_add(1, Ordering::Relaxed);
                    }
                    if w.write_line(&line).is_ok() {
                        written.fetch_add(1, Ordering::Relaxed);
                        dirty = true;
                    }
                }
                Msg::Flush(ack) => {
                    let _ = w.flush();
                    dirty = false;
                    let _ = ack.send(());
                }
            }
            next = rx.try_recv().ok();
        }
        if dirty {
            let _ = w.flush();
            dirty = false;
        }
    }
    let _ = w.flush();
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fixed_now() -> i64 {
        1_798_051_129_000
    }

    fn gap(n: u64) -> String {
        format!("GAP {n}")
    }

    #[test]
    fn rotates_by_size_and_keeps_only_the_newest_files() {
        let dir = tempfile::tempdir().unwrap();
        let limits = Limits {
            max_file_bytes: 100,
            max_files: 3,
            queue: 64,
        };
        let q = spawn(dir.path(), limits, fixed_now, gap).unwrap();
        for i in 0..40 {
            q.submit(format!("line {i:03} {}", "x".repeat(20)));
        }
        assert!(q.flush(Duration::from_secs(5)));
        let files = log_files(dir.path()).unwrap();
        assert_eq!(files.len(), 3, "retention is bounded");
        let mut all = String::new();
        for f in &files {
            let text = fs::read_to_string(f).unwrap();
            assert!(u64::try_from(text.len()).unwrap() <= 100, "{f:?} too big");
            all.push_str(&text);
        }
        assert!(all.contains("line 039"), "newest lines are kept");
        assert!(!all.contains("line 000"), "oldest lines are pruned");
        let pos: Vec<usize> = (33..40)
            .map(|i| all.find(&format!("line {i:03}")).unwrap())
            .collect();
        assert!(
            pos.windows(2).all(|w| w[0] < w[1]),
            "files sort chronologically"
        );
    }

    #[test]
    fn reopens_the_newest_file_while_it_has_room() {
        let dir = tempfile::tempdir().unwrap();
        let q = spawn(dir.path(), Limits::default(), fixed_now, gap).unwrap();
        q.submit("first session".into());
        assert!(q.flush(Duration::from_secs(5)));
        drop(q);
        let q = spawn(dir.path(), Limits::default(), fixed_now, gap).unwrap();
        q.submit("second session".into());
        assert!(q.flush(Duration::from_secs(5)));
        let files = log_files(dir.path()).unwrap();
        assert_eq!(files.len(), 1);
        let text = fs::read_to_string(&files[0]).unwrap();
        assert_eq!(text, "first session\nsecond session\n");
    }

    #[test]
    fn a_full_queue_drops_and_reports_the_gap_without_blocking() {
        let (tx, rx) = mpsc::sync_channel(1);
        let q = Queue {
            tx,
            dropped: Arc::new(AtomicU64::new(0)),
            dropped_total: Arc::new(AtomicU64::new(0)),
            written: Arc::new(AtomicU64::new(0)),
        };
        q.submit("a".into());
        q.submit("b".into());
        q.submit("c".into());
        assert_eq!(q.dropped.load(Ordering::Relaxed), 2);
        assert_eq!(q.dropped_total.load(Ordering::Relaxed), 2);
        drop(rx);

        // The writer turns the counter into a visible gap line.
        let dir = tempfile::tempdir().unwrap();
        let q = spawn(dir.path(), Limits::default(), fixed_now, gap).unwrap();
        q.dropped.store(7, Ordering::Relaxed);
        q.submit("after".into());
        assert!(q.flush(Duration::from_secs(5)));
        let text = fs::read_to_string(&log_files(dir.path()).unwrap()[0]).unwrap();
        assert_eq!(text, "GAP 7\nafter\n");
    }
}
