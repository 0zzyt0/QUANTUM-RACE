//! Desktop wiring of the OBS overlay server (SQP-016, ADR-0023 §8).
//!
//! - The per-scope keys live in `overlay.<profile>.json` in the data folder
//!   (owner-only where the OS supports it, as v1 `overlay.json`). They are
//!   never logged; the UI gets them only inside the OBS URLs the streamer
//!   copies.
//! - The app keeps working without OBS: if the port is taken or the pages
//!   are missing, the status says why and `overlay_restart` retries.

use std::path::{Path, PathBuf};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use suit_core::{DataEnvironment, Error, ErrorCode, Result};
use suit_overlay::{
    AlertSoundStore, BannerImageStore, DEFAULT_OVERLAY_PORT, OverlayHub, OverlayKeys,
    OverlayRejection, OverlayServer, RaceMusicStore, ServerConfig, View,
};
use tokio::sync::Mutex;

/// A key file is well under a kilobyte; anything bigger is not ours.
const MAX_FILE_BYTES: u64 = 8192;
/// How often the balance overlay is refreshed from the database.
pub const BALANCE_REFRESH: Duration = Duration::from_secs(5);

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct OverlayFile {
    pub port: u16,
    pub keys: OverlayKeys,
}

pub fn file_path(dir: &Path, environment: DataEnvironment) -> PathBuf {
    dir.join(match environment {
        DataEnvironment::Demo => "overlay.demo.json",
        DataEnvironment::Production => "overlay.production.json",
    })
}

fn storage_error(what: &str) -> Error {
    Error::internal(format!("overlay key file {what} failed"))
}

/// `Ok(None)` when there is no file yet or its content is damaged (the keys
/// are then regenerated, as v1 does: the OBS sources need the new URLs).
/// A read failure is an error, not a reason to replace working keys.
fn load_file(path: &Path) -> Result<Option<OverlayFile>> {
    let meta = match std::fs::metadata(path) {
        Ok(m) => m,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(_) => return Err(storage_error("read")),
    };
    if !meta.is_file() {
        return Err(storage_error("read"));
    }
    if meta.len() > MAX_FILE_BYTES {
        tracing::warn!("overlay key file damaged; new keys will be generated");
        return Ok(None);
    }
    let bytes = std::fs::read(path).map_err(|_| storage_error("read"))?;
    match serde_json::from_slice::<OverlayFile>(&bytes) {
        Ok(f) if f.keys.validate().is_ok() && f.port != 0 => Ok(Some(f)),
        _ => {
            tracing::warn!("overlay key file damaged; new keys will be generated");
            Ok(None)
        }
    }
}

/// A fresh temporary file of our own (`create_new`, owner-only on Unix),
/// written, synced and closed, then renamed over the key file. Only the file
/// this call created is ever removed. On Windows the data folder is already
/// per user.
fn save_file(path: &Path, file: &OverlayFile) -> Result<()> {
    use std::io::Write;
    let dir = path.parent().ok_or_else(|| storage_error("write"))?;
    std::fs::create_dir_all(dir).map_err(|_| storage_error("write"))?;
    let name = path
        .file_name()
        .and_then(|n| n.to_str())
        .ok_or_else(|| storage_error("write"))?;
    let tmp = dir.join(format!(".{name}.{}.tmp", uuid::Uuid::new_v4().simple()));
    let bytes = serde_json::to_vec_pretty(file).map_err(|_| storage_error("write"))?;
    let mut options = std::fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
    // Nothing was created if this fails: there is nothing to clean up.
    let mut handle = options.open(&tmp).map_err(|_| storage_error("write"))?;
    let written = handle.write_all(&bytes).and_then(|()| handle.sync_all());
    drop(handle);
    if written.is_err() {
        let _ = std::fs::remove_file(&tmp);
        return Err(storage_error("write"));
    }
    std::fs::rename(&tmp, path).map_err(|_| {
        let _ = std::fs::remove_file(&tmp);
        storage_error("write")
    })
}

fn load_or_create(path: &Path) -> Result<OverlayFile> {
    if let Some(f) = load_file(path)? {
        return Ok(f);
    }
    let file = OverlayFile {
        port: DEFAULT_OVERLAY_PORT,
        keys: OverlayKeys::generate().map_err(|_| Error::internal("random generator failed"))?,
    };
    save_file(path, &file)?;
    Ok(file)
}

#[derive(Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct OverlayUrl {
    pub view: View,
    pub url: String,
}

/// The URL carries a key: `Debug` (and so any nested formatting of
/// [`OverlayStatus`]) shows it without the query. Only the serialized IPC
/// copy has the full URL.
impl std::fmt::Debug for OverlayUrl {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        let base = self.url.split('?').next().unwrap_or_default();
        f.debug_struct("OverlayUrl")
            .field("view", &self.view)
            .field("url", &format_args!("{base}?token=***"))
            .finish()
    }
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct OverlayStatus {
    pub running: bool,
    pub port: u16,
    /// Why the server is not running (no key in it).
    pub error: Option<String>,
    /// One OBS browser-source URL per view. Each carries its scope's key:
    /// treat it like a password.
    pub urls: Vec<OverlayUrl>,
    /// OBS sources currently rejected for wrong/missing key or scope (`SQP-077`).
    pub rejected_sources: Vec<OverlayRejection>,
}

struct Inner {
    file: Option<OverlayFile>,
    server: Option<OverlayServer>,
    error: Option<String>,
}

/// The overlay server for this profile, plus the hub producers publish to.
pub struct OverlayRuntime {
    path: PathBuf,
    static_dir: PathBuf,
    pub hub: OverlayHub,
    /// The streamer's alert sounds (`alert-sounds/` in the data folder,
    /// shared by both profiles: it is presentation, not data).
    pub sounds: AlertSoundStore,
    /// The streamer's Race songs (`race-music/`, shared the same way).
    pub music: RaceMusicStore,
    /// Profile-scoped banner prize & logo images (`banner-media/<profile>/`, SQP-081).
    pub banner_images: BannerImageStore,
    inner: Mutex<Inner>,
}

impl OverlayRuntime {
    #[cfg(test)]
    pub fn new(data_dir: &Path, environment: DataEnvironment, static_dir: PathBuf) -> Self {
        Self::for_profile(data_dir, environment, static_dir, data_dir)
    }

    pub fn for_profile(
        data_dir: &Path,
        environment: DataEnvironment,
        static_dir: PathBuf,
        connection_dir: &Path,
    ) -> Self {
        let hub = OverlayHub::new();
        let sounds = AlertSoundStore::new(data_dir.join("alert-sounds"));
        // The alerts page learns which kinds have a custom sound from its
        // snapshot (SQP-036).
        crate::alerts::publish_sounds(&hub, &sounds);
        OverlayRuntime {
            path: file_path(connection_dir, environment),
            static_dir,
            hub,
            sounds,
            music: RaceMusicStore::new(data_dir.join("race-music")),
            banner_images: BannerImageStore::new(
                data_dir
                    .join("banner-media")
                    .join(crate::backup::env_slug(environment)),
            ),
            inner: Mutex::new(Inner {
                file: None,
                server: None,
                error: None,
            }),
        }
    }

    fn status_of(inner: &Inner, hub: &OverlayHub) -> OverlayStatus {
        let port = inner
            .server
            .as_ref()
            .map(OverlayServer::port)
            .or(inner.file.as_ref().map(|f| f.port))
            .unwrap_or(DEFAULT_OVERLAY_PORT);
        let urls = inner
            .file
            .as_ref()
            .map(|f| {
                View::ALL
                    .into_iter()
                    .map(|view| OverlayUrl {
                        view,
                        url: format!(
                            "http://127.0.0.1:{port}/overlay/{}?token={}",
                            view.as_str(),
                            f.keys.get(view.scope())
                        ),
                    })
                    .collect()
            })
            .unwrap_or_default();
        OverlayStatus {
            running: inner.server.is_some(),
            port,
            error: inner.error.clone(),
            urls,
            rejected_sources: hub.rejected_sources(),
        }
    }

    pub async fn status(&self) -> OverlayStatus {
        Self::status_of(&*self.inner.lock().await, &self.hub)
    }

    async fn start_locked(&self, inner: &mut Inner) {
        if let Some(server) = inner.server.take() {
            server.close().await;
        }
        let file = match inner.file.clone() {
            Some(f) => f,
            None => match load_or_create(&self.path) {
                Ok(f) => {
                    inner.file = Some(f.clone());
                    f
                }
                Err(e) => {
                    inner.error = Some(e.message);
                    return;
                }
            },
        };
        let config = ServerConfig {
            port: file.port,
            static_dir: self.static_dir.clone(),
            keys: file.keys,
            alert_sounds: Some(self.sounds.clone()),
            race_music: Some(self.music.clone()),
            banner_images: Some(self.banner_images.clone()),
        };
        match suit_overlay::start(config, self.hub.clone()).await {
            Ok(server) => {
                tracing::info!(port = server.port(), "overlay server listening");
                inner.server = Some(server);
                inner.error = None;
            }
            Err(e) => {
                // OverlayError messages never contain a key.
                tracing::warn!(error = %e, "overlay server not started");
                inner.error = Some(e.to_string());
            }
        }
    }

    /// Starts the server, or restarts it (after a port conflict, say).
    pub async fn start(&self) -> OverlayStatus {
        let mut inner = self.inner.lock().await;
        self.hub.clear_all_rejections();
        self.start_locked(&mut inner).await;
        Self::status_of(&inner, &self.hub)
    }

    /// New keys for every scope: each OBS source needs its new URL. The
    /// connected pages are dropped with the old server.
    pub async fn rotate_keys(&self, confirm: bool) -> Result<OverlayStatus> {
        if !confirm {
            return Err(Error::new(
                ErrorCode::InvalidArgument,
                "rotating the overlay keys must be confirmed",
            )
            .with_details(serde_json::json!({ "overlay": "CONFIRMATION_REQUIRED" })));
        }
        let mut inner = self.inner.lock().await;
        let port = inner.file.as_ref().map_or(DEFAULT_OVERLAY_PORT, |f| f.port);
        let file = OverlayFile {
            port,
            keys: OverlayKeys::generate()
                .map_err(|_| Error::internal("random generator failed"))?,
        };
        save_file(&self.path, &file)?;
        inner.file = Some(file);
        self.hub.clear_all_rejections();
        tracing::info!("overlay keys rotated");
        self.start_locked(&mut inner).await;
        Ok(Self::status_of(&inner, &self.hub))
    }

    pub async fn shutdown(&self) {
        if let Some(server) = self.inner.lock().await.server.take() {
            server.close().await;
        }
    }
}

/// Where the built overlay pages are: `SUIT_OVERLAY_DIR`, else the bundled
/// resources in a release build, else the workspace build in development.
pub fn static_dir(resource_dir: Option<PathBuf>) -> PathBuf {
    if let Ok(dir) = std::env::var("SUIT_OVERLAY_DIR") {
        return PathBuf::from(dir);
    }
    if cfg!(debug_assertions) {
        return Path::new(env!("CARGO_MANIFEST_DIR")).join("../../suit-overlay/dist");
    }
    resource_dir.unwrap_or_default().join("overlay")
}

/// The public balance totals (`balance` view): only aggregate numbers.
pub fn balance_payload(
    b: &suit_db::queries::GlobalBalances,
    environment: DataEnvironment,
) -> serde_json::Value {
    serde_json::json!({
        "qc": b.qc,
        "tickets": b.tickets,
        "wallets": b.wallets,
        "environment": environment,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn pages() -> tempfile::TempDir {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("index.html"), "<html>").unwrap();
        dir
    }

    /// A free port, so tests never collide with a real 8787.
    fn free_port() -> u16 {
        let l = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        l.local_addr().unwrap().port()
    }

    /// The status code of a WebSocket upgrade with this key.
    async fn upgrade_status(port: u16, key: String) -> u16 {
        tokio::task::spawn_blocking(move || {
            use std::io::{Read, Write};
            let mut tcp = std::net::TcpStream::connect(("127.0.0.1", port)).unwrap();
            write!(
                tcp,
                "GET /ws?token={key}&view=race HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\n\
                 Origin: http://127.0.0.1:{port}\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\
                 Sec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n"
            )
            .unwrap();
            let mut head = [0u8; 12];
            tcp.read_exact(&mut head).unwrap();
            String::from_utf8_lossy(&head[9..12]).parse().unwrap()
        })
        .await
        .unwrap()
    }

    fn seed(dir: &Path, env: DataEnvironment) -> OverlayFile {
        let file = OverlayFile {
            port: free_port(),
            keys: OverlayKeys::generate().unwrap(),
        };
        save_file(&file_path(dir, env), &file).unwrap();
        file
    }

    #[test]
    fn keys_are_created_once_and_kept() {
        let dir = tempfile::tempdir().unwrap();
        let path = file_path(dir.path(), DataEnvironment::Demo);
        let first = load_or_create(&path).unwrap();
        assert_eq!(first.port, DEFAULT_OVERLAY_PORT);
        assert_eq!(load_or_create(&path).unwrap(), first);
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = std::fs::metadata(&path).unwrap().permissions().mode();
            assert_eq!(mode & 0o777, 0o600);
        }
        // A damaged file is replaced by new keys.
        std::fs::write(&path, "{\"port\":8787}").unwrap();
        let again = load_or_create(&path).unwrap();
        assert_ne!(again, first);
        assert!(load_file(&path).unwrap().is_some());
    }

    #[test]
    fn debug_output_never_shows_a_key() {
        let marker = "SYNTHETICMARKERSYNTHETICMARKER0123456789";
        let status = OverlayStatus {
            running: true,
            port: 8787,
            error: None,
            urls: vec![OverlayUrl {
                view: View::Quiz,
                url: format!("http://127.0.0.1:8787/overlay/quiz?token={marker}"),
            }],
            rejected_sources: Vec::new(),
        };
        for text in [
            format!("{status:?}"),
            format!("{status:#?}"),
            format!("{:?}", status.urls),
        ] {
            assert!(!text.contains(marker), "{text}");
            assert!(text.contains("/overlay/quiz?token=***"), "{text}");
        }
        // The IPC copy keeps the full URL for the streamer.
        assert!(serde_json::to_string(&status).unwrap().contains(marker));
    }

    #[cfg(unix)]
    #[test]
    fn replacing_keys_is_always_owner_only() {
        use std::os::unix::fs::PermissionsExt;
        let dir = tempfile::tempdir().unwrap();
        let path = file_path(dir.path(), DataEnvironment::Demo);
        // A world-readable key file and a leftover temporary file from an
        // older build must not leak their mode into the new file.
        for p in [path.clone(), path.with_extension("json.tmp")] {
            std::fs::write(&p, "{}").unwrap();
            std::fs::set_permissions(&p, std::fs::Permissions::from_mode(0o644)).unwrap();
        }
        let file = load_or_create(&path).unwrap();
        save_file(&path, &file).unwrap();
        let mode = std::fs::metadata(&path).unwrap().permissions().mode();
        assert_eq!(mode & 0o777, 0o600);
        // No temporary file of ours is left behind; the old leftover is not ours.
        let left: Vec<_> = std::fs::read_dir(dir.path())
            .unwrap()
            .map(|e| e.unwrap().file_name().into_string().unwrap())
            .filter(|n| n.ends_with(".tmp"))
            .collect();
        assert_eq!(left, ["overlay.demo.json.tmp"]);
    }

    #[test]
    fn a_read_failure_keeps_the_keys_instead_of_replacing_them() {
        let dir = tempfile::tempdir().unwrap();
        let path = file_path(dir.path(), DataEnvironment::Demo);
        // Unreadable as a file (a folder in its place): an error, no new keys.
        std::fs::create_dir(&path).unwrap();
        let err = load_or_create(&path).unwrap_err();
        assert_eq!(err.message, "overlay key file read failed");
        assert!(path.is_dir());
        assert_eq!(
            std::fs::read_dir(dir.path()).unwrap().count(),
            1,
            "nothing written"
        );
    }

    #[test]
    fn profiles_never_share_keys() {
        let dir = tempfile::tempdir().unwrap();
        let demo = load_or_create(&file_path(dir.path(), DataEnvironment::Demo)).unwrap();
        let prod = load_or_create(&file_path(dir.path(), DataEnvironment::Production)).unwrap();
        assert_ne!(demo.keys, prod.keys);
    }

    #[tokio::test]
    async fn start_reports_urls_and_rotation_changes_every_key() {
        let data = tempfile::tempdir().unwrap();
        let site = pages();
        let seeded = seed(data.path(), DataEnvironment::Demo);
        let rt = OverlayRuntime::new(data.path(), DataEnvironment::Demo, site.path().into());

        let before = rt.start().await;
        assert!(before.running, "{:?}", before.error);
        assert_eq!(before.port, seeded.port);
        assert_eq!(before.urls.len(), View::ALL.len());
        let race = &before
            .urls
            .iter()
            .find(|u| u.view == View::Race)
            .unwrap()
            .url;
        assert_eq!(
            race,
            &format!(
                "http://127.0.0.1:{}/overlay/race?token={}",
                before.port,
                seeded.keys.get(suit_overlay::Scope::Race)
            )
        );

        let refused = rt.rotate_keys(false).await.unwrap_err();
        assert_eq!(refused.details.unwrap()["overlay"], "CONFIRMATION_REQUIRED");
        assert_eq!(rt.status().await.urls, before.urls);

        let race_key = |f: &OverlayFile| f.keys.get(suit_overlay::Scope::Race).to_owned();
        assert_eq!(upgrade_status(before.port, race_key(&seeded)).await, 101);

        let after = rt.rotate_keys(true).await.unwrap();
        assert!(after.running);
        assert_eq!(after.error, None);
        for (a, b) in before.urls.iter().zip(&after.urls) {
            assert_ne!(a.url, b.url);
        }
        // Saved: a restart keeps the new keys.
        let stored = load_file(&file_path(data.path(), DataEnvironment::Demo))
            .unwrap()
            .unwrap();
        assert_ne!(stored.keys, seeded.keys);
        // The running server uses the new keys and refuses the old ones.
        assert_eq!(upgrade_status(after.port, race_key(&seeded)).await, 401);
        assert_eq!(upgrade_status(after.port, race_key(&stored)).await, 101);
        rt.shutdown().await;
        assert!(!rt.status().await.running);
    }

    #[tokio::test]
    async fn missing_pages_or_a_taken_port_are_reported_without_keys() {
        let data = tempfile::tempdir().unwrap();
        let seeded = seed(data.path(), DataEnvironment::Production);
        let empty = tempfile::tempdir().unwrap();
        let rt = OverlayRuntime::new(
            data.path(),
            DataEnvironment::Production,
            empty.path().into(),
        );
        let status = rt.start().await;
        assert!(!status.running);
        let error = status.error.unwrap();
        assert!(error.contains("overlay build"), "{error}");
        for scope in suit_overlay::Scope::ALL {
            assert!(!error.contains(seeded.keys.get(scope)));
        }
        // URLs are still shown so OBS can be set up before the fix.
        assert_eq!(status.urls.len(), View::ALL.len());

        let taken = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let port = taken.local_addr().unwrap().port();
        save_file(
            &file_path(data.path(), DataEnvironment::Demo),
            &OverlayFile {
                port,
                keys: seeded.keys.clone(),
            },
        )
        .unwrap();
        let site = pages();
        let rt = OverlayRuntime::new(data.path(), DataEnvironment::Demo, site.path().into());
        let status = rt.start().await;
        assert!(!status.running);
        assert!(status.error.unwrap().contains(&port.to_string()));
        drop(taken);
        assert!(
            rt.start().await.running,
            "a retry works once the port is free"
        );
        rt.shutdown().await;
    }
}
