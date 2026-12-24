//! Local preview: serves a built `apps/suit-overlay` with throwaway keys and
//! sample public state, so the pages can be checked against the real server.
//!
//! ```text
//! pnpm --filter @quantum-race/suit-overlay build
//! cargo run -p suit-overlay --example preview -- apps/suit-overlay/dist [port] [sound]
//! ```
//!
//! With `sound` (an OGG, MP3 or WAV file), the follow alerts play it.
//!
//! The keys are generated for this run only and printed so the URLs can be
//! opened; never use this with real keys.

use std::time::Duration;

use serde_json::json;
use suit_overlay::{AlertSoundStore, OverlayHub, OverlayKeys, ServerConfig, View};

#[tokio::main]
async fn main() {
    let mut args = std::env::args().skip(1);
    let static_dir = args
        .next()
        .unwrap_or_else(|| "apps/suit-overlay/dist".into());
    let port = args.next().and_then(|p| p.parse().ok()).unwrap_or(0);
    let sounds_dir = tempfile_dir();
    let sounds = AlertSoundStore::new(&sounds_dir);
    let mut custom = serde_json::Map::new();
    if let Some(file) = args.next() {
        let bytes = std::fs::read(&file).expect("the sound file");
        let stored = sounds
            .set("follow", &bytes)
            .expect("an OGG, MP3 or WAV file");
        custom.insert("follow".into(), json!(stored.version));
    }
    let keys = OverlayKeys::generate().expect("OS random generator");
    let hub = OverlayHub::new();
    hub.publish_snapshot(
        View::Balance,
        json!({"qc": 125_000, "tickets": 42, "wallets": 318, "environment": "demo"}),
    );
    hub.publish_snapshot(
        View::Ranking,
        json!({"title": "QC", "board": "qc", "entries": [
            {"rank": 1, "displayName": "PilotOne", "qc": 9000},
            {"rank": 2, "displayName": "PilotTwo", "qc": 7500}
        ]}),
    );
    hub.publish_snapshot(
        View::Giveaway,
        json!({"name": "Demo", "state": "open", "isPublic": true, "prizeLabel": "La Caja",
               "participantCount": 12, "totalWeight": 30, "winnerDisplayName": "hidden"}),
    );
    hub.publish_snapshot(
        View::Race,
        json!({"phase": "running", "trackLength": 1000, "elapsedMs": 12000, "headline": "Preview",
               "pilots": [
                 {"id": "p1", "displayName": "PilotOne", "shipId": "cometa", "lane": 0,
                  "progress": 0.42, "speed": 30, "turboActive": true, "turbosLeft": 2},
                 {"id": "p2", "displayName": "PilotTwo", "shipId": "espectro", "lane": 1,
                  "progress": 0.37, "speed": 25, "turboActive": false, "turbosLeft": 3}
               ],
               "podium": [{"rank": 1, "pilotId": "p1", "displayName": "Leak", "shipId": "cometa"}]}),
    );
    hub.publish_snapshot(View::Alerts, json!({"items": [], "sounds": custom}));
    let server = suit_overlay::start(
        ServerConfig {
            port,
            static_dir: static_dir.into(),
            keys: keys.clone(),
            alert_sounds: Some(sounds),
            race_music: None,
            banner_images: None,
        },
        hub.clone(),
    )
    .await
    .expect("overlay server");
    for view in View::ALL {
        println!(
            "http://127.0.0.1:{}/overlay/{}?token={}",
            server.port(),
            view.as_str(),
            keys.get(view.scope())
        );
    }
    let mut n = 0u64;
    loop {
        tokio::time::sleep(Duration::from_secs(3)).await;
        n += 1;
        hub.publish_event(
            View::Alerts,
            json!({"items": [{"id": format!("a{n}"), "kind": "follow", "displayName": format!("Viewer{n}")}]}),
            Some(format!("preview:{n}")),
        );
    }
}

/// A fresh folder for this run's sounds.
fn tempfile_dir() -> std::path::PathBuf {
    let dir = std::env::temp_dir().join(format!("suit-preview-sounds-{}", std::process::id()));
    let _ = std::fs::create_dir_all(&dir);
    dir
}
