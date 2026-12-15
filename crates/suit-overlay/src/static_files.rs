//! The built overlay pages (`apps/suit-overlay/dist`), read into memory at
//! start. Requests are looked up by exact path in this map, so no part of a
//! request ever reaches the file system.

use std::collections::HashMap;
use std::path::Path;

use crate::OverlayError;

const MAX_FILES: usize = 1024;
const MAX_TOTAL_BYTES: u64 = 64 * 1024 * 1024;
const MAX_DEPTH: usize = 4;

pub(crate) struct Asset {
    pub content_type: &'static str,
    pub bytes: axum::body::Bytes,
}

pub(crate) struct StaticFiles {
    pub index_html: axum::body::Bytes,
    /// Keyed by the request path, e.g. `/assets/index-abc.js`.
    pub assets: HashMap<String, Asset>,
}

fn content_type(name: &str) -> Option<&'static str> {
    let ext = name.rsplit_once('.')?.1.to_ascii_lowercase();
    Some(match ext.as_str() {
        "js" | "mjs" => "text/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "json" => "application/json",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "gif" => "image/gif",
        "svg" => "image/svg+xml",
        "woff" => "font/woff",
        "woff2" => "font/woff2",
        "ttf" => "font/ttf",
        "ogg" => "audio/ogg",
        "mp3" => "audio/mpeg",
        "wav" => "audio/wav",
        _ => return None,
    })
}

fn is_safe_segment(s: &str) -> bool {
    !s.is_empty()
        && !s.starts_with('.')
        && s.bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~'))
}

impl StaticFiles {
    pub fn load(dir: &Path) -> Result<Self, OverlayError> {
        let err = |what: String| OverlayError::StaticFiles(what);
        let index_html =
            std::fs::read(dir.join("index.html")).map_err(|e| err(format!("index.html: {e}")))?;
        let mut files = StaticFiles {
            index_html: index_html.into(),
            assets: HashMap::new(),
        };
        let assets = dir.join("assets");
        if assets.is_dir() {
            let mut total = 0u64;
            files.walk(&assets, "/assets", 0, &mut total)?;
        }
        Ok(files)
    }

    fn walk(
        &mut self,
        dir: &Path,
        prefix: &str,
        depth: usize,
        total: &mut u64,
    ) -> Result<(), OverlayError> {
        let err = |what: String| OverlayError::StaticFiles(what);
        if depth > MAX_DEPTH {
            return Err(err("assets nested too deep".into()));
        }
        let entries = std::fs::read_dir(dir).map_err(|e| err(format!("assets: {e}")))?;
        for entry in entries {
            let entry = entry.map_err(|e| err(format!("assets: {e}")))?;
            let Some(name) = entry.file_name().to_str().map(str::to_owned) else {
                continue;
            };
            if !is_safe_segment(&name) {
                continue;
            }
            // symlink_metadata: links are skipped, never followed.
            let meta = entry
                .path()
                .symlink_metadata()
                .map_err(|e| err(format!("assets: {e}")))?;
            let path = format!("{prefix}/{name}");
            if meta.is_dir() {
                self.walk(&entry.path(), &path, depth + 1, total)?;
            } else if meta.is_file() {
                let Some(content_type) = content_type(&name) else {
                    continue;
                };
                *total += meta.len();
                if *total > MAX_TOTAL_BYTES || self.assets.len() >= MAX_FILES {
                    return Err(err("assets too large".into()));
                }
                let bytes = std::fs::read(entry.path()).map_err(|e| err(format!("{path}: {e}")))?;
                self.assets.insert(
                    path,
                    Asset {
                        content_type,
                        bytes: bytes.into(),
                    },
                );
            }
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn loads_known_types_and_skips_the_rest() {
        let dir = tempfile::tempdir().unwrap();
        assert!(StaticFiles::load(dir.path()).is_err());
        std::fs::write(dir.path().join("index.html"), "<html>").unwrap();
        std::fs::create_dir_all(dir.path().join("assets/fonts")).unwrap();
        std::fs::write(dir.path().join("assets/app-1.js"), "x").unwrap();
        std::fs::write(dir.path().join("assets/fonts/a.woff2"), "f").unwrap();
        std::fs::write(dir.path().join("assets/.hidden.js"), "h").unwrap();
        std::fs::write(dir.path().join("assets/notes.exe"), "e").unwrap();
        std::fs::write(dir.path().join("secret.js"), "s").unwrap();
        let files = StaticFiles::load(dir.path()).unwrap();
        let mut keys: Vec<_> = files.assets.keys().cloned().collect();
        keys.sort();
        assert_eq!(keys, ["/assets/app-1.js", "/assets/fonts/a.woff2"]);
        assert_eq!(
            files.assets["/assets/app-1.js"].content_type,
            "text/javascript; charset=utf-8"
        );
    }
}
