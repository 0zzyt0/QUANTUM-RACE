//! The HTTP and WebSocket server (ported from v1 `packages/overlay-server`).

use std::net::{Ipv4Addr, SocketAddr};
use std::path::PathBuf;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::time::Duration;

use axum::Router;
use axum::body::Body;
use axum::extract::rejection::QueryRejection;
use axum::extract::ws::{
    CloseFrame, Message, WebSocket, WebSocketUpgrade, rejection::WebSocketUpgradeRejection,
};
use axum::extract::{Path, Query, Request, State};
use axum::http::{HeaderMap, HeaderValue, Method, StatusCode, header};
use axum::middleware::{self, Next};
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use serde::Deserialize;
use tokio::sync::{broadcast, watch};

use crate::OverlayError;
use crate::alert_sounds::AlertSoundStore;
use crate::banner_images::{BannerImageStore, is_banner_image_id};
use crate::hub::OverlayHub;
use crate::keys::OverlayKeys;
use crate::race_music::RaceMusicStore;
use crate::static_files::StaticFiles;
use crate::views::View;

/// The v1 port, so existing OBS sources keep working.
pub const DEFAULT_OVERLAY_PORT: u16 = 8787;
/// Pages connected at once (v1 limit).
pub const MAX_CLIENTS: usize = 32;
/// Largest message a page may send (v1 limit); only pings are accepted.
pub const MAX_CLIENT_MESSAGE: usize = 512;
/// A page that cannot take a message for this long is disconnected.
const SEND_TIMEOUT: Duration = Duration::from_secs(5);

/// How to start the server.
pub struct ServerConfig {
    /// `0` picks a free port (tests).
    pub port: u16,
    /// The `apps/suit-overlay` build (`index.html` plus `assets/`).
    pub static_dir: PathBuf,
    pub keys: OverlayKeys,
    /// The streamer's alert sounds, served to the `alerts` page (SQP-036).
    pub alert_sounds: Option<AlertSoundStore>,
    /// The streamer's Race songs, served at `/media/<id>.<ext>` (SQP-045).
    pub race_music: Option<RaceMusicStore>,
    /// Managed banner prize & logo images, served at `/banner-media/<id>` with the `banner` key (SQP-081).
    pub banner_images: Option<BannerImageStore>,
}

/// The v1 page CSP, for the bound port.
pub fn overlay_csp(port: u16) -> String {
    format!(
        "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self' data:; \
         img-src 'self' data:; media-src 'self'; connect-src ws://127.0.0.1:{port} ws://localhost:{port}; \
         base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
    )
}

struct Shared {
    hub: OverlayHub,
    keys: OverlayKeys,
    files: StaticFiles,
    alert_sounds: Option<AlertSoundStore>,
    race_music: Option<RaceMusicStore>,
    banner_images: Option<BannerImageStore>,
    port: u16,
    clients: AtomicUsize,
    shutdown: watch::Receiver<bool>,
}

/// A running server. Dropping it does not stop it: call [`Self::close`].
pub struct OverlayServer {
    port: u16,
    shared: Arc<Shared>,
    stop: watch::Sender<bool>,
    task: tokio::task::JoinHandle<()>,
}

impl OverlayServer {
    pub fn port(&self) -> u16 {
        self.port
    }

    /// Pages connected now.
    pub fn client_count(&self) -> usize {
        self.shared.clients.load(Ordering::SeqCst)
    }

    /// Stops listening and disconnects every page (close code 1001).
    pub async fn close(self) {
        let _ = self.stop.send(true);
        let _ = self.task.await;
    }
}

/// Binds `127.0.0.1:<port>` and serves the overlay pages and the WebSocket.
pub async fn start(config: ServerConfig, hub: OverlayHub) -> Result<OverlayServer, OverlayError> {
    config.keys.validate()?;
    let files = StaticFiles::load(&config.static_dir)?;
    let listener =
        tokio::net::TcpListener::bind(SocketAddr::from((Ipv4Addr::LOCALHOST, config.port)))
            .await
            .map_err(|source| OverlayError::Bind {
                port: config.port,
                source,
            })?;
    let port = listener
        .local_addr()
        .map_err(|source| OverlayError::Bind {
            port: config.port,
            source,
        })?
        .port();
    let (stop, shutdown) = watch::channel(false);
    let shared = Arc::new(Shared {
        hub,
        keys: config.keys,
        files,
        alert_sounds: config.alert_sounds,
        race_music: config.race_music,
        banner_images: config.banner_images,
        port,
        clients: AtomicUsize::new(0),
        shutdown: shutdown.clone(),
    });
    let app = Router::new()
        .route("/overlay/{view}", get(page))
        .route("/assets/{*path}", get(asset))
        .route("/health", get(health))
        .route("/alert-sounds/{kind}", get(alert_sound))
        .route("/banner-media/{file}", get(banner_image))
        .route("/media/{file}", get(race_song))
        .route("/ws", get(ws))
        .fallback(not_found)
        .layer(middleware::from_fn_with_state(shared.clone(), guard))
        .with_state(shared.clone());
    let mut wait = shutdown;
    let task = tokio::spawn(async move {
        let served = axum::serve(listener, app)
            .with_graceful_shutdown(async move {
                let _ = wait.wait_for(|stop| *stop).await;
            })
            .await;
        if let Err(e) = served {
            tracing::warn!(error = %e, "overlay server stopped");
        }
    });
    Ok(OverlayServer {
        port,
        shared,
        stop,
        task,
    })
}

fn no_store(mut res: Response) -> Response {
    res.headers_mut()
        .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    res
}

fn status(code: StatusCode) -> Response {
    no_store(code.into_response())
}

/// Every request: loopback Host only (DNS rebinding), GET/HEAD only, and
/// the v1 hardening headers.
async fn guard(State(s): State<Arc<Shared>>, req: Request, next: Next) -> Response {
    let host = req
        .headers()
        .get(header::HOST)
        .and_then(|h| h.to_str().ok())
        .map(str::to_ascii_lowercase)
        .unwrap_or_default();
    let port = s.port;
    if host != format!("127.0.0.1:{port}")
        && host != format!("localhost:{port}")
        && host != format!("[::1]:{port}")
    {
        return status(StatusCode::MISDIRECTED_REQUEST);
    }
    if req.method() != Method::GET && req.method() != Method::HEAD {
        return status(StatusCode::METHOD_NOT_ALLOWED);
    }
    let mut res = next.run(req).await;
    let h = res.headers_mut();
    h.insert(
        header::X_CONTENT_TYPE_OPTIONS,
        HeaderValue::from_static("nosniff"),
    );
    h.insert(
        header::REFERRER_POLICY,
        HeaderValue::from_static("no-referrer"),
    );
    h.insert(
        "cross-origin-resource-policy",
        HeaderValue::from_static("same-origin"),
    );
    h.insert(header::X_FRAME_OPTIONS, HeaderValue::from_static("DENY"));
    res
}

async fn not_found() -> Response {
    status(StatusCode::NOT_FOUND)
}

async fn health() -> Response {
    no_store(
        (
            [(header::CONTENT_TYPE, "application/json")],
            r#"{"ok":true}"#,
        )
            .into_response(),
    )
}

async fn page(State(s): State<Arc<Shared>>, Path(name): Path<String>, req: Request) -> Response {
    if View::parse(&name).is_none() {
        let Some(view) = View::from_v1_alias(&name) else {
            return status(StatusCode::NOT_FOUND);
        };
        // A v1 OBS source: same keys, the SUIT page name.
        let query = req
            .uri()
            .query()
            .map(|q| format!("?{q}"))
            .unwrap_or_default();
        let location = format!("/overlay/{}{query}", view.as_str());
        let Ok(location) = HeaderValue::from_str(&location) else {
            return status(StatusCode::NOT_FOUND);
        };
        let mut res = status(StatusCode::PERMANENT_REDIRECT);
        res.headers_mut().insert(header::LOCATION, location);
        return res;
    }
    let csp = HeaderValue::from_str(&overlay_csp(s.port)).expect("the CSP is ASCII");
    let mut res = Response::new(Body::from(s.files.index_html.clone()));
    let h = res.headers_mut();
    h.insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static("text/html; charset=utf-8"),
    );
    h.insert(header::CONTENT_SECURITY_POLICY, csp);
    no_store(res)
}

async fn asset(State(s): State<Arc<Shared>>, req: Request) -> Response {
    match s.files.assets.get(req.uri().path()) {
        Some(a) => (
            [
                (header::CONTENT_TYPE, a.content_type),
                (header::CACHE_CONTROL, "no-cache"),
            ],
            a.bytes.clone(),
        )
            .into_response(),
        None => status(StatusCode::NOT_FOUND),
    }
}

#[derive(Deserialize)]
struct SoundQuery {
    token: Option<String>,
    v: Option<String>,
}

/// A custom alert sound, for pages holding the `alerts` key. Unknown kinds,
/// missing files and wrong keys all answer 404 or 401, never a path.
async fn alert_sound(
    State(s): State<Arc<Shared>>,
    Path(kind): Path<String>,
    query: Result<Query<SoundQuery>, QueryRejection>,
) -> Response {
    let Ok(Query(q)) = query else {
        return status(StatusCode::UNAUTHORIZED);
    };
    if q.token.as_deref().and_then(|t| s.keys.scope_of(t)) != Some(View::Alerts.scope()) {
        return status(StatusCode::UNAUTHORIZED);
    }
    let Some(store) = s.alert_sounds.clone() else {
        return status(StatusCode::NOT_FOUND);
    };
    let read = tokio::task::spawn_blocking(move || store.read(&kind, q.v.as_deref())).await;
    match read {
        Ok(Some((format, bytes))) => {
            no_store(([(header::CONTENT_TYPE, format.content_type())], bytes).into_response())
        }
        _ => status(StatusCode::NOT_FOUND),
    }
}

/// A Race song (SQP-045). The shared Race contract only accepts
/// `/media/<hex>.<ext>` with no key, so the address itself is the
/// capability: a 128-bit digest of the song, sent only inside the `race`
/// snapshot. Anything that is not a stored song's exact file name is 404.
async fn race_song(State(s): State<Arc<Shared>>, Path(file): Path<String>) -> Response {
    let Some(store) = s.race_music.clone() else {
        return status(StatusCode::NOT_FOUND);
    };
    match tokio::task::spawn_blocking(move || store.read(&file)).await {
        Ok(Some((format, bytes))) => {
            no_store(([(header::CONTENT_TYPE, format.content_type())], bytes).into_response())
        }
        _ => status(StatusCode::NOT_FOUND),
    }
}

#[derive(Deserialize)]
struct BannerMediaQuery {
    token: Option<String>,
}

/// A managed banner prize or logo image (`SQP-081`), served strictly to pages
/// presenting the `banner` scope key. Missing/wrong keys answer 401; invalid
/// or unknown filenames answer 404, never leaking host paths.
async fn banner_image(
    State(s): State<Arc<Shared>>,
    Path(file): Path<String>,
    query: Result<Query<BannerMediaQuery>, QueryRejection>,
) -> Response {
    let Ok(Query(q)) = query else {
        return status(StatusCode::UNAUTHORIZED);
    };
    if q.token.as_deref().and_then(|t| s.keys.scope_of(t)) != Some(View::Banner.scope()) {
        return status(StatusCode::UNAUTHORIZED);
    }
    if !is_banner_image_id(&file) {
        return status(StatusCode::NOT_FOUND);
    }
    let Some(store) = s.banner_images.clone() else {
        return status(StatusCode::NOT_FOUND);
    };
    match tokio::task::spawn_blocking(move || store.read(&file)).await {
        Ok(Some((format, bytes))) => {
            no_store(([(header::CONTENT_TYPE, format.content_type())], bytes).into_response())
        }
        _ => status(StatusCode::NOT_FOUND),
    }
}

#[derive(Deserialize)]
struct WsQuery {
    token: Option<String>,
    view: Option<String>,
}

/// Releases a client slot when the connection ends (or never upgrades).
struct Slot(Arc<Shared>);

impl Drop for Slot {
    fn drop(&mut self) {
        self.0.clients.fetch_sub(1, Ordering::SeqCst);
    }
}

fn take_slot(s: &Arc<Shared>) -> Option<Slot> {
    // A compare-exchange loop (not `fetch_update`, deprecated on newer
    // toolchains and missing its replacement on our MSRV).
    let mut n = s.clients.load(Ordering::SeqCst);
    loop {
        if n >= MAX_CLIENTS {
            return None;
        }
        match s
            .clients
            .compare_exchange_weak(n, n + 1, Ordering::SeqCst, Ordering::SeqCst)
        {
            Ok(_) => return Some(Slot(s.clone())),
            Err(current) => n = current,
        }
    }
}

/// Authorization happens before the upgrade, so a refused page never gets
/// a socket: wrong Origin 403, wrong key 401, view outside the key's scope
/// 403, too many pages 429.
async fn ws(
    State(s): State<Arc<Shared>>,
    headers: HeaderMap,
    query: Result<Query<WsQuery>, QueryRejection>,
    upgrade: Result<WebSocketUpgrade, WebSocketUpgradeRejection>,
) -> Response {
    let origin = headers
        .get(header::ORIGIN)
        .and_then(|h| h.to_str().ok())
        .unwrap_or_default();
    let port = s.port;
    // SQP-072 / SQP-077: a refused OBS source is logged and tracked for UI
    // guidance with a static reason code, never the key.
    let refuse = |code: StatusCode, why: &'static str, reason: &'static str, view: Option<&str>| {
        s.hub.record_rejection(view, code.as_u16(), reason);
        tracing::warn!(
            target: "suit::obs",
            status = code.as_u16(),
            view = view.unwrap_or_default(),
            reason,
            "OBS source refused: {why}"
        );
        status(code)
    };
    if origin != format!("http://127.0.0.1:{port}") && origin != format!("http://localhost:{port}")
    {
        return refuse(StatusCode::FORBIDDEN, "wrong origin", "wrong_origin", None);
    }
    let Ok(Query(q)) = query else {
        return refuse(StatusCode::UNAUTHORIZED, "bad query", "bad_query", None);
    };
    let requested = q
        .view
        .as_deref()
        .map(|v| v.chars().take(32).collect::<String>());
    let Some(scope) = q.token.as_deref().and_then(|t| s.keys.scope_of(t)) else {
        return refuse(
            StatusCode::UNAUTHORIZED,
            "wrong or missing key",
            "wrong_or_missing_key",
            requested.as_deref(),
        );
    };
    let Some(view) = q.view.as_deref().and_then(View::parse) else {
        return refuse(
            StatusCode::FORBIDDEN,
            "unknown view",
            "unknown_view",
            requested.as_deref(),
        );
    };
    if view.scope() != scope {
        return refuse(
            StatusCode::FORBIDDEN,
            "key not valid for this view",
            "key_wrong_scope",
            requested.as_deref(),
        );
    }
    let upgrade = match upgrade {
        Ok(u) => u,
        Err(rejection) => return rejection.into_response(),
    };
    let Some(slot) = take_slot(&s) else {
        return refuse(
            StatusCode::TOO_MANY_REQUESTS,
            "too many pages",
            "too_many_pages",
            Some(view.as_str()),
        );
    };
    upgrade
        .max_message_size(MAX_CLIENT_MESSAGE)
        .max_frame_size(MAX_CLIENT_MESSAGE)
        .on_upgrade(move |socket| async move {
            let shared = slot.0.clone();
            shared.hub.clear_rejection(view);
            tracing::info!(
                target: "suit::obs",
                view = view.as_str(),
                pages = shared.clients.load(Ordering::SeqCst),
                "OBS source connected"
            );
            serve_page(socket, view, slot).await;
            tracing::info!(
                target: "suit::obs",
                view = view.as_str(),
                pages = shared.clients.load(Ordering::SeqCst),
                "OBS source disconnected"
            );
        })
}

async fn close(socket: &mut WebSocket, code: u16, reason: &'static str) {
    let frame = CloseFrame {
        code,
        reason: reason.into(),
    };
    let _ = tokio::time::timeout(SEND_TIMEOUT, socket.send(Message::Close(Some(frame)))).await;
}

/// Sends one text message; false when the page is gone or too slow.
async fn send(socket: &mut WebSocket, text: String) -> bool {
    matches!(
        tokio::time::timeout(SEND_TIMEOUT, socket.send(Message::Text(text.into()))).await,
        Ok(Ok(()))
    )
}

/// Tracks one connected page's presence & visibility on the hub, releasing
/// counts reliably on drop even if the connection aborts or shuts down.
struct PresenceGuard {
    hub: OverlayHub,
    view: View,
    visible: AtomicBool,
}

impl PresenceGuard {
    fn enter(hub: OverlayHub, view: View) -> Self {
        hub.client_connected(view);
        Self {
            hub,
            view,
            visible: AtomicBool::new(false),
        }
    }

    fn set_visible(&self, next: bool) {
        let prev = self.visible.swap(next, Ordering::SeqCst);
        self.hub.client_set_visible(self.view, prev, next);
    }
}

impl Drop for PresenceGuard {
    fn drop(&mut self) {
        let was_visible = self.visible.swap(false, Ordering::SeqCst);
        self.hub.client_disconnected(self.view, was_visible);
    }
}

/// Parses the only client-to-server message allowed on the read-only WS:
/// `{"type":"ping"}` or `{"type":"ping","visible":true|false}` (`SQP-084`).
fn parse_ping(text: &str) -> Option<Option<bool>> {
    let val = serde_json::from_str::<serde_json::Value>(text).ok()?;
    if val.get("type").and_then(|t| t.as_str()) != Some("ping") {
        return None;
    }
    Some(val.get("visible").and_then(|v| v.as_bool()))
}

async fn serve_page(mut socket: WebSocket, view: View, slot: Slot) {
    let s = slot.0.clone();
    let presence = PresenceGuard::enter(s.hub.clone(), view);
    let mut shutdown = s.shutdown.clone();
    let (snapshot, mut rx) = s.hub.subscribe(view);
    if let Some(env) = snapshot
        && !send(&mut socket, env.to_wire(s.hub.now())).await
    {
        return close(&mut socket, 1013, "too slow").await;
    }
    loop {
        tokio::select! {
            () = async { let _ = shutdown.wait_for(|stop| *stop).await; } => {
                return close(&mut socket, 1001, "server closing").await;
            }
            incoming = socket.recv() => match incoming {
                Some(Ok(Message::Text(text))) => {
                    let Some(visible_hint) = parse_ping(text.as_str()) else {
                        return close(&mut socket, 1008, "read-only").await;
                    };
                    presence.set_visible(visible_hint.unwrap_or(true));
                    let pong = format!(r#"{{"type":"pong","serverNow":{}}}"#, s.hub.now());
                    if !send(&mut socket, pong).await {
                        return close(&mut socket, 1013, "too slow").await;
                    }
                }
                Some(Ok(Message::Binary(_))) => {
                    return close(&mut socket, 1008, "read-only").await;
                }
                Some(Ok(Message::Ping(_) | Message::Pong(_))) => {}
                // Closed, or a protocol error such as an oversized message.
                Some(Ok(Message::Close(_))) | Some(Err(_)) | None => return,
            },
            published = rx.recv() => match published {
                Ok(env) => {
                    if !send(&mut socket, env.to_wire(s.hub.now())).await {
                        return close(&mut socket, 1013, "too slow").await;
                    }
                }
                // Fell behind: the page reconnects and gets a fresh snapshot.
                Err(broadcast::error::RecvError::Lagged(_)) => {
                    return close(&mut socket, 1013, "too slow").await;
                }
                Err(broadcast::error::RecvError::Closed) => return,
            },
        }
    }
}
