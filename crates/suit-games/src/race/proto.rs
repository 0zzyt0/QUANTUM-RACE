//! The `proto: 1` messages of the overlay `race` view (ADR-0024, contract
//! agreed in #81 on 2026-12-18). Rust simulates; the overlay only draws.
//!
//! * `snapshot`: on connect and after a reconnect. The podium appears only
//!   once the race has finished.
//! * [`Frame`] (overlay topic `race.frame`): every 100 ms of simulation,
//!   integers only.
//! * [`RaceEvent`] (overlay topic `race.event`): discrete events, each with
//!   its `tick`.
//!   Final ranks come **only** from [`EventKind::Finish`].
//!
//! New fields are only ever added; a breaking change bumps [`PROTO`].

use serde::{Deserialize, Serialize};

/// The protocol version carried in every payload.
pub const PROTO: u32 = 1;
/// Simulation time between two frames.
pub const FRAME_MS: u32 = 100;

/// Bits of a ship's `flags` in a [`Frame`].
pub mod flags {
    pub const TURBO: u32 = 1;
    pub const SHIELD: u32 = 1 << 1;
    /// Latched by a Space Worm.
    pub const LATCHED: u32 = 1 << 2;
    /// Exploded and respawning (never a permanent DNF).
    pub const RESPAWNING: u32 = 1 << 3;
    pub const IN_NEBULA: u32 = 1 << 4;
    pub const FINISHED: u32 = 1 << 5;
    /// Caught by the black hole.
    pub const IN_BLACK_HOLE: u32 = 1 << 6;
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Phase {
    /// `!unirse` open.
    Lobby,
    /// 10 s; entries, ship changes and `!turbo` are closed.
    Countdown,
    Running,
    Finished,
    /// Cancelled (owner, or a stream drop): nobody is paid, entries refunded.
    Cancelled,
}

/// The four race sizes.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum TrackSize {
    Small,
    Medium,
    Large,
    Xl,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TrackRef {
    /// One of the 5 open routes (`stanton`, `pyro`, `nyx`, `terra`,
    /// `crusader`) or the 5 closed circuits (`arccorp`, `microtech`,
    /// `hurston`, `grimhex`, `orison`).
    pub system: String,
    /// 0–4.
    pub variant: u8,
    pub size: TrackSize,
    /// The whole race: `lapLengthMm × laps`.
    pub length_mm: i64,
    /// The shared track file's `geometryRev` (`crates/suit-games/tracks`).
    pub geometry_rev: String,
    /// A closed circuit, raced over `laps` laps (SQP-039).
    pub closed: bool,
    /// 1 on open routes; 1–10 on closed circuits.
    pub laps: u8,
    /// One lap (the whole route when open).
    pub lap_length_mm: i64,
}

/// One racer. No Twitch ids: `pilot_id` is an opaque per-race id.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GridEntry {
    pub pilot_id: String,
    pub display_name: String,
    pub ship_id: String,
    pub slot: u8,
    pub shielded: bool,
}

/// One ship in a frame: `[slot, s_mm, lat_mm, speed_mm_s, flags]`.
pub type ShipSample = [i64; 5];

/// `race.frame`: every ship at one simulation tick.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Frame {
    pub tick: u32,
    pub sim_ms: i64,
    pub p: Vec<ShipSample>,
    /// Where the black hole is, while one is open.
    pub black_hole_s_mm: Option<i64>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Hazard {
    Asteroid,
    Missile,
    Worm,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum CrateKind {
    Shield,
    Missile,
    Phase,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CrateState {
    /// The track's crate id, e.g. `crate-3`.
    pub id: String,
    pub kind: CrateKind,
    pub s_mm: i64,
    pub lat_mm: i64,
    pub active: bool,
}

/// A single-file choke zone, in track order.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChokeState {
    pub index: u8,
    pub occupied_by_slot: Option<u8>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum PrizeKind {
    Qc,
    Tickets,
    /// La Caja: first place only.
    Caja,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum CameraMode {
    Global,
    Leader,
    Pack,
    Tail,
    AutoTv,
    Free,
}

/// What happened. Events are never replayed from a snapshot.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum EventKind {
    Turbo {
        slot: u8,
        uses_left: u8,
    },
    /// `intensity`: 1–3, bounded, for sparks and sound.
    Collision {
        a: u8,
        b: u8,
        intensity: u8,
    },
    Worm {
        crater: u8,
        slots: Vec<u8>,
        until_tick: u32,
    },
    /// `cause` is `asteroid` or `missile`; a worm never explodes a ship.
    Explosion {
        slot: u8,
        cause: Hazard,
        respawn_tick: u32,
    },
    Shield {
        slot: u8,
        blocked: Hazard,
    },
    BlackHole {
        s_mm: i64,
        from_tick: u32,
        until_tick: u32,
    },
    /// `kind` is the event tag, so the crate's own kind is `kindType`.
    Crate {
        id: String,
        kind_type: CrateKind,
        active: bool,
        by_slot: Option<u8>,
    },
    /// Fired; it lands at `hit_tick` as an `explosion` or a `shield` event.
    Missile {
        from_slot: u8,
        target_slot: u8,
        hit_tick: u32,
    },
    PhaseJump {
        slot: u8,
        from_rank: u8,
        to_rank: u8,
        displaced_slot: Option<u8>,
    },
    Finish {
        slot: u8,
        rank: u8,
        sim_ms: i64,
    },
    Phase {
        from: Phase,
        to: Phase,
    },
}

/// `race.event`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RaceEvent {
    pub tick: u32,
    #[serde(flatten)]
    pub kind: EventKind,
    /// Plays the event's sound once, even if a page receives it twice.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cue: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PodiumEntry {
    /// 1–3.
    pub rank: u8,
    pub slot: u8,
    pub pilot_id: String,
    pub display_name: String,
    pub ship_id: String,
    pub sim_ms: i64,
    pub prize_kind: PrizeKind,
    /// The amount paid; none for La Caja.
    pub prize_amount: Option<i64>,
}

/// `snapshot`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    pub proto: u32,
    pub race_id: String,
    pub phase: Phase,
    pub track: TrackRef,
    pub grid: Vec<GridEntry>,
    pub tick: u32,
    pub sim_ms: i64,
    /// The last complete frame (none before `running`).
    pub last_frame: Option<Frame>,
    pub chokes: Vec<ChokeState>,
    pub crates: Vec<CrateState>,
    /// Host clock while `phase == countdown`.
    pub countdown_ends_at: Option<i64>,
    /// Presentation only; never persisted.
    pub camera_mode: CameraMode,
    /// Seeds cosmetic randomness only (sparks, debris); never positions.
    pub cosmetic_seed: u32,
    /// What 1st place wins (the podium splits it 55/30/15).
    pub prize_kind: PrizeKind,
    /// `auto`, `off` or a system's theme. Presentation only.
    pub music_track: String,
    /// The streamer's own song, as `/media/<id>.<ext>` on the overlay
    /// server, when the race plays one (SQP-045); `musicTrack` is then
    /// `auto`, the fallback if the song cannot be played.
    pub custom_audio_url: Option<String>,
    /// Only when `phase == finished`; empty otherwise.
    pub podium: Vec<PodiumEntry>,
}

#[cfg(test)]
mod tests {
    use super::*;

    /// One of every message, pinned in a fixture the overlay tests too.
    fn sample() -> serde_json::Value {
        let snapshot = Snapshot {
            proto: PROTO,
            race_id: "00000000-0000-4000-8000-000000000032".into(),
            phase: Phase::Finished,
            track: TrackRef {
                system: "arccorp".into(),
                variant: 0,
                size: TrackSize::Medium,
                length_mm: 6_600_000,
                geometry_rev: "v10c-0123456789abcdef".into(),
                closed: true,
                laps: 3,
                lap_length_mm: 2_200_000,
            },
            grid: vec![GridEntry {
                pilot_id: "p1".into(),
                display_name: "Pilot1".into(),
                ship_id: "cometa".into(),
                slot: 0,
                shielded: true,
            }],
            tick: 1200,
            sim_ms: 120_000,
            last_frame: Some(Frame {
                tick: 1200,
                sim_ms: 120_000,
                p: vec![[0, 6_600_000, -1500, 0, i64::from(flags::FINISHED)]],
                black_hole_s_mm: Some(900_000),
            }),
            chokes: vec![
                ChokeState {
                    index: 0,
                    occupied_by_slot: None,
                },
                ChokeState {
                    index: 1,
                    occupied_by_slot: Some(0),
                },
            ],
            crates: vec![CrateState {
                id: "crate-1".into(),
                kind: CrateKind::Missile,
                s_mm: 500_000,
                lat_mm: 2000,
                active: false,
            }],
            countdown_ends_at: None,
            camera_mode: CameraMode::AutoTv,
            cosmetic_seed: 7,
            prize_kind: PrizeKind::Caja,
            music_track: "auto".into(),
            custom_audio_url: Some("/media/0123456789abcdef0123456789abcdef.ogg".into()),
            podium: vec![PodiumEntry {
                rank: 1,
                slot: 0,
                pilot_id: "p1".into(),
                display_name: "Pilot1".into(),
                ship_id: "cometa".into(),
                sim_ms: 119_900,
                prize_kind: PrizeKind::Caja,
                prize_amount: None,
            }],
        };
        let events: Vec<RaceEvent> = [
            EventKind::Turbo {
                slot: 0,
                uses_left: 2,
            },
            EventKind::Collision {
                a: 0,
                b: 1,
                intensity: 2,
            },
            EventKind::Worm {
                crater: 3,
                slots: vec![0, 1],
                until_tick: 520,
            },
            EventKind::Explosion {
                slot: 1,
                cause: Hazard::Asteroid,
                respawn_tick: 640,
            },
            EventKind::Shield {
                slot: 0,
                blocked: Hazard::Worm,
            },
            EventKind::BlackHole {
                s_mm: 900_000,
                from_tick: 1200,
                until_tick: 1230,
            },
            EventKind::Crate {
                id: "crate-1".into(),
                kind_type: CrateKind::Missile,
                active: false,
                by_slot: Some(0),
            },
            EventKind::Missile {
                from_slot: 0,
                target_slot: 1,
                hit_tick: 515,
            },
            EventKind::PhaseJump {
                slot: 2,
                from_rank: 4,
                to_rank: 3,
                displaced_slot: Some(1),
            },
            EventKind::Finish {
                slot: 0,
                rank: 1,
                sim_ms: 119_900,
            },
            EventKind::Phase {
                from: Phase::Running,
                to: Phase::Finished,
            },
        ]
        .into_iter()
        .enumerate()
        .map(|(i, kind)| RaceEvent {
            tick: 500 + i as u32,
            cue: (i == 0).then(|| format!("race-turbo-{}", 500 + i)),
            kind,
        })
        .collect();
        // The other shapes the overlay must accept: a countdown (no frame,
        // no podium), a cancel (no podium) and a QC podium whose 2nd place
        // was skipped (placed, `prizeAmount: null`).
        // The countdown is on an open route (one lap, `music_track: off`).
        let countdown = Snapshot {
            track: TrackRef {
                system: "stanton".into(),
                variant: 2,
                size: TrackSize::Small,
                length_mm: 2_200_000,
                geometry_rev: "v9-0123456789abcdef".into(),
                closed: false,
                laps: 1,
                lap_length_mm: 2_200_000,
            },
            music_track: "off".into(),
            custom_audio_url: None,
            phase: Phase::Countdown,
            tick: 0,
            sim_ms: 0,
            last_frame: None,
            countdown_ends_at: Some(1_765_700_040_000),
            prize_kind: PrizeKind::Qc,
            podium: Vec::new(),
            ..snapshot.clone()
        };
        let cancelled = Snapshot {
            phase: Phase::Cancelled,
            countdown_ends_at: None,
            ..countdown.clone()
        };
        let place = |rank: u8, amount: Option<i64>| PodiumEntry {
            rank,
            slot: rank - 1,
            pilot_id: format!("p{rank}"),
            display_name: format!("Pilot{rank}"),
            ship_id: "falcon".into(),
            sim_ms: 119_000 + i64::from(rank) * 500,
            prize_kind: PrizeKind::Qc,
            prize_amount: amount,
        };
        let paid_qc = Snapshot {
            prize_kind: PrizeKind::Qc,
            podium: vec![place(1, Some(550)), place(2, None), place(3, Some(150))],
            ..snapshot.clone()
        };
        serde_json::json!({
            "snapshot": snapshot,
            "events": events,
            "snapshots": [countdown, cancelled, paid_qc],
        })
    }

    #[test]
    fn messages_match_the_shared_fixture() {
        let fixture: serde_json::Value = serde_json::from_str(include_str!(
            "../../../../tests/fixtures/suit-race-proto1.json"
        ))
        .unwrap();
        assert_eq!(sample(), fixture);
    }

    #[test]
    #[ignore = "writes the fixture"]
    fn write_fixture() {
        std::fs::write(
            concat!(
                env!("CARGO_MANIFEST_DIR"),
                "/../../tests/fixtures/suit-race-proto1.json"
            ),
            serde_json::to_string_pretty(&sample()).unwrap(),
        )
        .unwrap();
    }

    #[test]
    fn messages_round_trip() {
        let v = sample();
        let s: Snapshot = serde_json::from_value(v["snapshot"].clone()).unwrap();
        let e: Vec<RaceEvent> = serde_json::from_value(v["events"].clone()).unwrap();
        let more: Vec<Snapshot> = serde_json::from_value(v["snapshots"].clone()).unwrap();
        assert_eq!(
            serde_json::json!({ "snapshot": s, "events": e, "snapshots": more }),
            v
        );
    }
}
