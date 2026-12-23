//! Quantum Race host (SQP-032): runs the `suit-games` race for the desktop.
//!
//! * A race opens only while the stream is live and is bound to that live
//!   observation (one [`LiveWindow`] generation), as Coin rounds are.
//! * Lobby (`!unirse`, fees charged) → when the lobby time ends, entries
//!   close and the 10 s countdown starts with the grid formed → the
//!   simulation runs live at 10 Hz → the podium is paid.
//! * If that observation ends before the race does (offline, or a
//!   reconnect into a new generation), the race is cancelled as
//!   [`RaceEnd::Offline`]: nobody places and every fee is refunded (owner
//!   decision, 2026-12-16). A race found live at app start is cancelled the
//!   same way: its simulation is gone.
//! * `!turbo` arrives from the chat router as a [`TurboRequest`].
//!
//! The overlay `race` view gets a `proto: 1` snapshot on every phase change
//! and every second, `race.frame` every tick and `race.event` per event.

use std::time::Duration;

use serde::Serialize;
use sqlx::SqlitePool;
use suit_commands::{LiveWindow, TurboRequest};
use suit_core::{Error, ErrorCode, Millis, Result};
use suit_games::race::proto::{
    CameraMode, EventKind, Frame, GridEntry, PROTO, Phase, PodiumEntry, RaceEvent, Snapshot,
    TrackRef,
};
use suit_games::race::round::{self, RaceConfig, RaceEnd, RaceView};
use suit_games::race::sim::{OsRng, Race, RaceRng, SHIPS, race_ms_for};
use suit_games::race::track::{self, Track};
use tokio::sync::{Mutex, mpsc};

/// One simulation tick; the host loop runs at this rate.
pub const STEP: Duration = Duration::from_millis(100);
/// The countdown before the start (owner: entries close when it starts).
pub const COUNTDOWN_MS: Millis = 10_000;
/// Ticks simulated in one step at most, after a stall.
pub const MAX_CATCH_UP: u32 = 20;
/// A snapshot every this many ticks while running (reconnecting pages).
pub const SNAPSHOT_EVERY: u32 = 10;

/// What the Race page shows.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RaceStatus {
    /// The live race, or the last one that ended.
    pub race: Option<RaceView>,
    /// Whether a race may be opened now.
    pub live: bool,
    pub server_now: Millis,
    /// The grid in race order while it runs (from the countdown on);
    /// empty in the lobby and once the race has ended. Information only:
    /// the paid places are `race.podium`.
    pub standings: Vec<RaceStanding>,
}

/// One pilot in [`RaceStatus::standings`]. No viewer ids.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RaceStanding {
    /// 1-based place right now.
    pub place: u8,
    pub display_name: String,
    pub ship_id: String,
    /// 0–1000 of the track; 1000 once finished.
    pub progress_permille: u16,
    pub turbos_left: u8,
    pub turbo: bool,
    pub shield: bool,
    pub respawning: bool,
    /// Rank at the finish line, once crossed.
    pub finished_rank: Option<u8>,
}

fn standings(sim: &Race) -> Vec<RaceStanding> {
    let grid = sim.grid();
    sim.standings()
        .into_iter()
        .enumerate()
        .map(|(i, st)| {
            let g = grid.iter().find(|g| g.slot == st.slot);
            RaceStanding {
                place: u8::try_from(i + 1).unwrap_or(u8::MAX),
                display_name: g.map(|g| g.display_name.clone()).unwrap_or_default(),
                ship_id: g.map(|g| g.ship_id.clone()).unwrap_or_default(),
                progress_permille: st.progress_permille,
                turbos_left: st.turbos_left,
                turbo: st.turbo,
                shield: st.shield,
                respawning: st.respawning,
                finished_rank: st.finished_rank,
            }
        })
        .collect()
}

/// What one step produced, for the overlay.
#[derive(Debug, Default)]
pub struct Output {
    pub snapshot: Option<Snapshot>,
    pub frames: Vec<Frame>,
    pub events: Vec<RaceEvent>,
}

/// The race this host opened, and its simulation once the grid is formed.
struct Bound {
    race_id: String,
    generation: u64,
    track: Track,
    cosmetic_seed: u32,
    sim: Option<Race>,
    countdown_ends_at: Option<Millis>,
    started_at: Option<Millis>,
    cues: u32,
    /// The streamer's song this race plays, as `(id, url)` (SQP-045).
    song: Option<(String, String)>,
}

pub struct RaceHost {
    /// Held across every open, cancel and step.
    bound: Mutex<Option<Bound>>,
    turbo: Mutex<mpsc::UnboundedReceiver<TurboRequest>>,
    /// What to publish on the next step after an owner cancel: the
    /// snapshot and the `phase` event.
    pending: std::sync::Mutex<Option<(Snapshot, Vec<RaceEvent>)>>,
    /// Where the streamer's own songs are (SQP-045); none in tests.
    music: Option<suit_overlay::RaceMusicStore>,
}

fn storage(e: sqlx::Error) -> Error {
    Error::internal(format!("database error: {e}"))
}

fn random(e: suit_games::race::sim::RngError) -> Error {
    Error::internal(e.to_string())
}

pub fn offline() -> Error {
    Error::new(
        ErrorCode::InvalidStateTransition,
        "races open only while the stream is live",
    )
    .with_details(serde_json::json!({ "reason": "offline" }))
}

/// The shared track the overlay draws, over the configured laps. A bad
/// route or lap count is the caller's mistake (`round` rejects it too).
fn load_track(config: &RaceConfig) -> Result<Track> {
    track::load(&config.system, config.variant, config.laps)
        .map_err(|e| Error::new(ErrorCode::InvalidArgument, e.to_string()))
}

fn track_ref(config: &RaceConfig, track: &Track) -> TrackRef {
    TrackRef {
        system: track.system.clone(),
        variant: track.variant,
        size: config.size,
        length_mm: track.length_mm,
        geometry_rev: track.geometry_rev.clone(),
        closed: track.closed,
        laps: track.laps,
        lap_length_mm: track.lap_mm,
    }
}

fn is_live(phase: Phase) -> bool {
    matches!(phase, Phase::Lobby | Phase::Countdown | Phase::Running)
}

impl RaceHost {
    pub fn new(turbo: mpsc::UnboundedReceiver<TurboRequest>) -> Self {
        Self {
            bound: Mutex::new(None),
            turbo: Mutex::new(turbo),
            pending: std::sync::Mutex::new(None),
            music: None,
        }
    }

    pub fn with_music(mut self, store: suit_overlay::RaceMusicStore) -> Self {
        self.music = Some(store);
        self
    }

    /// The id of the song the race in progress plays, if any.
    pub async fn playing_song(&self) -> Option<String> {
        self.bound
            .lock()
            .await
            .as_ref()
            .and_then(|b| b.song.as_ref().map(|(id, _)| id.clone()))
    }

    pub async fn status(
        &self,
        pool: &SqlitePool,
        live: &(dyn Fn() -> LiveWindow + Sync),
        now: Millis,
    ) -> Result<RaceStatus> {
        let bound = self.bound.lock().await;
        let mut c = pool.acquire().await.map_err(storage)?;
        let race = round::race_info(&mut c).await?;
        let standings = race
            .as_ref()
            .filter(|v| is_live(v.phase))
            .and_then(|v| bound.as_ref().filter(|b| b.race_id == v.id))
            .and_then(|b| b.sim.as_ref())
            .map(standings)
            .unwrap_or_default();
        Ok(RaceStatus {
            race,
            live: live().is_open(),
            server_now: now,
            standings,
        })
    }

    pub async fn open(
        &self,
        pool: &SqlitePool,
        live: &(dyn Fn() -> LiveWindow + Sync),
        config: RaceConfig,
        now: Millis,
    ) -> Result<RaceView> {
        let mut bound = self.bound.lock().await;
        let mut c = pool.acquire().await.map_err(storage)?;
        let generation = live().generation().ok_or_else(offline)?;
        let track = load_track(&config)?;
        let song = self.song_for(&config)?;
        let cosmetic_seed = OsRng.next_u32().map_err(random)?;
        let view = round::open_race(&mut c, config, now).await?;
        *bound = Some(Bound {
            race_id: view.id.clone(),
            generation,
            track,
            cosmetic_seed,
            sim: None,
            countdown_ends_at: None,
            started_at: None,
            cues: 0,
            song,
        });
        Ok(view)
    }

    /// The streamer cancels the race `id` (never a newer one); fees are
    /// refunded.
    pub async fn cancel(&self, pool: &SqlitePool, id: &str, now: Millis) -> Result<RaceView> {
        let mut bound = self.bound.lock().await;
        let mut c = pool.acquire().await.map_err(storage)?;
        let view = round::cancel_race(&mut c, id, now, RaceEnd::Owner).await?;
        if let Some(mut b) = bound.take().filter(|b| b.race_id == id) {
            let mut events: Vec<RaceEvent> = cancel_event(&mut b).into_iter().collect();
            stamp_cues(&mut b, &mut events);
            let snap = snapshot(&view, Some(&b), now);
            *self.pending.lock().expect("pending lock") = Some((snap, events));
        }
        Ok(view)
    }

    /// One host step: cancels a race whose live observation ended, moves
    /// lobby → countdown → running, applies `!turbo`, simulates the ticks
    /// that are due and pays the podium at the finish.
    ///
    /// `live` is read after the mutex and the connection are held, so a
    /// drop seen while waiting cancels instead of paying.
    pub async fn step(
        &self,
        pool: &SqlitePool,
        live: &(dyn Fn() -> LiveWindow + Sync),
        now: Millis,
    ) -> Result<Output> {
        let mut bound = self.bound.lock().await;
        let mut c = pool.acquire().await.map_err(storage)?;
        let live = live();
        let mut out = Output::default();
        if let Some((snap, events)) = self.pending.lock().expect("pending lock").take() {
            out.snapshot = Some(snap);
            out.events = events;
        }
        let turbos: Vec<TurboRequest> = {
            let mut rx = self.turbo.lock().await;
            std::iter::from_fn(|| rx.try_recv().ok()).collect()
        };
        let Some(view) = round::race_info(&mut c).await?.filter(|v| is_live(v.phase)) else {
            *bound = None;
            return Ok(out);
        };
        let ours = bound
            .as_ref()
            .filter(|b| b.race_id == view.id)
            .map(|b| b.generation);
        if ours.is_none() || live.generation() != ours {
            return self
                .end(&mut c, &mut bound, &view, RaceEnd::Offline, now, out)
                .await;
        }
        let b = bound.as_mut().expect("checked above");
        match view.phase {
            Phase::Lobby if now >= view.lobby_closes_at => {
                let (v, entrants) = round::start_countdown(&mut c, &view.id, now).await?;
                if entrants.is_empty() {
                    out.snapshot = Some(snapshot(&v, Some(b), now));
                    stamp_cues(b, &mut out.events);
                    *bound = None;
                    return Ok(out);
                }
                let race = Race::new(
                    b.track.clone(),
                    entrants,
                    &SHIPS,
                    race_ms_for(v.config.size, &b.track),
                    &mut OsRng,
                );
                match race {
                    Ok(sim) => {
                        b.sim = Some(sim);
                        b.countdown_ends_at = Some(now + COUNTDOWN_MS);
                        out.snapshot = Some(snapshot(&v, Some(b), now));
                    }
                    Err(_) => {
                        return self
                            .end(&mut c, &mut bound, &v, RaceEnd::Failed, now, out)
                            .await;
                    }
                }
            }
            Phase::Lobby => {
                if now.div_euclid(1_000) != (now - STEP.as_millis() as i64).div_euclid(1_000) {
                    out.snapshot = Some(snapshot(&view, Some(b), now));
                }
            }
            Phase::Countdown => {
                if b.countdown_ends_at.is_some_and(|t| now >= t) {
                    let v = round::mark_running(&mut c, &view.id, now).await?;
                    let Some(sim) = b.sim.as_mut() else {
                        return self
                            .end(&mut c, &mut bound, &v, RaceEnd::Failed, now, out)
                            .await;
                    };
                    match sim.go(&mut OsRng) {
                        Ok(events) => out.events.extend(events),
                        Err(_) => {
                            return self
                                .end(&mut c, &mut bound, &v, RaceEnd::Failed, now, out)
                                .await;
                        }
                    }
                    b.started_at = Some(now);
                    out.frames.push(sim.frame());
                    out.snapshot = Some(snapshot(&v, Some(b), now));
                }
            }
            Phase::Running => {
                let Some(sim) = b.sim.as_mut() else {
                    return self
                        .end(&mut c, &mut bound, &view, RaceEnd::Failed, now, out)
                        .await;
                };
                for t in turbos.iter().filter(|t| t.race_id == view.id) {
                    if let Ok(e) = sim.turbo(&t.pilot_id) {
                        out.events.push(e);
                    }
                }
                let elapsed = now - b.started_at.unwrap_or(now);
                let due = u32::try_from(elapsed / STEP.as_millis() as i64).unwrap_or(u32::MAX);
                let mut stepped = 0;
                let mut failed = false;
                while sim.phase() == Phase::Running && sim.tick() < due && stepped < MAX_CATCH_UP {
                    match sim.step(&mut OsRng) {
                        Ok(events) => out.events.extend(events),
                        Err(_) => {
                            failed = true;
                            break;
                        }
                    }
                    out.frames.push(sim.frame());
                    stepped += 1;
                }
                if failed {
                    return self
                        .end(&mut c, &mut bound, &view, RaceEnd::Failed, now, out)
                        .await;
                }
                if sim.phase() == Phase::Finished {
                    let order: Vec<String> =
                        sim.results().iter().map(|r| r.2.to_string()).collect();
                    match round::finish_race(&mut c, &view.id, &order, now).await {
                        Ok(v) => {
                            out.snapshot = Some(snapshot(&v, Some(b), now));
                            stamp_cues(b, &mut out.events);
                            *bound = None;
                        }
                        Err(e) if e.code == ErrorCode::Internal => return Err(e),
                        Err(_) => {
                            return self
                                .end(&mut c, &mut bound, &view, RaceEnd::Failed, now, out)
                                .await;
                        }
                    }
                } else if stepped > 0
                    && sim.tick() / SNAPSHOT_EVERY != (sim.tick() - stepped) / SNAPSHOT_EVERY
                {
                    out.snapshot = Some(snapshot(&view, Some(b), now));
                }
            }
            _ => {}
        }
        if let Some(b) = bound.as_mut() {
            stamp_cues(b, &mut out.events);
        }
        Ok(out)
    }

    /// Cancels the race (refunding every fee) and ends this host's binding.
    async fn end(
        &self,
        c: &mut sqlx::SqliteConnection,
        bound: &mut Option<Bound>,
        view: &RaceView,
        reason: RaceEnd,
        now: Millis,
        mut out: Output,
    ) -> Result<Output> {
        let v = round::cancel_race(c, &view.id, now, reason).await?;
        let mut b = bound.take().filter(|b| b.race_id == view.id);
        if let Some(b) = b.as_mut() {
            out.events.extend(cancel_event(b));
            stamp_cues(b, &mut out.events);
        }
        out.snapshot = Some(snapshot(&v, b.as_ref(), now));
        Ok(out)
    }
}

/// The `phase` event of a cancel: from the simulation's phase, or from the
/// lobby when the grid was never formed. None if the race already ended.
fn cancel_event(b: &mut Bound) -> Option<RaceEvent> {
    match b.sim.as_mut() {
        Some(sim) => sim.cancel(),
        None => Some(RaceEvent {
            tick: 0,
            kind: EventKind::Phase {
                from: Phase::Lobby,
                to: Phase::Cancelled,
            },
            cue: None,
        }),
    }
}

fn stamp_cues(b: &mut Bound, events: &mut [RaceEvent]) {
    let short: String = b.race_id.chars().take(8).collect();
    for e in events.iter_mut().filter(|e| e.cue.is_none()) {
        b.cues += 1;
        e.cue = Some(format!("race:{short}:{}", b.cues));
    }
}

impl RaceHost {
    /// The `(id, url)` of the streamer's song a config names; a song that
    /// is not stored refuses the race, so it never starts silent.
    fn song_for(&self, config: &RaceConfig) -> Result<Option<(String, String)>> {
        let Some(id) = round::custom_song_id(&config.music_track) else {
            return Ok(None);
        };
        let url = self.music.as_ref().and_then(|m| m.url_of(id));
        match url {
            Some(url) => Ok(Some((id.to_owned(), url))),
            None => Err(Error::new(ErrorCode::InvalidArgument, "no such race song")
                .with_details(serde_json::json!({ "raceMusic": "UNKNOWN_SONG" }))),
        }
    }
}

/// The `proto: 1` snapshot of a race as stored, with its simulation if any.
fn snapshot(view: &RaceView, b: Option<&Bound>, now: Millis) -> Snapshot {
    let sim = b.and_then(|b| b.sim.as_ref());
    // A stored race without its simulation (after a restart) still names
    // its track: the shared files are built in.
    let track = match b {
        Some(b) => track_ref(&view.config, &b.track),
        None => match load_track(&view.config) {
            Ok(t) => track_ref(&view.config, &t),
            Err(_) => TrackRef {
                system: view.config.system.clone(),
                variant: view.config.variant,
                size: view.config.size,
                length_mm: 0,
                geometry_rev: String::new(),
                closed: track::is_closed(&view.config.system),
                laps: view.config.laps,
                lap_length_mm: 0,
            },
        },
    };
    let grid = match sim {
        Some(s) => s.grid(),
        None => view
            .pilots
            .iter()
            .enumerate()
            .map(|(i, name)| GridEntry {
                pilot_id: format!("p{}", i + 1),
                display_name: name.clone(),
                ship_id: String::new(),
                slot: u8::try_from(i).unwrap_or(u8::MAX),
                shielded: false,
            })
            .collect(),
    };
    let podium = if view.phase == Phase::Finished {
        let results = sim.map(Race::results).unwrap_or_default();
        view.podium
            .iter()
            .map(|p| {
                let r = results.iter().find(|r| r.2 == p.pilot_id);
                let slot = r.map_or(0, |r| r.1);
                PodiumEntry {
                    rank: p.rank,
                    slot,
                    pilot_id: p.pilot_id.clone(),
                    display_name: p.display_name.clone(),
                    ship_id: grid
                        .iter()
                        .find(|g| g.pilot_id == p.pilot_id)
                        .map(|g| g.ship_id.clone())
                        .unwrap_or_default(),
                    sim_ms: r.map_or(0, |r| r.3),
                    prize_kind: view.config.prize_kind,
                    // A skipped winner was paid nothing.
                    prize_amount: p.amount.filter(|_| p.paid),
                }
            })
            .collect()
    } else {
        Vec::new()
    };
    Snapshot {
        proto: PROTO,
        race_id: view.id.clone(),
        phase: view.phase,
        track,
        tick: sim.map_or(0, Race::tick),
        sim_ms: sim.map_or(0, Race::sim_ms),
        last_frame: sim
            .filter(|s| s.tick() > 0 || s.phase() != Phase::Countdown)
            .map(Race::frame),
        chokes: sim.map(Race::chokes).unwrap_or_default(),
        crates: sim.map(Race::crates).unwrap_or_default(),
        countdown_ends_at: match view.phase {
            Phase::Countdown => b.and_then(|b| b.countdown_ends_at),
            Phase::Lobby => Some(view.lobby_closes_at).filter(|t| *t > now),
            _ => None,
        },
        camera_mode: CameraMode::AutoTv,
        cosmetic_seed: b.map_or(0, |b| b.cosmetic_seed),
        prize_kind: view.config.prize_kind,
        // A song of the streamer's own plays through `customAudioUrl`; the
        // page falls back to the system's theme (`auto`) without it.
        music_track: if round::custom_song_id(&view.config.music_track).is_some() {
            "auto".into()
        } else {
            view.config.music_track.clone()
        },
        custom_audio_url: b.and_then(|b| b.song.as_ref().map(|(_, url)| url.clone())),
        podium,
        grid,
    }
}

/// The host loop: one step every 100 ms, published to the overlay.
pub async fn run(app: tauri::AppHandle) {
    use suit_overlay::View;
    use tauri::Manager;
    loop {
        tokio::time::sleep(STEP).await;
        let state = app.state::<crate::state::AppState>();
        let Some(db) = state.database() else { continue };
        let live = || state.twitch.live_now();
        let out = match state
            .race
            .step(&db.pool, &live, suit_core::now_millis())
            .await
        {
            Ok(out) => out,
            Err(e) => {
                tracing::warn!(code = ?e.code, "race step failed; retrying");
                continue;
            }
        };
        let hub = &state.overlay.hub;
        for f in out.frames {
            if let Ok(v) = serde_json::to_value(&f) {
                hub.publish_topic_event(View::Race, "race.frame", v, None);
            }
        }
        for e in out.events {
            let cue = e.cue.clone();
            if let Ok(v) = serde_json::to_value(&e) {
                hub.publish_topic_event(View::Race, "race.event", v, cue);
            }
        }
        if let Some(s) = out.snapshot
            && let Ok(v) = serde_json::to_value(&s)
        {
            crate::diag::PHASES.observe("race", &v);
            hub.publish_snapshot(View::Race, v);
        }
    }
}

#[cfg(test)]
mod tests {
    use suit_core::DataEnvironment;
    use suit_db::{OpenOptions, open_database};
    use suit_games::race::proto::{EventKind, PrizeKind, TrackSize};
    use suit_games::race::round::JoinOutcome;

    use super::*;

    const T0: Millis = 1_765_700_000_000;

    async fn pool() -> (tempfile::TempDir, SqlitePool) {
        let dir = tempfile::tempdir().unwrap();
        let mut o = OpenOptions::new(dir.path().join("suit.sqlite"), DataEnvironment::Demo);
        o.now = Some(T0);
        let db = open_database(o).await.unwrap();
        let mut c = db.pool.acquire().await.unwrap();
        suit_economy::ensure_rules(&mut c, T0 - 60_000)
            .await
            .unwrap();
        (dir, db.pool.clone())
    }

    fn live(generation: u64) -> LiveWindow {
        LiveWindow::Open {
            generation,
            since: T0 - 60_000,
        }
    }

    fn config() -> RaceConfig {
        RaceConfig {
            system: "nyx".into(),
            variant: 2,
            size: TrackSize::Small,
            prize_kind: PrizeKind::Qc,
            prize_amount: 1_000,
            caja_label: None,
            entry_fee_qc: 100,
            lobby_seconds: 30,
            laps: 1,
            music_track: "auto".into(),
        }
    }

    /// `n` followers with 500 QC each, joined to the open lobby.
    async fn join(pool: &SqlitePool, n: i64) -> Vec<i64> {
        let mut c = pool.acquire().await.unwrap();
        let mut users = Vec::new();
        for i in 0..n {
            let u = sqlx::query(
                "INSERT INTO users (twitch_user_id, login, display_name, is_follower, created_at, updated_at) \
                 VALUES (?, ?, ?, 1, ?, ?)",
            )
            .bind(format!("{}", 500 + i))
            .bind(format!("pilot{i}"))
            .bind(format!("Pilot{i}"))
            .bind(T0)
            .bind(T0)
            .execute(&mut *c)
            .await
            .unwrap()
            .last_insert_rowid();
            let ev = format!("seed-{i}");
            let op = suit_economy::Op {
                event_id: &ev,
                actor: "test",
                source: "presence",
                reason: None,
                at: T0,
            };
            suit_economy::credit_qc(&mut c, u, 500, op).await.unwrap();
            let out = round::join_race(&mut c, u, &format!("Pilot{i}"), None, T0 + 1_000)
                .await
                .unwrap();
            assert_eq!(out, JoinOutcome::Joined);
            users.push(u);
        }
        users
    }

    async fn qc(pool: &SqlitePool, user: i64) -> i64 {
        let mut c = pool.acquire().await.unwrap();
        suit_economy::balances(&mut c, user).await.unwrap().qc
    }

    fn host() -> (RaceHost, mpsc::UnboundedSender<TurboRequest>) {
        let (tx, rx) = mpsc::unbounded_channel();
        (RaceHost::new(rx), tx)
    }

    #[tokio::test]
    async fn a_race_runs_from_lobby_to_a_paid_podium() {
        let (_d, pool) = pool().await;
        let (host, turbo) = host();
        let e = host
            .open(&pool, &|| LiveWindow::Closed, config(), T0)
            .await
            .unwrap_err();
        assert_eq!(e.details.unwrap()["reason"], "offline");
        let race = host.open(&pool, &|| live(4), config(), T0).await.unwrap();
        let users = join(&pool, 3).await;
        // Lobby: nothing changes before it closes.
        let out = host.step(&pool, &|| live(4), T0 + 29_000).await.unwrap();
        assert!(out.frames.is_empty() && out.events.is_empty());
        let status = host.status(&pool, &|| live(4), T0 + 29_000).await.unwrap();
        assert!(status.standings.is_empty(), "no grid in the lobby");
        // Entries close; the grid forms and the countdown starts.
        let out = host.step(&pool, &|| live(4), T0 + 30_000).await.unwrap();
        let snap = out.snapshot.unwrap();
        assert_eq!(snap.phase, Phase::Countdown);
        assert_eq!(snap.grid.len(), 3);
        assert_eq!(snap.countdown_ends_at, Some(T0 + 40_000));
        assert!(
            snap.grid
                .iter()
                .all(|g| SHIPS.contains(&g.ship_id.as_str()))
        );
        let status = host.status(&pool, &|| live(4), T0 + 30_000).await.unwrap();
        let places: Vec<u8> = status.standings.iter().map(|s| s.place).collect();
        assert_eq!(places, [1, 2, 3], "the grid shows from the countdown");
        assert!(
            status
                .standings
                .iter()
                .all(|s| s.turbos_left == 3 && s.progress_permille < 1_000)
        );
        // Go.
        let out = host.step(&pool, &|| live(4), T0 + 40_000).await.unwrap();
        assert_eq!(out.snapshot.unwrap().phase, Phase::Running);
        assert!(out.events.iter().any(|e| matches!(
            e.kind,
            EventKind::Phase {
                to: Phase::Running,
                ..
            }
        )));
        turbo
            .send(TurboRequest {
                race_id: race.id.clone(),
                pilot_id: "p1".into(),
            })
            .unwrap();
        let mut now = T0 + 40_000;
        let mut all = Vec::new();
        let mut last = None;
        let mut frames = 0;
        for _ in 0..400 {
            now += 1_000;
            let out = host.step(&pool, &|| live(4), now).await.unwrap();
            frames += out.frames.len();
            assert!(out.frames.len() <= MAX_CATCH_UP as usize);
            all.extend(out.events);
            if let Some(s) = out.snapshot {
                last = Some(s);
            }
            if last.as_ref().is_some_and(|s| s.phase == Phase::Finished) {
                break;
            }
        }
        let last = last.unwrap();
        assert_eq!(last.phase, Phase::Finished);
        let status = host.status(&pool, &|| live(4), now).await.unwrap();
        assert!(
            status.standings.is_empty(),
            "the podium replaces the standings"
        );
        assert_eq!(last.podium.len(), 3);
        assert!(frames > 100, "10 Hz frames: {frames}");
        assert!(
            all.iter()
                .any(|e| matches!(e.kind, EventKind::Turbo { uses_left: 2, .. }))
        );
        let finishes = all
            .iter()
            .filter(|e| matches!(e.kind, EventKind::Finish { .. }))
            .count();
        assert_eq!(finishes, 3);
        let cues: std::collections::HashSet<_> =
            all.iter().map(|e| e.cue.clone().unwrap()).collect();
        assert_eq!(cues.len(), all.len(), "every event has its own cue");
        let mut total = 0;
        for u in &users {
            total += qc(&pool, *u).await;
        }
        assert_eq!(total, 3 * 400 + 1_000, "fees in, the whole prize out");
        let amounts: Vec<_> = last.podium.iter().map(|p| p.prize_amount).collect();
        assert_eq!(amounts, [Some(550), Some(300), Some(150)]);
        // Over: nothing more happens.
        let out = host.step(&pool, &|| live(4), now + 1_000).await.unwrap();
        assert!(out.snapshot.is_none() && out.frames.is_empty());
    }

    #[tokio::test]
    async fn a_skipped_winner_shows_no_prize_amount() {
        let (_d, pool) = pool().await;
        let (host, _t) = host();
        host.open(&pool, &|| live(4), config(), T0).await.unwrap();
        let users = join(&pool, 3).await;
        host.step(&pool, &|| live(4), T0 + 30_000).await.unwrap();
        host.step(&pool, &|| live(4), T0 + 40_000).await.unwrap();
        // Pilot0 is quarantined mid-race: placed, but not paid.
        let mut c = pool.acquire().await.unwrap();
        suit_economy::set_quarantine(&mut c, users[0], true, "q0", "test", "owner", T0 + 41_000)
            .await
            .unwrap();
        drop(c);
        let mut now = T0 + 40_000;
        let last = loop {
            now += 1_000;
            let out = host.step(&pool, &|| live(4), now).await.unwrap();
            if let Some(s) = out.snapshot.filter(|s| s.phase == Phase::Finished) {
                break s;
            }
            assert!(now < T0 + 400_000, "the race ends");
        };
        for p in &last.podium {
            let paid = p.display_name != "Pilot0";
            assert_eq!(p.prize_amount.is_some(), paid, "{p:?}");
        }
        assert_eq!(qc(&pool, users[0]).await, 400, "fee only");
    }

    #[tokio::test]
    async fn a_stream_drop_cancels_and_refunds_at_any_phase() {
        for (drop_at, phase) in [
            (T0 + 10_000, Phase::Lobby),
            (T0 + 35_000, Phase::Countdown),
            (T0 + 45_000, Phase::Running),
        ] {
            let (_d, pool) = pool().await;
            let (host, _turbo) = host();
            host.open(&pool, &|| live(1), config(), T0).await.unwrap();
            let users = join(&pool, 2).await;
            let mut now = T0;
            while now < drop_at {
                now += 5_000;
                host.step(&pool, &|| live(1), now).await.unwrap();
            }
            let mut c = pool.acquire().await.unwrap();
            assert_eq!(
                round::race_info(&mut c).await.unwrap().unwrap().phase,
                phase
            );
            drop(c);
            // Live again, but a new observation: the race is cancelled.
            let out = host.step(&pool, &|| live(2), now + 100).await.unwrap();
            let snap = out.snapshot.unwrap();
            assert_eq!(snap.phase, Phase::Cancelled);
            assert!(snap.podium.is_empty());
            assert!(
                out.events.iter().any(|e| e.kind
                    == EventKind::Phase {
                        from: phase,
                        to: Phase::Cancelled
                    }),
                "{phase:?}: {:?}",
                out.events
            );
            for u in &users {
                assert_eq!(qc(&pool, *u).await, 500, "refunded ({phase:?})");
            }
        }
    }

    #[tokio::test]
    async fn a_race_this_host_did_not_open_is_cancelled() {
        let (_d, pool) = pool().await;
        let (old, _t) = host();
        old.open(&pool, &|| live(1), config(), T0).await.unwrap();
        let users = join(&pool, 2).await;
        // The app restarts: a new host, same observation.
        let (host, _t2) = host();
        let out = host.step(&pool, &|| live(1), T0 + 5_000).await.unwrap();
        assert_eq!(out.snapshot.unwrap().phase, Phase::Cancelled);
        let mut c = pool.acquire().await.unwrap();
        let v = round::race_info(&mut c).await.unwrap().unwrap();
        assert_eq!(v.end_reason, Some(RaceEnd::Offline));
        drop(c);
        for u in &users {
            assert_eq!(qc(&pool, *u).await, 500);
        }
    }

    #[tokio::test]
    async fn the_owner_cancel_is_published_on_the_next_step() {
        let (_d, pool) = pool().await;
        let (host, _t) = host();
        let race = host.open(&pool, &|| live(1), config(), T0).await.unwrap();
        let users = join(&pool, 1).await;
        host.step(&pool, &|| live(1), T0 + 30_000).await.unwrap();
        let v = host.cancel(&pool, &race.id, T0 + 31_000).await.unwrap();
        assert_eq!(v.end_reason, Some(RaceEnd::Owner));
        assert_eq!(qc(&pool, users[0]).await, 500);
        let out = host.step(&pool, &|| live(1), T0 + 31_100).await.unwrap();
        assert_eq!(out.snapshot.unwrap().phase, Phase::Cancelled);
        let [cancelled] = out.events.as_slice() else {
            panic!("one phase event: {:?}", out.events)
        };
        assert!(matches!(
            cancelled.kind,
            EventKind::Phase {
                to: Phase::Cancelled,
                ..
            }
        ));
        assert!(cancelled.cue.is_some());
        assert!(
            host.step(&pool, &|| live(1), T0 + 31_200)
                .await
                .unwrap()
                .snapshot
                .is_none()
        );
    }

    #[tokio::test]
    async fn nobody_in_cancels_at_the_countdown() {
        let (_d, pool) = pool().await;
        let (host, _t) = host();
        host.open(&pool, &|| live(1), config(), T0).await.unwrap();
        let out = host.step(&pool, &|| live(1), T0 + 30_000).await.unwrap();
        let snap = out.snapshot.unwrap();
        assert_eq!(snap.phase, Phase::Cancelled);
    }

    fn ipc_sample() -> RaceStatus {
        RaceStatus {
            race: Some(RaceView {
                id: "00000000-0000-4000-8000-000000000032".into(),
                phase: Phase::Finished,
                config: RaceConfig {
                    caja_label: None,
                    ..config()
                },
                opens_at: T0,
                lobby_closes_at: T0 + 30_000,
                countdown_at: Some(T0 + 30_000),
                started_at: Some(T0 + 40_000),
                ended_at: Some(T0 + 101_000),
                end_reason: None,
                pilots: vec!["Pilot0".into()],
                podium: vec![round::Placed {
                    rank: 1,
                    pilot_id: "p1".into(),
                    display_name: "Pilot0".into(),
                    amount: Some(1_000),
                    paid: true,
                }],
                refunded: 0,
            }),
            live: true,
            server_now: T0 + 102_000,
            // Shape only: the host sends standings while the race runs.
            standings: vec![RaceStanding {
                place: 1,
                display_name: "Pilot0".into(),
                ship_id: "falcon".into(),
                progress_permille: 1_000,
                turbos_left: 2,
                turbo: false,
                shield: true,
                respawning: false,
                finished_rank: Some(1),
            }],
        }
    }

    #[test]
    #[ignore = "writes the fixture"]
    fn write_ipc_fixture() {
        std::fs::write(
            concat!(
                env!("CARGO_MANIFEST_DIR"),
                "/../../../tests/fixtures/suit-race-ipc.json"
            ),
            serde_json::to_string_pretty(&ipc_sample()).unwrap(),
        )
        .unwrap();
    }

    #[test]
    fn the_ipc_json_matches_the_shared_fixture() {
        let fixture: serde_json::Value = serde_json::from_str(include_str!(
            "../../../../tests/fixtures/suit-race-ipc.json"
        ))
        .unwrap();
        assert_eq!(serde_json::to_value(ipc_sample()).unwrap(), fixture);
    }

    #[tokio::test]
    async fn the_snapshot_matches_the_overlay_contract_keys() {
        let (_d, pool) = pool().await;
        let (host, _t) = host();
        host.open(&pool, &|| live(1), config(), T0).await.unwrap();
        join(&pool, 2).await;
        let out = host.step(&pool, &|| live(1), T0 + 30_000).await.unwrap();
        let v = serde_json::to_value(out.snapshot.unwrap()).unwrap();
        let fixture: serde_json::Value = serde_json::from_str(include_str!(
            "../../../../tests/fixtures/suit-race-proto1.json"
        ))
        .unwrap();
        let keys = |v: &serde_json::Value| {
            let mut k: Vec<String> = v.as_object().unwrap().keys().cloned().collect();
            k.sort();
            k
        };
        assert_eq!(keys(&v), keys(&fixture["snapshot"]));
        assert_eq!(v["track"]["size"], "small");
        assert_eq!(v["cameraMode"], "auto_tv");
        assert_eq!(keys(&v["track"]), keys(&fixture["snapshot"]["track"]));
    }

    /// SQP-045: a race with the streamer's own song sends its address, and a
    /// song that is not stored refuses the race before anything is charged.
    #[tokio::test]
    async fn a_custom_song_plays_through_custom_audio_url() {
        let (_d, pool) = pool().await;
        let dir = tempfile::tempdir().unwrap();
        let store = suit_overlay::RaceMusicStore::new(dir.path());
        let mut ogg = b"OggS".to_vec();
        ogg.resize(300, 9);
        let song = store.add("Mi tema", &ogg).unwrap();
        let (host, _t) = host();
        let host = host.with_music(store.clone());

        let missing = RaceConfig {
            music_track: format!("custom:{}", "0".repeat(32)),
            ..config()
        };
        let e = host
            .open(&pool, &|| live(1), missing, T0)
            .await
            .unwrap_err();
        assert_eq!(e.code, ErrorCode::InvalidArgument);
        assert_eq!(e.details.unwrap()["raceMusic"], "UNKNOWN_SONG");
        assert!(host.playing_song().await.is_none());

        let cfg = RaceConfig {
            music_track: format!("custom:{}", song.id),
            ..config()
        };
        host.open(&pool, &|| live(1), cfg, T0).await.unwrap();
        assert_eq!(host.playing_song().await.as_deref(), Some(song.id.as_str()));
        join(&pool, 2).await;
        let out = host.step(&pool, &|| live(1), T0 + 30_000).await.unwrap();
        let v = serde_json::to_value(out.snapshot.unwrap()).unwrap();
        assert_eq!(v["musicTrack"], "auto", "fallback if the song cannot play");
        assert_eq!(v["customAudioUrl"], format!("/media/{}.ogg", song.id));
        assert_eq!(v["customAudioUrl"], store.url_of(&song.id).unwrap());
    }

    /// SQP-039: a closed circuit runs on the shared file the overlay draws,
    /// over the configured laps, and the snapshot says so.
    #[tokio::test]
    async fn a_closed_circuit_races_the_shared_track_over_its_laps() {
        let (_d, pool) = pool().await;
        let (host, _t) = host();
        let cfg = RaceConfig {
            system: "orison".into(),
            variant: 3,
            laps: 4,
            music_track: "off".into(),
            ..config()
        };
        host.open(&pool, &|| live(1), cfg, T0).await.unwrap();
        join(&pool, 2).await;
        let out = host.step(&pool, &|| live(1), T0 + 30_000).await.unwrap();
        let v = serde_json::to_value(out.snapshot.unwrap()).unwrap();
        let shared: serde_json::Value =
            serde_json::from_str(track::shared_json("orison", 3).unwrap()).unwrap();
        let lap = v["track"]["lapLengthMm"].as_i64().unwrap();
        assert_eq!(v["track"]["geometryRev"], shared["geometryRev"]);
        assert_eq!(v["track"]["closed"], true);
        assert_eq!(v["track"]["laps"], 4);
        assert_eq!(v["track"]["lengthMm"].as_i64().unwrap(), lap * 4);
        assert_eq!(v["musicTrack"], "off");
        // An open route keeps one lap.
        let one = track::load("nyx", 2, 1).unwrap();
        assert_eq!(
            (one.closed, one.laps, one.lap_mm),
            (false, 1, one.length_mm)
        );
    }
}
