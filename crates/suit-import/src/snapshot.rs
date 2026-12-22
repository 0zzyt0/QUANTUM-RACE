//! Never open an installation with SQLite: even read-only WAL connections can
//! create shared-memory sidecars. Stage main + WAL, **not** the live SHM index,
//! and let SQLite reconstruct it and select committed frames in a private dir.
use crate::{Blocker, Result};
use rusqlite::{
    Connection, OpenFlags,
    backup::{Backup, StepResult},
};
use sha2::{Digest, Sha256};
use std::{
    fs::{self, File},
    io::{self, Read, Write},
    path::{Component, Path, PathBuf},
};
use tempfile::TempDir;

type Hash = [u8; 32];

pub(crate) struct Snapshot {
    dir: TempDir,
    main: Hash,
    wal: Option<Hash>,
}

pub(crate) fn sibling(path: &Path, suffix: &str) -> PathBuf {
    let mut name = path.as_os_str().to_owned();
    name.push(suffix);
    name.into()
}

// Reserve even future staging paths. Do not rely on canonicalize(), which
// requires an existing entry and can return a verbatim Windows path.
#[cfg(windows)]
fn windows_key(path: &Path) -> Result<PathBuf> {
    let mut key = PathBuf::new();
    for component in path.components() {
        match component {
            Component::Prefix(prefix) => match prefix.kind() {
                std::path::Prefix::Disk(drive) | std::path::Prefix::VerbatimDisk(drive) => {
                    key.push(format!("{}:", char::from(drive.to_ascii_uppercase())));
                }
                // Refuse device namespaces and network shares during local inspection.
                _ => return Err(Blocker::UnsafePath),
            },
            Component::Normal(name) => {
                let name = name.to_str().ok_or(Blocker::UnsafePath)?;
                if name.contains(':') || name.ends_with([' ', '.']) {
                    return Err(Blocker::UnsafePath);
                }
                key.push(name.to_uppercase());
            }
            Component::RootDir => key.push(std::path::MAIN_SEPARATOR_STR),
            _ => return Err(Blocker::UnsafePath),
        }
    }
    Ok(key)
}

pub(crate) fn validate(path: &Path, protected: &[PathBuf]) -> Result<()> {
    if !path.is_absolute() || path.components().any(|c| c == Component::ParentDir) {
        return Err(Blocker::UnsafePath);
    }
    #[cfg(windows)]
    let key = windows_key(path)?;
    for part in path.ancestors() {
        #[cfg(windows)]
        if !part.has_root() {
            continue; // C: is a drive-relative location, not the parent of C:\.
        }
        let meta = fs::symlink_metadata(part)?;
        if meta.is_symlink() {
            return Err(Blocker::UnsafePath);
        }
        #[cfg(windows)]
        {
            use std::os::windows::fs::MetadataExt;
            if meta.file_attributes() & 0x400 != 0 {
                // reparse points, including junctions
                return Err(Blocker::UnsafePath);
            }
        }
    }
    let meta = fs::metadata(path)?;
    if !meta.is_file() {
        return Err(Blocker::UnsafePath);
    }
    #[cfg(unix)]
    if std::os::unix::fs::MetadataExt::nlink(&meta) != 1 {
        return Err(Blocker::UnsafePath);
    }
    let canonical = path.canonicalize()?;
    for reserved in protected {
        if !reserved.is_absolute() || path.starts_with(reserved) {
            return Err(Blocker::UnsafePath);
        }
        #[cfg(windows)]
        if key.starts_with(windows_key(reserved)?) {
            return Err(Blocker::UnsafePath);
        }
        if reserved.try_exists()?
            && (canonical.starts_with(reserved.canonicalize()?)
                || same_file::is_same_file(path, reserved)?)
        {
            return Err(Blocker::UnsafePath);
        }
    }
    Ok(())
}

// Bound each pass to the initially observed length, even for an active writer.
pub(crate) fn read_file(path: &Path, protected: &[PathBuf], mut out: impl Write) -> Result<Hash> {
    validate(path, protected)?;
    let file = File::open(path)?;
    let opened = same_file::Handle::from_file(file.try_clone()?)?;
    if !file.metadata()?.is_file() || opened != same_file::Handle::from_path(path)? {
        return Err(Blocker::SourceChanged);
    }
    let len = file.metadata()?.len();
    let mut reader = file.take(len);
    let mut digest = Sha256::new();
    let mut buf = [0; 32768];
    while reader.limit() > 0 {
        let n = reader.read(&mut buf)?;
        if n == 0 {
            return Err(Blocker::SourceChanged);
        }
        digest.update(&buf[..n]);
        out.write_all(&buf[..n])?;
    }
    if reader.get_ref().metadata()?.len() != len || opened != same_file::Handle::from_path(path)? {
        return Err(Blocker::SourceChanged);
    }
    Ok(digest.finalize().into())
}

// Reject broken links too. Path::try_exists follows the final link.
pub(crate) fn present(path: &Path) -> Result<bool> {
    match fs::symlink_metadata(path) {
        Ok(meta) if meta.is_symlink() => Err(Blocker::UnsafePath),
        Ok(_) => Ok(true),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(false),
        Err(_) => Err(Blocker::NeedsBackup),
    }
}

// SQLite stops at the first invalid frame and may still return a healthy,
// older database. Check the entire private WAL before SQLite sees the copy.
// Non-cryptographic rolling checksum from sqlite.org/fileformat2.html#walformat.
// The magic selects input word order. Stored sums are always big endian.
fn wal_sum(bytes: &[u8], big_endian: bool, sum: &mut [u32; 2]) {
    let word = if big_endian {
        u32::from_be_bytes
    } else {
        u32::from_le_bytes
    };
    for pair in bytes.as_chunks::<8>().0 {
        let a = word(pair[..4].try_into().unwrap());
        let b = word(pair[4..].try_into().unwrap());
        sum[0] = sum[0].wrapping_add(a).wrapping_add(sum[1]);
        sum[1] = sum[1].wrapping_add(b).wrapping_add(sum[0]);
    }
}

fn check_wal(staged: &Path) -> Result<()> {
    let mut wal = io::BufReader::new(File::open(sibling(staged, "-wal"))?);
    let len = wal.get_ref().metadata()?.len();
    if len == 0 {
        return Ok(());
    }
    let mut db = [0; 20];
    File::open(staged)?.read_exact(&mut db)?;
    let mut header = [0; 32];
    wal.read_exact(&mut header)?;
    let big_endian = match u32::from_be_bytes(header[..4].try_into().unwrap()) {
        0x377f0682 => false,
        0x377f0683 => true,
        _ => return Err(Blocker::NeedsBackup),
    };
    let size = u32::from_be_bytes(header[8..12].try_into().unwrap());
    let main_size = match u16::from_be_bytes([db[16], db[17]]) {
        1 => 65536,
        n => u32::from(n),
    };
    let frame_len = u64::from(size) + 24;
    let mut sum = [0; 2];
    wal_sum(&header[..24], big_endian, &mut sum);
    if db[18..] != [2, 2]
        || header[4..8] != 3007000_u32.to_be_bytes()
        || size != main_size
        || size < 512
        || !size.is_power_of_two()
        || !(len - 32).is_multiple_of(frame_len)
        || header[24..28] != sum[0].to_be_bytes()
        || header[28..] != sum[1].to_be_bytes()
    {
        return Err(Blocker::NeedsBackup);
    }
    let mut frame = [0; 24];
    let mut page = vec![0; size as usize];
    for _ in 0..(len - 32) / frame_len {
        wal.read_exact(&mut frame)?;
        wal.read_exact(&mut page)?;
        // A reused WAL may retain frames from an older generation. Require a
        // standalone backup rather than guessing which tail is safe to omit.
        if frame[..4] == [0; 4] || frame[8..16] != header[16..24] {
            return Err(Blocker::NeedsBackup);
        }
        wal_sum(&frame[..8], big_endian, &mut sum);
        wal_sum(&page, big_endian, &mut sum);
        if frame[16..20] != sum[0].to_be_bytes() || frame[20..] != sum[1].to_be_bytes() {
            return Err(Blocker::NeedsBackup);
        }
    }
    Ok(())
}

fn check_journals(path: &Path, protected: &[PathBuf]) -> Result<()> {
    // Refuse an interrupted rollback transaction, never attempt recovery.
    if present(&sibling(path, "-journal"))? {
        return Err(Blocker::NeedsBackup);
    }
    let shm = sibling(path, "-shm");
    if present(&shm)? {
        validate(&shm, protected)?;
    }
    Ok(())
}

impl Snapshot {
    pub fn path(&self) -> PathBuf {
        self.dir.path().join("review.sqlite")
    }

    pub fn prepare(path: &Path, protected: &[PathBuf]) -> Result<Self> {
        if protected.is_empty() {
            return Err(Blocker::UnsafePath);
        }
        check_journals(path, protected)?;
        let mut temp = tempfile::Builder::new();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            temp.permissions(fs::Permissions::from_mode(0o700));
        }
        let dir = temp.prefix("suit-inspect-").tempdir()?;
        let staged = dir.path().join("source.sqlite");
        let main = read_file(path, protected, File::create_new(&staged)?)?;
        let wal_path = sibling(path, "-wal");
        let wal = if present(&wal_path)? {
            Some(read_file(
                &wal_path,
                protected,
                File::create_new(sibling(&staged, "-wal"))?,
            )?)
        } else {
            None
        };
        let snapshot = Self { dir, main, wal };
        snapshot.check(path, protected)?;
        if snapshot.wal.is_some() {
            check_wal(&staged)?;
        }
        let src = Connection::open_with_flags(
            &staged,
            OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NOFOLLOW,
        )?;
        src.execute_batch("PRAGMA trusted_schema=OFF; PRAGMA query_only=ON;")?;
        let mut dst = Connection::open(snapshot.path())?;
        dst.execute_batch("PRAGMA trusted_schema=OFF;")?;
        {
            let backup = Backup::new(&src, &mut dst)?;
            if backup.step(-1)? != StepResult::Done {
                return Err(Blocker::NeedsBackup);
            }
        }
        let mode: String = dst.query_row("PRAGMA journal_mode=DELETE", [], |row| row.get(0))?;
        if mode != "delete" {
            return Err(Blocker::NeedsBackup);
        }
        dst.close().map_err(|_| Blocker::NeedsBackup)?;
        Ok(snapshot)
    }

    pub fn check(&self, path: &Path, protected: &[PathBuf]) -> Result<()> {
        check_journals(path, protected)?;
        let wal = sibling(path, "-wal");
        if self.main != read_file(path, protected, io::sink())?
            || self.wal.is_some() != present(&wal)?
            || (self.wal.is_some() && self.wal != Some(read_file(&wal, protected, io::sink())?))
        {
            return Err(Blocker::SourceChanged);
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(windows)]
    #[test]
    fn windows_reserves_future_staging_paths_by_component() {
        let root = windows_key(Path::new(r"C:\SUIT\Staging")).unwrap();
        let child = windows_key(Path::new(r"\\?\c:\suit\STAGING\copy.sqlite")).unwrap();
        assert!(child.starts_with(&root));
        assert!(
            !windows_key(Path::new(r"C:\SUIT\staging2\db"))
                .unwrap()
                .starts_with(&root)
        );
        assert!(windows_key(Path::new(r"C:\SUIT\db:stream")).is_err());
    }

    #[test]
    fn new_receipt_alone_invalidates_both_rollback_and_wal_reviews() {
        for journal in ["DELETE", "WAL"] {
            let dir = tempfile::tempdir().unwrap();
            let source = dir.path().join("v1.sqlite");
            let protected = [dir.path().join("suit.sqlite")];
            let db = Connection::open(&source).unwrap();
            db.pragma_update(None, "journal_mode", journal).unwrap();
            db.execute_batch("CREATE TABLE receipts(id TEXT PRIMARY KEY); INSERT INTO receipts VALUES ('before')").unwrap();
            let review = Snapshot::prepare(&source, &protected).unwrap();
            db.execute("INSERT INTO receipts VALUES ('after')", [])
                .unwrap();
            assert_eq!(
                review.check(&source, &protected),
                Err(Blocker::SourceChanged)
            );
            let path = review.path();
            drop(review);
            assert!(!path.exists());
        }
    }
}
