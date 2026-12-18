//! The `proto: 1` messages of the overlay `race` view (ADR-0024, contract
//! agreed in #81 on 2026-12-18). Rust simulates; the overlay only draws.
//!
//! * `snapshot`: on connect and after a reconnect. The podium appears only
//!   once the race has finished.
//! * [`Frame`] (`race.frame`): every 100 ms of simulation, integers only.
//! * [`RaceEvent`] (`race.event`): discrete events, each with its `tick`.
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

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TrackRef {
    /// Star system, e.g. `stanton`.
    pub system: String,
    /// 1–5.
    pub variant: u8,
    /// `s`, `m`, `l` or `xl` (the four race sizes).
    pub size: String,
    pub length_mm: i64,
    /// SHA-256 (hex) of the shared track JSON bytes.
    pub geometry_rev: String,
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
pub struct Frame {
    pub tick: u32,
    #[serde(rename = "simMs")]
    pub sim_ms: i64,
    pub p: Vec<ShipSample>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Hazard {
    Asteroid,
    Missile,
    Worm,
    Nebula,
    BlackHole,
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
    pub id: u16,
    pub kind: CrateKind,
    pub s_mm: i64,
    pub lat_mm: i64,
    pub active: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BlackHole {
    pub s_mm: i64,
    pub until_tick: u32,
}

/// What happened. `cue` (set by the host) lets the overlay play each
/// sound once; events are never replayed from a snapshot.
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
    /// `class`: 1–3, a bounded intensity for sparks and sound.
    Collision {
        a: u8,
        b: u8,
        class: u8,
    },
    Worm {
        crater: u8,
        slots: Vec<u8>,
        until_tick: u32,
    },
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
    Crate {
        id: u16,
        active: bool,
        by_slot: Option<u8>,
    },
    Missile {
        from_slot: u8,
        target_slot: u8,
    },
    /// The outcome of a missile, decided when it lands.
    MissileHit {
        target_slot: u8,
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
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PodiumEntry {
    pub rank: u8,
    pub slot: u8,
    pub display_name: String,
    pub sim_ms: i64,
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
    pub frame: Option<Frame>,
    /// Current width of each choke zone, in track order.
    pub chokes_mm: Vec<i64>,
    pub black_hole: Option<BlackHole>,
    pub crates: Vec<CrateState>,
    /// Host clock while `phase == countdown`.
    pub countdown_ends_at: Option<i64>,
    /// Presentation only; never persisted.
    pub camera_mode: String,
    /// Seeds cosmetic randomness only (sparks, debris); never positions.
    pub cosmetic_seed: u32,
    /// Only when `phase == finished`.
    pub podium: Option<Vec<PodiumEntry>>,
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
                system: "stanton".into(),
                variant: 1,
                size: "m".into(),
                length_mm: 2_200_000,
                geometry_rev: "0".repeat(64),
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
            frame: Some(Frame {
                tick: 1200,
                sim_ms: 120_000,
                p: vec![[0, 2_200_000, -1500, 0, i64::from(flags::FINISHED)]],
            }),
            chokes_mm: vec![6300, 12_000],
            black_hole: Some(BlackHole {
                s_mm: 900_000,
                until_tick: 1230,
            }),
            crates: vec![CrateState {
                id: 1,
                kind: CrateKind::Missile,
                s_mm: 500_000,
                lat_mm: 2000,
                active: false,
            }],
            countdown_ends_at: None,
            camera_mode: "global".into(),
            cosmetic_seed: 7,
            podium: Some(vec![PodiumEntry {
                rank: 1,
                slot: 0,
                display_name: "Pilot1".into(),
                sim_ms: 119_900,
            }]),
        };
        let events: Vec<RaceEvent> = [
            EventKind::Turbo {
                slot: 0,
                uses_left: 2,
            },
            EventKind::Collision {
                a: 0,
                b: 1,
                class: 2,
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
                id: 1,
                active: false,
                by_slot: Some(0),
            },
            EventKind::Missile {
                from_slot: 0,
                target_slot: 1,
            },
            EventKind::MissileHit { target_slot: 1 },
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
            kind,
        })
        .collect();
        serde_json::json!({ "snapshot": snapshot, "events": events })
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
    fn messages_round_trip() {
        let v = sample();
        let s: Snapshot = serde_json::from_value(v["snapshot"].clone()).unwrap();
        let e: Vec<RaceEvent> = serde_json::from_value(v["events"].clone()).unwrap();
        assert_eq!(serde_json::json!({ "snapshot": s, "events": e }), v);
    }
}
