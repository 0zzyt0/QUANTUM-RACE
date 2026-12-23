//! SUIT diagnostic log (SQP-072).
//!
//! A [`tracing`] subscriber that writes every SUIT event (and warnings or
//! errors from dependencies) to a persistent, size-rotated log with bounded
//! retention, so a failure seen during a live stream can be exported from the
//! UI and attached to a bug report.
//!
//! - **Never blocks the caller.** Events are formatted on the calling thread
//!   and handed to a bounded queue; one background thread batches them to
//!   disk. A full queue drops the line and the log records the gap.
//! - **Secret-free.** Secret-named fields are dropped, credentials inside text
//!   are masked ([`redact::scrub`]) and Twitch user ids are pseudonymized with
//!   a per-install salt that is never exported.
//! - **Readable.** One line per event: Europe/Madrid local time with offset,
//!   level, target, message and `key=value` fields.
//!
//! Targets used by SUIT itself start with `suit` (for example `suit::live`,
//! `suit::economy`); those are kept from `INFO` up. Everything else is kept
//! from `WARN` up.

pub mod redact;

mod format;
mod writer;

use std::fs;
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};
use std::sync::OnceLock;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde::Serialize;
use tracing::span::{Attributes, Id, Record};
use tracing::{Event, Level, Metadata, Subscriber};

pub use format::{madrid_offset_minutes, timestamp};
pub use writer::Limits;

/// Name of the file that holds the pseudonymization salt (never exported).
const SALT_FILE: &str = "pseudonym-salt";

fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .ok()
        .and_then(|d| i64::try_from(d.as_millis()).ok())
        .unwrap_or(0)
}

fn gap_line(n: u64) -> String {
    format!(
        "{} WARN  suit::diag | diagnostic queue full: {n} line(s) dropped",
        timestamp(now_ms())
    )
}

/// The installed log. Obtain it with [`handle`].
pub struct DiagLog {
    dir: PathBuf,
    salt: Vec<u8>,
    queue: writer::Queue,
    started_ms: i64,
}

/// What the UI shows about the log.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DiagStatus {
    pub active: bool,
    pub files: usize,
    pub total_bytes: u64,
    pub max_bytes: u64,
    pub lines_written: u64,
    pub lines_dropped: u64,
    pub session_started_ms: i64,
}

/// Result of an export.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ExportInfo {
    pub file_name: String,
    pub size_bytes: u64,
    pub files: usize,
    pub exported_at_ms: i64,
}

static LOG: OnceLock<DiagLog> = OnceLock::new();
static MAX_BYTES: AtomicU64 = AtomicU64::new(0);

/// The installed diagnostic log, if [`install`] succeeded.
pub fn handle() -> Option<&'static DiagLog> {
    LOG.get()
}

fn load_salt(dir: &Path) -> io::Result<Vec<u8>> {
    let path = dir.join(SALT_FILE);
    match fs::read(&path) {
        Ok(salt) if salt.len() >= 16 => Ok(salt),
        _ => {
            let salt = uuid::Uuid::new_v4().as_bytes().to_vec();
            fs::write(&path, &salt)?;
            Ok(salt)
        }
    }
}

impl DiagLog {
    /// Opens (or continues) the log in `dir` without installing it globally.
    pub fn open(dir: &Path, limits: Limits) -> io::Result<Self> {
        fs::create_dir_all(dir)?;
        let salt = load_salt(dir)?;
        let max = u64::try_from(limits.max_files)
            .unwrap_or(u64::MAX)
            .saturating_mul(limits.max_file_bytes);
        MAX_BYTES.store(max, Ordering::Relaxed);
        let queue = writer::spawn(dir, limits, now_ms, gap_line)?;
        Ok(Self {
            dir: dir.to_path_buf(),
            salt,
            queue,
            started_ms: now_ms(),
        })
    }

    pub fn dir(&self) -> &Path {
        &self.dir
    }

    /// Formats and queues one event. Never blocks.
    fn record(&self, event: &Event<'_>) {
        let meta = event.metadata();
        let mut v = format::LineVisitor::new(&self.salt);
        event.record(&mut v);
        self.queue
            .submit(format::line(now_ms(), meta.level(), meta.target(), &v));
    }

    /// Waits for queued lines to reach the disk.
    pub fn flush(&self, timeout: Duration) -> bool {
        self.queue.flush(timeout)
    }

    pub fn status(&self) -> DiagStatus {
        let (files, total_bytes) = writer::log_files(&self.dir)
            .map(|fs_| {
                let bytes = fs_
                    .iter()
                    .filter_map(|p| fs::metadata(p).ok())
                    .map(|m| m.len())
                    .sum();
                (fs_.len(), bytes)
            })
            .unwrap_or((0, 0));
        DiagStatus {
            active: true,
            files,
            total_bytes,
            max_bytes: MAX_BYTES.load(Ordering::Relaxed),
            lines_written: self.queue.written.load(Ordering::Relaxed),
            lines_dropped: self.queue.dropped_total.load(Ordering::Relaxed),
            session_started_ms: self.started_ms,
        }
    }

    /// Writes `header` and then every retained log file, oldest first, into
    /// `dest`. Blocking: call it off the async runtime.
    pub fn export_to(&self, dest: &Path, header: &str) -> io::Result<ExportInfo> {
        self.flush(Duration::from_secs(3));
        let files = writer::log_files(&self.dir)?;
        let tmp = dest.with_extension("partial");
        {
            let mut out = io::BufWriter::new(fs::File::create(&tmp)?);
            for line in header.lines() {
                writeln!(out, "# {}", redact::scrub(line))?;
            }
            writeln!(out, "# files: {}", files.len())?;
            let mut buf = Vec::new();
            for f in &files {
                buf.clear();
                // A file can be pruned between listing and reading.
                match fs::File::open(f) {
                    Ok(mut h) => {
                        h.read_to_end(&mut buf)?;
                    }
                    Err(e) if e.kind() == io::ErrorKind::NotFound => continue,
                    Err(e) => return Err(e),
                }
                out.write_all(&buf)?;
            }
            out.flush()?;
        }
        fs::rename(&tmp, dest)?;
        Ok(ExportInfo {
            file_name: dest
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or_default()
                .to_owned(),
            size_bytes: fs::metadata(dest)?.len(),
            files: files.len(),
            exported_at_ms: now_ms(),
        })
    }
}

/// The `tracing` subscriber that feeds the installed [`DiagLog`].
pub struct DiagSubscriber {
    log: &'static DiagLog,
    next_span: AtomicU64,
}

fn wanted(meta: &Metadata<'_>) -> bool {
    if meta.target().starts_with("suit") {
        *meta.level() <= Level::INFO
    } else {
        *meta.level() <= Level::WARN
    }
}

impl Subscriber for DiagSubscriber {
    fn enabled(&self, meta: &Metadata<'_>) -> bool {
        wanted(meta)
    }

    fn max_level_hint(&self) -> Option<tracing::level_filters::LevelFilter> {
        Some(tracing::level_filters::LevelFilter::INFO)
    }

    fn new_span(&self, _span: &Attributes<'_>) -> Id {
        Id::from_u64(self.next_span.fetch_add(1, Ordering::Relaxed).max(1))
    }

    fn record(&self, _span: &Id, _values: &Record<'_>) {}

    fn record_follows_from(&self, _span: &Id, _follows: &Id) {}

    fn event(&self, event: &Event<'_>) {
        self.log.record(event);
    }

    fn enter(&self, _span: &Id) {}

    fn exit(&self, _span: &Id) {}
}

/// Opens the log in `dir`, installs it as the process-wide `tracing`
/// subscriber and adds a panic hook that logs the panic and flushes.
///
/// Fails if a log or another global subscriber is already installed.
pub fn install(dir: &Path, limits: Limits) -> io::Result<&'static DiagLog> {
    let log = DiagLog::open(dir, limits)?;
    LOG.set(log)
        .map_err(|_| io::Error::other("diagnostic log already installed"))?;
    let log = LOG
        .get()
        .ok_or_else(|| io::Error::other("diagnostic log missing"))?;
    let subscriber = DiagSubscriber {
        log,
        next_span: AtomicU64::new(1),
    };
    tracing::subscriber::set_global_default(subscriber)
        .map_err(|_| io::Error::other("a tracing subscriber is already installed"))?;
    let previous = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        let location = info
            .location()
            .map(|l| format!("{}:{}", l.file(), l.line()))
            .unwrap_or_default();
        let payload = info
            .payload()
            .downcast_ref::<&str>()
            .map(|s| (*s).to_owned())
            .or_else(|| info.payload().downcast_ref::<String>().cloned())
            .unwrap_or_default();
        let thread = std::thread::current().name().unwrap_or("?").to_owned();
        tracing::error!(target: "suit::panic", %location, %thread, "panic: {payload}");
        if let Some(log) = handle() {
            log.flush(Duration::from_secs(1));
        }
        previous(info);
    }));
    Ok(log)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn read_all(dir: &Path) -> String {
        writer::log_files(dir)
            .unwrap()
            .iter()
            .map(|f| fs::read_to_string(f).unwrap())
            .collect()
    }

    /// A leaked `&'static` log, so each test gets its own directory.
    fn local_log(dir: &Path) -> &'static DiagLog {
        Box::leak(Box::new(DiagLog::open(dir, Limits::default()).unwrap()))
    }

    #[test]
    fn events_are_written_redacted_and_filtered_by_target_and_level() {
        let dir = tempfile::tempdir().unwrap();
        let log = local_log(dir.path());
        let sub = DiagSubscriber {
            log,
            next_span: AtomicU64::new(1),
        };
        tracing::subscriber::with_default(sub, || {
            tracing::info!(
                target: "suit::live",
                source = "helix",
                user_id = "123456789",
                access_token = "should-not-appear",
                "live gate OPEN"
            );
            tracing::warn!(
                target: "suit::discord",
                error = "POST https://discord.com/api/webhooks/1/abc failed",
                "webhook send failed"
            );
            tracing::info!(target: "suit::economy", "PASS oauth:leaky in message");
            tracing::debug!(target: "suit::live", "debug is not kept");
            tracing::info!(target: "hyper::client", "dependency info is not kept");
            tracing::warn!(target: "hyper::client", "dependency warning is kept");
            let span = tracing::info_span!(target: "suit::x", "span");
            let _g = span.enter();
            tracing::error!(target: "suit::ipc", command = "coin_open", "IPC failed");
        });
        assert!(log.flush(Duration::from_secs(5)));
        let text = read_all(dir.path());
        assert!(
            text.contains("INFO  suit::live | live gate OPEN source=helix"),
            "{text}"
        );
        assert!(
            !text.contains("123456789"),
            "user ids are pseudonymized: {text}"
        );
        assert!(text.contains("user_id=v_"), "{text}");
        assert!(!text.contains("should-not-appear"), "{text}");
        assert!(text.contains("access_token=[REDACTED]"), "{text}");
        assert!(!text.contains("webhooks/1/abc"), "{text}");
        assert!(!text.contains("leaky"), "{text}");
        assert!(!text.contains("debug is not kept"), "{text}");
        assert!(!text.contains("dependency info"), "{text}");
        assert!(text.contains("dependency warning is kept"), "{text}");
        assert!(
            text.contains("ERROR suit::ipc | IPC failed command=coin_open"),
            "{text}"
        );
        assert_eq!(text.lines().count(), 5, "{text}");
        for line in text.lines() {
            assert!(
                line.contains("+01:00 ") || line.contains("+02:00 "),
                "{line}"
            );
        }
    }

    #[test]
    fn export_concatenates_files_with_a_header_and_never_the_salt() {
        let dir = tempfile::tempdir().unwrap();
        let log = local_log(dir.path());
        log.queue.submit("one".into());
        log.queue.submit("two".into());
        let out = tempfile::tempdir().unwrap();
        let dest = out.path().join("export.log");
        let info = log
            .export_to(
                &dest,
                "SUIT diagnostic export\nprofile: PRODUCTION token=abc",
            )
            .unwrap();
        let text = fs::read_to_string(&dest).unwrap();
        assert!(
            text.starts_with(
                "# SUIT diagnostic export\n# profile: PRODUCTION token=[REDACTED]\n# files: 1\n"
            ),
            "{text}"
        );
        assert!(text.ends_with("one\ntwo\n"), "{text}");
        assert_eq!(info.files, 1);
        assert_eq!(info.file_name, "export.log");
        assert_eq!(info.size_bytes, u64::try_from(text.len()).unwrap());
        let salt = fs::read(dir.path().join(SALT_FILE)).unwrap();
        assert!(!text.contains(&hex::encode(&salt)));
        assert!(!out.path().join("export.partial").exists());
        let status = log.status();
        assert!(status.active && status.files == 1 && status.lines_written == 2);
        assert_eq!(status.max_bytes, 10 * 2 * 1024 * 1024);
    }

    #[test]
    fn the_salt_survives_restarts() {
        let dir = tempfile::tempdir().unwrap();
        let a = load_salt(dir.path()).unwrap();
        let b = load_salt(dir.path()).unwrap();
        assert_eq!(a, b);
        assert_eq!(a.len(), 16);
    }
}
