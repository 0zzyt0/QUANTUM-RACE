//! End-to-end tests over real loopback sockets.

use std::time::Duration;

use futures_util::{SinkExt, StreamExt};
use serde_json::{Value, json};
use suit_overlay::{
    MAX_CLIENTS, OverlayHub, OverlayKeys, OverlayServer, Scope, ServerConfig, View, overlay_csp,
};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpStream;
use tokio_tungstenite::tungstenite::{self, Message, client::IntoClientRequest, http};

struct Fixture {
    _dir: tempfile::TempDir,
    server: OverlayServer,
    hub: OverlayHub,
    keys: OverlayKeys,
}

async fn fixture() -> Fixture {
    let dir = tempfile::tempdir().unwrap();
    std::fs::write(dir.path().join("index.html"), "<html>SUIT</html>").unwrap();
    std::fs::create_dir(dir.path().join("assets")).unwrap();
    std::fs::write(dir.path().join("assets/app-1.js"), "console.log(1)").unwrap();
    let keys = OverlayKeys::generate().unwrap();
    let hub = OverlayHub::new();
    let server = suit_overlay::start(
        ServerConfig {
            port: 0,
            static_dir: dir.path().to_path_buf(),
            keys: keys.clone(),
            alert_sounds: Some(suit_overlay::AlertSoundStore::new(
                dir.path().join("sounds"),
            )),
            race_music: Some(suit_overlay::RaceMusicStore::new(
                dir.path().join("race-music"),
            )),
            banner_images: Some(suit_overlay::BannerImageStore::new(
                dir.path().join("banner-media"),
            )),
        },
        hub.clone(),
    )
    .await
    .unwrap();
    Fixture {
        _dir: dir,
        server,
        hub,
        keys,
    }
}

/// A raw HTTP/1.1 request, so the Host header can be anything.
async fn http(port: u16, method: &str, path: &str, host: &str) -> (u16, String, String) {
    let mut tcp = TcpStream::connect(("127.0.0.1", port)).await.unwrap();
    let req = format!("{method} {path} HTTP/1.1\r\nHost: {host}\r\nConnection: close\r\n\r\n");
    tcp.write_all(req.as_bytes()).await.unwrap();
    let mut raw = Vec::new();
    tcp.read_to_end(&mut raw).await.unwrap();
    let text = String::from_utf8_lossy(&raw).to_string();
    let (head, body) = text.split_once("\r\n\r\n").unwrap();
    let code = head.split(' ').nth(1).unwrap().parse().unwrap();
    (code, head.to_ascii_lowercase(), body.to_owned())
}

fn ws_request(port: u16, query: &str, origin: Option<&str>) -> http::Request<()> {
    let mut req = format!("ws://127.0.0.1:{port}/ws?{query}")
        .into_client_request()
        .unwrap();
    if let Some(o) = origin {
        req.headers_mut().insert("origin", o.parse().unwrap());
    }
    req
}

type Ws = tokio_tungstenite::WebSocketStream<tokio_tungstenite::MaybeTlsStream<TcpStream>>;

async fn connect(f: &Fixture, view: View) -> Ws {
    let port = f.server.port();
    let query = format!("token={}&view={}", f.keys.get(view.scope()), view.as_str());
    let origin = format!("http://127.0.0.1:{port}");
    tokio_tungstenite::connect_async(ws_request(port, &query, Some(&origin)))
        .await
        .unwrap()
        .0
}

async fn refused(port: u16, query: &str, origin: Option<&str>) -> u16 {
    match tokio_tungstenite::connect_async(ws_request(port, query, origin)).await {
        Err(tungstenite::Error::Http(res)) => res.status().as_u16(),
        other => panic!("expected an HTTP refusal, got {:?}", other.map(|_| ())),
    }
}

async fn next_json(ws: &mut Ws) -> Value {
    let msg = tokio::time::timeout(Duration::from_secs(5), ws.next())
        .await
        .expect("a message in time")
        .unwrap()
        .unwrap();
    serde_json::from_str(msg.to_text().unwrap()).unwrap()
}

async fn close_code(ws: &mut Ws) -> u16 {
    loop {
        match tokio::time::timeout(Duration::from_secs(5), ws.next())
            .await
            .expect("a close in time")
        {
            Some(Ok(Message::Close(Some(frame)))) => return frame.code.into(),
            Some(Ok(_)) => continue,
            other => panic!("expected a close frame, got {other:?}"),
        }
    }
}

#[tokio::test]
async fn pages_assets_and_hardening_headers() {
    let f = fixture().await;
    let port = f.server.port();
    let host = format!("127.0.0.1:{port}");

    let (code, head, body) = http(port, "GET", "/overlay/race?token=x", &host).await;
    assert_eq!(code, 200);
    assert_eq!(body, "<html>SUIT</html>");
    let csp = format!("content-security-policy: {}", overlay_csp(port)).to_ascii_lowercase();
    for h in [
        csp.as_str(),
        "cache-control: no-store",
        "x-content-type-options: nosniff",
        "referrer-policy: no-referrer",
        "cross-origin-resource-policy: same-origin",
        "x-frame-options: deny",
        "content-type: text/html; charset=utf-8",
    ] {
        assert!(head.contains(h), "missing {h} in {head}");
    }

    let (code, head, body) = http(port, "GET", "/assets/app-1.js", &host).await;
    assert_eq!(code, 200);
    assert!(head.contains("content-type: text/javascript"));
    assert_eq!(body, "console.log(1)");

    for path in [
        "/overlay/standings",
        "/overlay/",
        "/assets/missing.js",
        "/assets/../index.html",
        "/assets/%2e%2e/index.html",
        "/index.html",
        "/",
    ] {
        assert_eq!(http(port, "GET", path, &host).await.0, 404, "{path}");
    }

    let (code, head, _) = http(port, "GET", "/overlay/leaderboard?token=k&board=qc", &host).await;
    assert_eq!(code, 308);
    assert!(head.contains("location: /overlay/ranking?token=k&board=qc"));
    let (code, head, _) = http(port, "GET", "/overlay/subalerts", &host).await;
    assert_eq!(code, 308);
    assert!(head.contains("location: /overlay/alerts\r\n"));

    let (code, _, body) = http(port, "GET", "/health", &host).await;
    assert_eq!((code, body.as_str()), (200, r#"{"ok":true}"#));
    f.server.close().await;
}

#[tokio::test]
async fn only_loopback_hosts_and_read_methods() {
    let f = fixture().await;
    let port = f.server.port();
    for host in [
        format!("127.0.0.1:{port}"),
        format!("LOCALHOST:{port}"),
        format!("[::1]:{port}"),
    ] {
        assert_eq!(http(port, "GET", "/health", &host).await.0, 200, "{host}");
    }
    for host in [
        "evil.example".to_owned(),
        format!("evil.example:{port}"),
        "127.0.0.1".to_owned(),
        format!("127.0.0.1:{}", port.wrapping_add(1)),
        String::new(),
    ] {
        assert_eq!(http(port, "GET", "/health", &host).await.0, 421, "{host:?}");
    }
    let host = format!("127.0.0.1:{port}");
    assert_eq!(http(port, "POST", "/health", &host).await.0, 405);
    assert_eq!(http(port, "PUT", "/overlay/race", &host).await.0, 405);
    assert_eq!(http(port, "HEAD", "/health", &host).await.0, 200);
    // Refused by the guard, not just by the router (which would say 404).
    assert_eq!(http(port, "POST", "/nope", &host).await.0, 405);
    assert_eq!(http(port, "OPTIONS", "/ws", &host).await.0, 405);
    f.server.close().await;
}

#[tokio::test]
async fn websocket_is_refused_before_the_upgrade() {
    let f = fixture().await;
    let port = f.server.port();
    let origin = format!("http://127.0.0.1:{port}");
    let race = f.keys.get(Scope::Race);
    let ok = format!("token={race}&view=race");

    assert_eq!(refused(port, &ok, None).await, 403);
    assert_eq!(refused(port, &ok, Some("http://evil.example")).await, 403);
    assert_eq!(
        refused(port, &ok, Some(&format!("http://127.0.0.1:{}", port + 1))).await,
        403
    );
    assert_eq!(refused(port, "view=race", Some(&origin)).await, 401);
    assert_eq!(
        refused(port, "token=nope&view=race", Some(&origin)).await,
        401
    );
    let short = &race[..race.len() - 1];
    assert_eq!(
        refused(port, &format!("token={short}&view=race"), Some(&origin)).await,
        401
    );
    // The key decides the scope: the race key cannot read the quiz.
    assert_eq!(
        refused(port, &format!("token={race}&view=quiz"), Some(&origin)).await,
        403
    );
    assert_eq!(
        refused(port, &format!("token={race}"), Some(&origin)).await,
        403
    );
    assert_eq!(
        refused(port, &format!("token={race}&view=nope"), Some(&origin)).await,
        403
    );
    assert_eq!(f.server.client_count(), 0);

    // Both loopback origins are accepted.
    for o in [origin.clone(), format!("http://localhost:{port}")] {
        let (ws, _) = tokio_tungstenite::connect_async(ws_request(port, &ok, Some(&o)))
            .await
            .unwrap();
        drop(ws);
    }
    f.server.close().await;
}

#[tokio::test]
async fn snapshot_on_connect_then_events_and_pong() {
    let f = fixture().await;
    f.hub
        .publish_snapshot(View::Coin, json!({"phase": "lobby"}));
    f.hub
        .publish_event(View::Coin, json!({"old": true}), Some("old".into()));
    let mut ws = connect(&f, View::Coin).await;

    let snap = next_json(&mut ws).await;
    assert_eq!(snap["v"], 1);
    assert_eq!(snap["type"], "snapshot");
    assert_eq!(snap["topic"], "coin");
    assert_eq!(snap["seq"], 1);
    assert_eq!(snap["payload"], json!({"phase": "lobby"}));
    assert!(snap["serverNow"].as_i64().unwrap() >= snap["at"].as_i64().unwrap());

    // Other views do not leak into this page.
    f.hub.publish_snapshot(View::Quiz, json!({"q": 1}));
    f.hub
        .publish_event(View::Coin, json!({"flip": "cara"}), Some("c-3".into()));
    let ev = next_json(&mut ws).await;
    assert_eq!(
        (ev["type"].as_str(), ev["seq"].as_u64()),
        (Some("event"), Some(3))
    );
    assert_eq!(
        (ev["cue"].as_str(), &ev["payload"]),
        (Some("c-3"), &json!({"flip": "cara"}))
    );

    ws.send(Message::text(r#"{"type":"ping"}"#)).await.unwrap();
    let pong = next_json(&mut ws).await;
    assert_eq!(pong["type"], "pong");
    assert!(pong["serverNow"].is_i64());
    assert_eq!(f.server.client_count(), 1);
    f.server.close().await;
}

#[tokio::test]
async fn a_page_cannot_write() {
    let f = fixture().await;
    let mut ws = connect(&f, View::Race).await;
    ws.send(Message::text(r#"{"type":"draw"}"#)).await.unwrap();
    assert_eq!(close_code(&mut ws).await, 1008);

    let mut ws = connect(&f, View::Race).await;
    ws.send(Message::binary(vec![1, 2, 3])).await.unwrap();
    assert_eq!(close_code(&mut ws).await, 1008);

    // Over 512 bytes: the connection is dropped (protocol error).
    let mut ws = connect(&f, View::Race).await;
    let big = format!(r#"{{"type":"ping","pad":"{}"}}"#, "x".repeat(600));
    let _ = ws.send(Message::text(big)).await;
    let end = tokio::time::timeout(Duration::from_secs(5), ws.next())
        .await
        .unwrap();
    assert!(!matches!(end, Some(Ok(Message::Text(_)))), "{end:?}");
    f.server.close().await;
}

#[tokio::test]
async fn client_limit_frees_slots_and_close_notifies_pages() {
    let f = fixture().await;
    let port = f.server.port();
    let mut pages = Vec::new();
    for _ in 0..MAX_CLIENTS {
        pages.push(connect(&f, View::Banner).await);
    }
    let origin = format!("http://127.0.0.1:{port}");
    let q = format!("token={}&view=banner", f.keys.get(Scope::Banner));
    assert_eq!(refused(port, &q, Some(&origin)).await, 429);

    let mut gone = pages.pop().unwrap();
    gone.close(None).await.unwrap();
    while gone.next().await.is_some() {}
    for _ in 0..50 {
        if f.server.client_count() < MAX_CLIENTS {
            break;
        }
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    pages.push(connect(&f, View::Banner).await);

    let mut first = pages.swap_remove(0);
    let server = f.server;
    let closing = tokio::spawn(server.close());
    assert_eq!(close_code(&mut first).await, 1001);
    drop(pages);
    tokio::time::timeout(Duration::from_secs(10), closing)
        .await
        .expect("close finishes")
        .unwrap();
}

#[tokio::test]
async fn a_taken_port_is_reported() {
    let f = fixture().await;
    let err = suit_overlay::start(
        ServerConfig {
            port: f.server.port(),
            static_dir: f._dir.path().to_path_buf(),
            keys: f.keys.clone(),
            alert_sounds: None,
            race_music: None,
            banner_images: None,
        },
        OverlayHub::new(),
    )
    .await
    .err()
    .unwrap();
    assert!(
        matches!(err, suit_overlay::OverlayError::Bind { .. }),
        "{err}"
    );
    assert!(!err.to_string().contains(f.keys.get(Scope::Race)));
    f.server.close().await;
}

#[tokio::test]
async fn alert_sounds_need_the_alerts_key_and_a_known_kind() {
    let f = fixture().await;
    let port = f.server.port();
    let host = format!("127.0.0.1:{port}");
    let store = suit_overlay::AlertSoundStore::new(f._dir.path().join("sounds"));
    let mut wav = b"RIFF\0\0\0\0WAVEfmt ".to_vec();
    wav.resize(256, 0);
    let stored = store.set("raid", &wav).unwrap();
    let alerts = f.keys.get(Scope::Subalerts);
    let race = f.keys.get(Scope::Race);

    let (code, head, body) = http(
        port,
        "GET",
        &format!("/alert-sounds/raid?token={alerts}&v={}", stored.version),
        &host,
    )
    .await;
    assert_eq!(code, 200);
    assert!(head.contains("content-type: audio/wav"), "{head}");
    assert_eq!(body.len(), 256);

    for (path, want) in [
        (format!("/alert-sounds/raid?token={race}"), 401),
        ("/alert-sounds/raid".to_owned(), 401),
        (format!("/alert-sounds/follow?token={alerts}"), 404),
        (format!("/alert-sounds/..%2Fkeys?token={alerts}"), 404),
        (
            format!("/alert-sounds/raid?token={alerts}&v=0000000000000000"),
            404,
        ),
    ] {
        assert_eq!(http(port, "GET", &path, &host).await.0, want, "{path}");
    }
    f.server.close().await;
}

#[tokio::test]
async fn race_songs_are_served_only_by_their_exact_stored_name() {
    let f = fixture().await;
    let port = f.server.port();
    let host = format!("127.0.0.1:{port}");
    let store = suit_overlay::RaceMusicStore::new(f._dir.path().join("race-music"));
    let mut ogg = b"OggS".to_vec();
    ogg.resize(512, 7);
    let song = store.add("Tema", &ogg).unwrap();
    let url = store.url_of(&song.id).unwrap();

    let (code, head, body) = http(port, "GET", &url, &host).await;
    assert_eq!(code, 200);
    assert!(head.contains("content-type: audio/ogg"), "{head}");
    assert_eq!(body.len(), 512);
    // Same as every page: loopback Host only.
    assert_eq!(http(port, "GET", &url, "evil.example").await.0, 421);

    for path in [
        format!("/media/{}.mp3", song.id),
        "/media/names.json".to_owned(),
        "/media/..%2Fsounds".to_owned(),
        "/media/0123456789abcdef0123456789abcdef.ogg".to_owned(),
        format!("/media/{}", song.id),
    ] {
        assert_eq!(http(port, "GET", &path, &host).await.0, 404, "{path}");
    }
    store.remove(&song.id).unwrap();
    assert_eq!(http(port, "GET", &url, &host).await.0, 404, "removed");
    f.server.close().await;
}

#[tokio::test]
async fn rejected_obs_sources_are_tracked_without_keys_and_cleared_on_valid_connect() {
    let f = fixture().await;
    let port = f.server.port();
    let origin = format!("http://127.0.0.1:{port}");
    let leaked_key = "OLD_KEY_MUST_NEVER_APPEAR_IN_REJECTION_0123456789";

    assert_eq!(
        refused(
            port,
            &format!("token={leaked_key}&view=race"),
            Some(&origin)
        )
        .await,
        401
    );
    assert_eq!(
        refused(
            port,
            &format!("token={leaked_key}&view=race"),
            Some(&origin)
        )
        .await,
        401
    );
    assert_eq!(refused(port, "view=coin", Some(&origin)).await, 401);

    let rejected = f.hub.rejected_sources();
    assert_eq!(rejected.len(), 2);
    let race_rej = rejected.iter().find(|r| r.view == "race").unwrap();
    assert_eq!(race_rej.status, 401);
    assert_eq!(race_rej.reason, "wrong_or_missing_key");
    assert_eq!(race_rej.count, 2);
    let serialized = serde_json::to_string(&rejected).unwrap();
    assert!(!serialized.contains(leaked_key));

    // Once the race OBS source reconnects with the current key, its alert clears.
    let mut ws = connect(&f, View::Race).await;
    // Wait briefly for the upgraded task to run clear_rejection.
    tokio::time::sleep(Duration::from_millis(50)).await;
    let remaining = f.hub.rejected_sources();
    assert_eq!(remaining.len(), 1);
    assert_eq!(remaining[0].view, "coin");

    let _ = ws.close(None).await;
    f.server.close().await;
}

#[tokio::test]
async fn banner_images_require_the_banner_key_and_valid_hash_id() {
    let f = fixture().await;
    let port = f.server.port();
    let host = format!("127.0.0.1:{port}");
    let store = suit_overlay::BannerImageStore::new(f._dir.path().join("banner-media"));
    let mut png = vec![0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A];
    png.extend_from_slice(&13u32.to_be_bytes());
    png.extend_from_slice(b"IHDR");
    png.extend_from_slice(&320u32.to_be_bytes());
    png.extend_from_slice(&180u32.to_be_bytes());
    png.extend_from_slice(&[8, 6, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    let stored = store.store(&png).unwrap();

    let banner_key = f.keys.get(Scope::Banner);
    let race_key = f.keys.get(Scope::Race);

    let (code, head, _body) = http(
        port,
        "GET",
        &format!("/banner-media/{}?token={banner_key}", stored.id),
        &host,
    )
    .await;
    assert_eq!(code, 200);
    assert!(head.contains("content-type: image/png"), "{head}");
    assert!(head.contains("cache-control: no-store"), "{head}");
    assert!(head.contains("x-content-type-options: nosniff"), "{head}");
    assert!(
        head.contains(&format!("content-length: {}", png.len())),
        "{head}"
    );

    // Wrong host rejected (421).
    assert_eq!(
        http(
            port,
            "GET",
            &format!("/banner-media/{}?token={banner_key}", stored.id),
            "evil.example"
        )
        .await
        .0,
        421
    );

    for (path, want) in [
        (format!("/banner-media/{}", stored.id), 401),
        (format!("/banner-media/{}?token={race_key}", stored.id), 401),
        (
            format!("/banner-media/not-a-hash.png?token={banner_key}"),
            404,
        ),
        (
            format!("/banner-media/..%2Fkeys.png?token={banner_key}"),
            404,
        ),
        (
            format!("/banner-media/{}.png?token={banner_key}", "0".repeat(64)),
            404,
        ),
    ] {
        assert_eq!(http(port, "GET", &path, &host).await.0, want, "{path}");
    }
    f.server.close().await;
}

#[tokio::test]
async fn view_presence_tracks_visibility_and_disconnect() {
    let f = fixture().await;
    let initial = f.hub.view_presence(View::Giveaway);
    assert_eq!((initial.connected, initial.visible), (0, 0));

    let mut ws = connect(&f, View::Giveaway).await;
    // Wait until server registers the connection.
    ws.send(Message::text(r#"{"type":"ping","visible":true}"#))
        .await
        .unwrap();
    let pong = next_json(&mut ws).await;
    assert_eq!(pong["type"], "pong");
    let vis = f.hub.view_presence(View::Giveaway);
    assert_eq!((vis.connected, vis.visible), (1, 1));

    // OBS hides the source while keeping the page alive.
    ws.send(Message::text(r#"{"type":"ping","visible":false}"#))
        .await
        .unwrap();
    let _ = next_json(&mut ws).await;
    let hidden = f.hub.view_presence(View::Giveaway);
    assert_eq!((hidden.connected, hidden.visible), (1, 0));

    // Plain ping without `visible` defaults to visible for legacy compatibility.
    ws.send(Message::text(r#"{"type":"ping"}"#)).await.unwrap();
    let _ = next_json(&mut ws).await;
    let back = f.hub.view_presence(View::Giveaway);
    assert_eq!((back.connected, back.visible), (1, 1));

    // Disconnect releases both connected and visible counters.
    drop(ws);
    for _ in 0..40 {
        let p = f.hub.view_presence(View::Giveaway);
        if p.connected == 0 && p.visible == 0 {
            break;
        }
        tokio::time::sleep(Duration::from_millis(25)).await;
    }
    let gone = f.hub.view_presence(View::Giveaway);
    assert_eq!((gone.connected, gone.visible), (0, 0));
    f.server.close().await;
}
