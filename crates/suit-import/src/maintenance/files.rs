//! Closed database operations only. Never open the original with SQLite.
use crate::{
    Blocker, Result,
    snapshot::{present, read_file, sibling, validate},
};
use std::{
    fs::{self, File, OpenOptions},
    io,
    path::{Path, PathBuf},
};

pub(super) type Hash = [u8; 32];

pub(super) fn closed(path: &Path) -> Result<()> {
    for suffix in ["-wal", "-shm", "-journal"] {
        if present(&sibling(path, suffix))? {
            return Err(Blocker::Busy);
        }
    }
    Ok(())
}

pub(super) fn hash(path: &Path) -> Result<Hash> {
    closed(path)?;
    let hash = read_file(path, &[], io::sink())?;
    closed(path)?;
    Ok(hash)
}

pub(super) fn copy(from: &Path, to: &Path, protected: &[PathBuf]) -> Result<Hash> {
    closed(from)?;
    let mut dst = File::create_new(to)?;
    let expected = read_file(from, protected, &mut dst)?;
    dst.sync_all()?;
    drop(dst);
    if hash(to)? != expected || hash(from)? != expected {
        return Err(Blocker::SourceChanged);
    }
    Ok(expected)
}

// Windows denies existing and new writers. Allow delete sharing only for
// files we have to rename, never for a v1 source or a recovery backup.
pub(super) fn guard(path: &Path, expected: Hash, _rename: bool) -> Result<File> {
    let mut options = OpenOptions::new();
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        options.share_mode(if _rename { 5 } else { 1 });
    }
    validate(path, &[])?;
    let file = options.read(true).open(path).map_err(|_| Blocker::Busy)?;
    if hash(path)? != expected
        || same_file::Handle::from_file(file.try_clone()?)? != same_file::Handle::from_path(path)?
    {
        return Err(Blocker::SourceChanged);
    }
    Ok(file)
}

pub(super) fn directory(path: &Path) -> Result<()> {
    if !path.is_absolute()
        || path
            .components()
            .any(|c| c == std::path::Component::ParentDir)
    {
        return Err(Blocker::UnsafePath);
    }
    for p in path.ancestors().filter(|p| p.has_root()) {
        let meta = fs::symlink_metadata(p)?;
        if !meta.is_dir() || meta.is_symlink() {
            return Err(Blocker::UnsafePath);
        }
        #[cfg(windows)]
        if std::os::windows::fs::MetadataExt::file_attributes(&meta) & 0x400 != 0 {
            return Err(Blocker::UnsafePath);
        }
    }
    Ok(())
}

pub(super) fn sync_dir(_path: &Path) -> Result<()> {
    #[cfg(unix)]
    File::open(_path)?.sync_all()?;
    Ok(())
}

pub(super) fn publish(from: &Path, to: &Path, replace: bool) -> Result<()> {
    closed(to)?;
    if replace {
        fs::rename(from, to)?;
    } else {
        let mut staged = tempfile::TempPath::try_from_path(from)?;
        staged.disable_cleanup(true);
        staged
            .persist_noclobber(to)
            .map_err(|_| Blocker::ExistingTarget)?;
    }
    sync_dir(to.parent().ok_or(Blocker::UnsafePath)?)
}
