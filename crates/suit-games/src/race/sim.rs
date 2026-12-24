//! The live race simulation (ADR-0024, owner rules of 2026-12-16/18).
//!
//! Rust is the only authority: the overlay draws the frames and events
//! this module emits. The race is simulated live, one 100 ms tick at a
//! time, because `!turbo` arrives from chat while it runs. Every random
//! choice comes from a [`RaceRng`], which is the OS CSPRNG in production,
//! so no race can be replayed from a seed.
//!
//! Units: millimetres, millimetres per second, ticks of [`FRAME_MS`].
//! Speed factors are per mille. No floating point.
//!
//! Values marked "owner-approved" were proposed in the SQP-032 handoff and
//! approved by the owner on 2026-12-18 (#81); the rest are owner rules.

use std::collections::HashMap;

use super::proto::{
    ChokeState, CrateKind, CrateState, EventKind, FRAME_MS, Frame, GridEntry, Hazard, Phase,
    RaceEvent, TrackSize, flags,
};
use super::track::Track;

/// The ships of the hangar (`SUIT_SHIP_IDS` in `packages/suit-renderers`).
pub const SHIPS: [&str; 20] = [
    "falcon",
    "lance",
    "manta",
    "hammer",
    "wasp",
    "raven",
    "trident",
    "mule",
    "comet",
    "specter",
    "kestrel",
    "bison",
    "scarab",
    "albatross",
    "dragon",
    "seraph",
    "cipher",
    "umbra",
    "bastion",
    "pulsar",
];

/// Ticks per second.
pub const TPS: i64 = 1000 / FRAME_MS as i64;

/// The first tick without an effect that starts at `tick` and lasts `ticks`
/// physics steps. Effects are checked as `until > t` in the steps after
/// `tick`, so it covers steps `tick + 1 ..= tick + ticks` exactly.
const fn ends_after(tick: u32, ticks: u32) -> u32 {
    tick + ticks + 1
}

/// Most pilots in one race.
pub const MAX_PILOTS: usize = 32;
/// `!turbo` uses per pilot and race (owner).
pub const TURBO_USES: u8 = 3;
/// Turbo duration, 1.5 s (owner).
pub const TURBO_TICKS: u32 = 15;
/// Owner-approved (2026-12-18): turbo speed factor.
pub const TURBO_PERMILLE: i64 = 1_500;
/// Worm latch: 2.0 s at 0.38× (v9 spec).
pub const WORM_TICKS: u32 = 20;
pub const WORM_PERMILLE: i64 = 380;
/// A crater rearms 4 s after it erupts (owner).
pub const CRATER_REARM_TICKS: u32 = 40;
/// Owner-approved (2026-12-18): a ship passes "over" a crater within this lateral distance.
pub const CRATER_RADIUS_MM: i64 = 5_000;
/// Ship B is "nearby": |Δs| ≤ 15 m and |Δlat| ≤ 4 m (owner).
pub const WORM_B_DS_MM: i64 = 15_000;
pub const WORM_B_DLAT_MM: i64 = 4_000;
/// Owner-approved (2026-12-18): nebula speed factor.
pub const NEBULA_PERMILLE: i64 = 700;
/// The black hole teleports every 3 s (v4 spec).
pub const BLACK_HOLE_TICKS: u32 = 30;
/// Owner-approved (2026-12-18): black hole radius and speed factor.
pub const BLACK_HOLE_RADIUS_MM: i64 = 40_000;
pub const BLACK_HOLE_PERMILLE: i64 = 500;
/// Owner-approved (2026-12-18): an asteroid hits a ship within this lateral distance.
pub const ASTEROID_HIT_MM: i64 = 3_000;
/// Owner-approved (2026-12-18): an asteroid crosses the track and back in this time.
pub const ASTEROID_PERIOD_TICKS: i64 = 40;
/// Owner-approved (2026-12-18): an exploded ship is stopped this long, then recovers.
pub const RESPAWN_TICKS: u32 = 15;
/// Owner-approved (2026-12-18): after a respawn the speed deficit starts here and shrinks
/// by [`RECOVERY_KEEP_PERMILLE`] each tick (exponential recovery).
pub const RECOVERY_START_PERMILLE: i64 = 800;
pub const RECOVERY_KEEP_PERMILLE: i64 = 850;
/// Owner-approved (2026-12-18): a ship picks a crate within this lateral distance.
pub const CRATE_PICK_MM: i64 = 3_000;
/// Owner-approved (2026-12-18): a picked crate comes back after 10 s.
pub const CRATE_RESPAWN_TICKS: u32 = 100;
/// Owner-approved (2026-12-18): missile flight speed and flight-time bounds.
pub const MISSILE_SPEED_MM_S: i64 = 150_000;
pub const MISSILE_MIN_TICKS: u32 = 5;
pub const MISSILE_MAX_TICKS: u32 = 20;
/// Phase jump takes the collector to this place (v5 spec).
pub const PHASE_JUMP_RANK: usize = 4;
/// Owner-approved (2026-12-18): the displaced ship is braked this much for this long.
pub const DISPLACED_PERMILLE: i64 = 600;
pub const DISPLACED_TICKS: u32 = 20;
/// Ship-to-ship contact box.
pub const CONTACT_DS_MM: i64 = 4_000;
pub const CONTACT_DLAT_MM: i64 = 2_500;
/// A collision shoves each ship sideways this much and costs the ship
/// behind 20 % of its speed (bounded impulse).
pub const SHOVE_MM: i64 = 600;
pub const BUMP_KEEP_PERMILLE: i64 = 800;
/// The same pair reports a collision at most once a second.
pub const COLLISION_COOLDOWN_TICKS: u32 = 10;
/// Single file in a choke: a follower keeps at least this gap.
pub const CHOKE_GAP_MM: i64 = 6_000;
/// Half a ship's width: a ship's centre stays this far inside the edge.
pub const SHIP_HALF_WIDTH_MM: i64 = 1_500;
/// Lateral steering speed.
pub const STEER_MM_PER_TICK: i64 = 400;
/// Acceleration and braking per tick.
pub const ACCEL_MM_S_PER_TICK: i64 = 3_000;
pub const BRAKE_MM_S_PER_TICK: i64 = 6_000;
/// Each pilot's form for the race, and a jitter redrawn every second.
pub const FORM_PERMILLE: (i64, i64) = (960, 1_040);
pub const JITTER_PERMILLE: (i64, i64) = (970, 1_030);
/// Start grid: 4 per row, rows 8 m apart.
pub const GRID_COLUMNS: usize = 4;
pub const GRID_ROW_MM: i64 = 8_000;
pub const GRID_LANE_MM: i64 = 8_000;

/// Owner-approved (2026-12-18): the target race length for each size.
pub fn target_race_ms(size: TrackSize) -> i64 {
    match size {
        TrackSize::Small => 60_000,
        TrackSize::Medium => 90_000,
        TrackSize::Large => 120_000,
        TrackSize::Xl => 150_000,
    }
}

/// Shortest and longest race on a closed circuit.
pub const LAP_RACE_MS: (i64, i64) = (30_000, 300_000);

/// The target duration of a race on `track`. Open routes use the size's
/// target; on a closed circuit three laps take that long, so each lap is
/// a third of it, between 30 s and 5 min (owner-approved 2026-12-22).
pub fn race_ms_for(size: TrackSize, track: &Track) -> i64 {
    let target = target_race_ms(size);
    if !track.closed {
        return target;
    }
    (target * i64::from(track.laps) / 3).clamp(LAP_RACE_MS.0, LAP_RACE_MS.1)
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RngError;

impl std::fmt::Display for RngError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("OS randomness unavailable")
    }
}

impl std::error::Error for RngError {}

/// Uniform random integers. Production uses [`OsRng`].
pub trait RaceRng {
    fn next_u32(&mut self) -> Result<u32, RngError>;

    /// Uniform in `0..n` (`n > 0`), without modulo bias.
    fn below(&mut self, n: u32) -> Result<u32, RngError> {
        assert!(n > 0, "below(0)");
        let zone = u32::MAX - (u32::MAX - n + 1) % n;
        loop {
            let x = self.next_u32()?;
            if x <= zone {
                return Ok(x % n);
            }
        }
    }

    /// Uniform in `lo..=hi`.
    fn range(&mut self, lo: i64, hi: i64) -> Result<i64, RngError> {
        let span = u32::try_from(hi - lo + 1).expect("small range");
        Ok(lo + i64::from(self.below(span)?))
    }
}

/// The OS CSPRNG.
#[derive(Debug, Default)]
pub struct OsRng;

impl RaceRng for OsRng {
    fn next_u32(&mut self) -> Result<u32, RngError> {
        getrandom::u32().map_err(|_| RngError)
    }
}

/// Someone who joined, as the host hands them over at countdown.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Entrant {
    pub pilot_id: String,
    pub display_name: String,
    /// `None`: a random ship.
    pub ship_id: Option<String>,
    /// Subscribers start with one shield (any tier).
    pub subscriber: bool,
}

/// Why a `!turbo` was not applied. Silent in chat.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TurboRefusal {
    NotRunning,
    UnknownPilot,
    Finished,
    NoUsesLeft,
    AlreadyActive,
}

#[derive(Debug, Clone)]
struct Ship {
    pilot_id: String,
    display_name: String,
    ship_id: String,
    s: i64,
    lat: i64,
    target_lat: i64,
    v: i64,
    form: i64,
    jitter: i64,
    shield: bool,
    turbo_left: u8,
    turbo_until: u32,
    latched_until: u32,
    latched_craters: u64,
    respawn_until: u32,
    recovery_deficit: i64,
    displaced_until: u32,
    finished: Option<(u8, i64)>,
}

#[derive(Debug, Clone)]
struct CrateSlot {
    active: bool,
    back_at: u32,
}

#[derive(Debug, Clone)]
struct Missile {
    target: usize,
    hit_tick: u32,
}

#[derive(Debug, Clone, Copy)]
struct Hole {
    s: i64,
    from_tick: u32,
    until_tick: u32,
}

/// One race from countdown to its end.
pub struct Race {
    track: Track,
    phase: Phase,
    cruise_mm_s: i64,
    max_ticks: u32,
    tick: u32,
    ships: Vec<Ship>,
    crater_armed_at: Vec<u32>,
    asteroid_phase: Vec<i64>,
    crates: Vec<CrateSlot>,
    missiles: Vec<Missile>,
    hole: Option<Hole>,
    last_contact: HashMap<(usize, usize), u32>,
    next_rank: u8,
}

/// The event list a step returns, in order.
pub type Events = Vec<RaceEvent>;

fn ev(tick: u32, kind: EventKind) -> RaceEvent {
    RaceEvent {
        tick,
        kind,
        cue: None,
    }
}

fn slot(i: usize) -> u8 {
    u8::try_from(i).expect("at most MAX_PILOTS")
}

impl Race {
    /// Forms the grid when the countdown starts: random order, staggered
    /// rows, shields for subscribers, random ships for those without one.
    /// `race_ms` is the target duration for the chosen size.
    pub fn new(
        track: Track,
        entrants: Vec<Entrant>,
        ships: &[&str],
        race_ms: i64,
        rng: &mut dyn RaceRng,
    ) -> Result<Race, RngError> {
        assert!(
            (1..=MAX_PILOTS).contains(&entrants.len()),
            "1..={MAX_PILOTS} pilots"
        );
        assert!(!ships.is_empty() && race_ms >= 10_000);
        let mut order = entrants;
        // Fisher–Yates with the CSPRNG.
        for i in (1..order.len()).rev() {
            let j = rng.below(u32::try_from(i + 1).expect("small"))? as usize;
            order.swap(i, j);
        }
        let rows = order.len().div_ceil(GRID_COLUMNS) as i64;
        let mut built = Vec::with_capacity(order.len());
        for (i, e) in order.into_iter().enumerate() {
            let row = (i / GRID_COLUMNS) as i64;
            let col = (i % GRID_COLUMNS) as i64;
            let lat = (col * 2 - (GRID_COLUMNS as i64 - 1)) * GRID_LANE_MM / 2;
            let ship_id = match e.ship_id {
                Some(s) => s,
                None => ships[rng.below(u32::try_from(ships.len()).expect("small"))? as usize]
                    .to_string(),
            };
            built.push(Ship {
                pilot_id: e.pilot_id,
                display_name: e.display_name,
                ship_id,
                s: (rows - 1 - row) * GRID_ROW_MM,
                lat,
                target_lat: lat,
                v: 0,
                form: rng.range(FORM_PERMILLE.0, FORM_PERMILLE.1)?,
                jitter: 1_000,
                shield: e.subscriber,
                turbo_left: TURBO_USES,
                turbo_until: 0,
                latched_until: 0,
                latched_craters: 0,
                respawn_until: 0,
                recovery_deficit: 0,
                displaced_until: 0,
                finished: None,
            });
        }
        let mut asteroid_phase = Vec::with_capacity(track.asteroids_mm.len());
        for _ in &track.asteroids_mm {
            asteroid_phase.push(rng.range(0, ASTEROID_PERIOD_TICKS - 1)?);
        }
        let cruise_mm_s = (track.length_mm * 1000 / race_ms).max(1_000);
        let max_ticks = u32::try_from(race_ms * 4 / i64::from(FRAME_MS)).unwrap_or(u32::MAX);
        Ok(Race {
            crater_armed_at: vec![0; track.craters.len()],
            crates: vec![
                CrateSlot {
                    active: true,
                    back_at: 0
                };
                track.crates.len()
            ],
            asteroid_phase,
            track,
            phase: Phase::Countdown,
            cruise_mm_s,
            max_ticks,
            tick: 0,
            ships: built,
            missiles: Vec::new(),
            hole: None,
            last_contact: HashMap::new(),
            next_rank: 1,
        })
    }

    pub fn phase(&self) -> Phase {
        self.phase
    }

    pub fn tick(&self) -> u32 {
        self.tick
    }

    pub fn sim_ms(&self) -> i64 {
        i64::from(self.tick) * i64::from(FRAME_MS)
    }

    pub fn track(&self) -> &Track {
        &self.track
    }

    /// The countdown is over: the race runs.
    pub fn go(&mut self, rng: &mut dyn RaceRng) -> Result<Events, RngError> {
        assert_eq!(self.phase, Phase::Countdown, "go() once, from countdown");
        self.phase = Phase::Running;
        let mut out = vec![ev(
            0,
            EventKind::Phase {
                from: Phase::Countdown,
                to: Phase::Running,
            },
        )];
        self.move_hole(rng, &mut out)?;
        Ok(out)
    }

    /// Cancels the race (owner, or a stream drop). Nobody places.
    pub fn cancel(&mut self) -> Option<RaceEvent> {
        if matches!(self.phase, Phase::Finished | Phase::Cancelled) {
            return None;
        }
        let from = self.phase;
        self.phase = Phase::Cancelled;
        Some(ev(
            self.tick,
            EventKind::Phase {
                from,
                to: Phase::Cancelled,
            },
        ))
    }

    /// `!turbo` from chat. The host has already checked that the sender is
    /// this race's pilot and not quarantined.
    pub fn turbo(&mut self, pilot_id: &str) -> Result<RaceEvent, TurboRefusal> {
        if self.phase != Phase::Running {
            return Err(TurboRefusal::NotRunning);
        }
        let i = self
            .ships
            .iter()
            .position(|s| s.pilot_id == pilot_id)
            .ok_or(TurboRefusal::UnknownPilot)?;
        let tick = self.tick;
        let s = &mut self.ships[i];
        if s.finished.is_some() {
            return Err(TurboRefusal::Finished);
        }
        if s.turbo_left == 0 {
            return Err(TurboRefusal::NoUsesLeft);
        }
        // Active while the next step is still boosted.
        if s.turbo_until > tick + 1 {
            return Err(TurboRefusal::AlreadyActive);
        }
        s.turbo_left -= 1;
        s.turbo_until = ends_after(tick, TURBO_TICKS);
        Ok(ev(
            tick,
            EventKind::Turbo {
                slot: slot(i),
                uses_left: s.turbo_left,
            },
        ))
    }

    /// Advances one tick. Returns the events of that tick; the frame is
    /// [`Race::frame`].
    pub fn step(&mut self, rng: &mut dyn RaceRng) -> Result<Events, RngError> {
        assert_eq!(self.phase, Phase::Running, "step() only while running");
        let mut out = Vec::new();
        self.tick += 1;
        let t = self.tick;

        if self.hole.is_some_and(|h| t >= h.until_tick) {
            self.move_hole(rng, &mut out)?;
        }
        for (k, c) in self.crates.iter_mut().enumerate() {
            if !c.active && t >= c.back_at {
                c.active = true;
                let spot = &self.track.crates[k];
                out.push(ev(
                    t,
                    EventKind::Crate {
                        id: spot.id.clone(),
                        kind_type: spot.kind,
                        active: true,
                        by_slot: None,
                    },
                ));
            }
        }
        if t.is_multiple_of(TPS as u32) {
            for s in &mut self.ships {
                s.jitter = rng.range(JITTER_PERMILLE.0, JITTER_PERMILLE.1)?;
                let w = (self.track.base_half_width_mm - SHIP_HALF_WIDTH_MM).max(0);
                if rng.below(2)? == 0 {
                    s.target_lat = rng.range(-w, w)?;
                }
            }
        }

        let prev: Vec<i64> = self.ships.iter().map(|s| s.s).collect();
        self.advance();
        self.single_file(&prev);
        self.collisions(&prev, rng, &mut out)?;
        self.hazards(&prev, &mut out);
        self.pick_crates(&prev, &mut out);
        self.land_missiles(&mut out);
        self.finishes(&prev, rng, &mut out)?;

        if self.ships.iter().all(|s| s.finished.is_some()) || t >= self.max_ticks {
            self.force_finish(&mut out);
            self.phase = Phase::Finished;
            out.push(ev(
                t,
                EventKind::Phase {
                    from: Phase::Running,
                    to: Phase::Finished,
                },
            ));
        }
        Ok(out)
    }

    fn move_hole(&mut self, rng: &mut dyn RaceRng, out: &mut Events) -> Result<(), RngError> {
        let len = self.track.length_mm;
        let s = rng.range(len / 10, len * 9 / 10)?;
        let h = Hole {
            s,
            from_tick: self.tick,
            until_tick: self.tick + BLACK_HOLE_TICKS,
        };
        self.hole = Some(h);
        out.push(ev(
            self.tick,
            EventKind::BlackHole {
                s_mm: s,
                from_tick: h.from_tick,
                until_tick: h.until_tick,
            },
        ));
        Ok(())
    }

    fn speed_factors(&self, s: &Ship) -> i64 {
        let t = self.tick;
        let mut f = s.form * s.jitter / 1_000;
        if s.turbo_until > t {
            f = f * TURBO_PERMILLE / 1_000;
        }
        if s.latched_until > t {
            f = f * WORM_PERMILLE / 1_000;
        }
        if self.track.in_nebula(s.s) {
            f = f * NEBULA_PERMILLE / 1_000;
        }
        if self.in_hole(s.s) {
            f = f * BLACK_HOLE_PERMILLE / 1_000;
        }
        if s.displaced_until > t {
            f = f * DISPLACED_PERMILLE / 1_000;
        }
        f * (1_000 - s.recovery_deficit) / 1_000
    }

    fn in_hole(&self, s: i64) -> bool {
        self.hole
            .is_some_and(|h| (s - h.s).abs() <= BLACK_HOLE_RADIUS_MM)
    }

    fn advance(&mut self) {
        let t = self.tick;
        for i in 0..self.ships.len() {
            let f = self.speed_factors(&self.ships[i]);
            let cruise = self.cruise_mm_s;
            let track_w = self.track.half_width_at(self.ships[i].s);
            let s = &mut self.ships[i];
            if s.finished.is_some() {
                continue;
            }
            if s.respawn_until > t {
                s.v = 0;
                continue;
            }
            s.recovery_deficit = s.recovery_deficit * RECOVERY_KEEP_PERMILLE / 1_000;
            let target = cruise * f / 1_000;
            s.v += (target - s.v).clamp(-BRAKE_MM_S_PER_TICK, ACCEL_MM_S_PER_TICK);
            s.v = s.v.max(0);
            s.s += s.v / TPS;
            let w = (track_w - SHIP_HALF_WIDTH_MM).max(0);
            let goal = s.target_lat.clamp(-w, w);
            s.lat += (goal - s.lat).clamp(-STEER_MM_PER_TICK, STEER_MM_PER_TICK);
            // Walls: the edge pushes a ship in (chokes funnel it).
            let w_here = (self.track.half_width_at(s.s) - SHIP_HALF_WIDTH_MM).max(0);
            s.lat = s.lat.clamp(-w_here, w_here);
        }
    }

    /// No overtaking inside a choke: a ship that was behind stays behind.
    fn single_file(&mut self, prev: &[i64]) {
        for c in 0..self.track.chokes.len() {
            let mut inside: Vec<usize> = (0..self.ships.len())
                .filter(|&i| {
                    self.ships[i].finished.is_none()
                        && self.track.choke_at(self.ships[i].s) == Some(c)
                })
                .collect();
            // Order by where they were before this tick.
            inside.sort_by_key(|&i| (std::cmp::Reverse(prev[i]), i));
            for k in 1..inside.len() {
                let (lead, follow) = (inside[k - 1], inside[k]);
                let cap = self.ships[lead].s - CHOKE_GAP_MM;
                if self.ships[follow].s > cap {
                    self.ships[follow].s = cap.max(prev[follow]);
                    self.ships[follow].v = self.ships[follow].v.min(self.ships[lead].v);
                }
            }
        }
    }

    fn racing(&self, i: usize) -> bool {
        let s = &self.ships[i];
        s.finished.is_none() && s.respawn_until <= self.tick
    }

    fn collisions(
        &mut self,
        prev: &[i64],
        rng: &mut dyn RaceRng,
        out: &mut Events,
    ) -> Result<(), RngError> {
        let t = self.tick;
        for a in 0..self.ships.len() {
            for b in a + 1..self.ships.len() {
                if !self.racing(a) || !self.racing(b) {
                    continue;
                }
                let ds = self.ships[a].s - self.ships[b].s;
                let dl = self.ships[a].lat - self.ships[b].lat;
                if ds.abs() >= CONTACT_DS_MM || dl.abs() >= CONTACT_DLAT_MM {
                    continue;
                }
                let dir = if dl != 0 {
                    dl.signum()
                } else if rng.below(2)? == 0 {
                    1
                } else {
                    -1
                };
                let w = (self.track.half_width_at(self.ships[a].s) - SHIP_HALF_WIDTH_MM).max(0);
                self.ships[a].lat = (self.ships[a].lat + dir * SHOVE_MM).clamp(-w, w);
                let w = (self.track.half_width_at(self.ships[b].s) - SHIP_HALF_WIDTH_MM).max(0);
                self.ships[b].lat = (self.ships[b].lat - dir * SHOVE_MM).clamp(-w, w);
                let rear = if prev[a] < prev[b] || (prev[a] == prev[b] && ds < 0) {
                    a
                } else {
                    b
                };
                let dv = (self.ships[a].v - self.ships[b].v).abs();
                self.ships[rear].v = self.ships[rear].v * BUMP_KEEP_PERMILLE / 1_000;
                let quiet = self
                    .last_contact
                    .get(&(a, b))
                    .is_some_and(|&at| t < at + COLLISION_COOLDOWN_TICKS);
                if !quiet {
                    self.last_contact.insert((a, b), t);
                    let intensity = match dv {
                        0..3_000 => 1,
                        3_000..8_000 => 2,
                        _ => 3,
                    };
                    out.push(ev(
                        t,
                        EventKind::Collision {
                            a: slot(a),
                            b: slot(b),
                            intensity,
                        },
                    ));
                }
            }
        }
        Ok(())
    }

    /// A shield absorbs one asteroid, missile or worm (owner).
    fn absorb(&mut self, i: usize, hazard: Hazard, out: &mut Events) -> bool {
        if !self.ships[i].shield {
            return false;
        }
        self.ships[i].shield = false;
        out.push(ev(
            self.tick,
            EventKind::Shield {
                slot: slot(i),
                blocked: hazard,
            },
        ));
        true
    }

    fn explode(&mut self, i: usize, cause: Hazard, out: &mut Events) {
        let t = self.tick;
        let s = &mut self.ships[i];
        s.respawn_until = ends_after(t, RESPAWN_TICKS);
        s.recovery_deficit = RECOVERY_START_PERMILLE;
        s.v = 0;
        s.turbo_until = 0;
        s.latched_until = 0;
        out.push(ev(
            t,
            EventKind::Explosion {
                slot: slot(i),
                cause,
                respawn_tick: s.respawn_until,
            },
        ));
    }

    /// Where an asteroid is across the track now: a triangle wave from
    /// edge to edge, with a random phase per race.
    fn asteroid_lat(&self, k: usize) -> i64 {
        let w = self.track.base_half_width_mm;
        let p = ASTEROID_PERIOD_TICKS;
        let x = (i64::from(self.tick) + self.asteroid_phase[k]) % p;
        let half = p / 2;
        let up = if x < half { x } else { p - x };
        -w + 2 * w * up / half
    }

    #[allow(clippy::needless_range_loop)] // `i` also indexes `self.ships`.
    fn hazards(&mut self, prev: &[i64], out: &mut Events) {
        let t = self.tick;
        for i in 0..self.ships.len() {
            if !self.racing(i) {
                continue;
            }
            let (from, to) = (prev[i], self.ships[i].s);
            for k in 0..self.track.asteroids_mm.len() {
                let a = self.track.asteroids_mm[k];
                if self.track.crossing(from, to, a).is_some()
                    && (self.ships[i].lat - self.asteroid_lat(k)).abs() <= ASTEROID_HIT_MM
                    && !self.absorb(i, Hazard::Asteroid, out)
                {
                    self.explode(i, Hazard::Asteroid, out);
                    break;
                }
            }
            if !self.racing(i) {
                continue;
            }
            for k in 0..self.track.craters.len() {
                let c = &self.track.craters[k];
                let (cs, clat, cidx) = (c.s_mm, c.lat_mm, c.index);
                // A ship latches once per crater per lap: one bit for each
                // (crater, lap) pair (`Track::with_laps` keeps them ≤ 64).
                let Some((lap, _)) = self.track.crossing(from, to, cs) else {
                    continue;
                };
                let bit = 1u64 << (k + usize::from(lap) * self.track.craters.len());
                if (self.ships[i].lat - clat).abs() > CRATER_RADIUS_MM
                    || self.crater_armed_at[k] > t
                    || self.ships[i].latched_craters & bit != 0
                {
                    continue;
                }
                self.crater_armed_at[k] = t + CRATER_REARM_TICKS;
                self.ships[i].latched_craters |= bit;
                if self.absorb(i, Hazard::Worm, out) {
                    continue;
                }
                let until = ends_after(t, WORM_TICKS);
                self.ships[i].latched_until = until;
                let mut slots = vec![slot(i)];
                // Ship B: the nearest other ship within the box.
                let b = (0..self.ships.len())
                    .filter(|&j| {
                        j != i
                            && self.racing(j)
                            && self.ships[j].latched_craters & bit == 0
                            && (self.ships[j].s - self.ships[i].s).abs() <= WORM_B_DS_MM
                            && (self.ships[j].lat - self.ships[i].lat).abs() <= WORM_B_DLAT_MM
                    })
                    .min_by_key(|&j| ((self.ships[j].s - self.ships[i].s).abs(), j));
                if let Some(j) = b {
                    self.ships[j].latched_craters |= bit;
                    if !self.absorb(j, Hazard::Worm, out) {
                        self.ships[j].latched_until = until;
                        slots.push(slot(j));
                    }
                }
                out.push(ev(
                    t,
                    EventKind::Worm {
                        crater: cidx,
                        slots,
                        until_tick: until,
                    },
                ));
            }
        }
    }

    /// Current order: finished by rank, then by distance, then slot.
    fn order(&self) -> Vec<usize> {
        let mut o: Vec<usize> = (0..self.ships.len()).collect();
        o.sort_by_key(|&i| {
            let s = &self.ships[i];
            match s.finished {
                Some((rank, _)) => (0, i64::from(rank), i),
                None => (1, -s.s, i),
            }
        });
        o
    }

    fn pick_crates(&mut self, prev: &[i64], out: &mut Events) {
        let t = self.tick;
        for k in 0..self.crates.len() {
            if !self.crates[k].active {
                continue;
            }
            let spot = self.track.crates[k].clone();
            // The same crate sits on every lap: the first ship to reach it
            // (on any lap) takes it.
            let picker = (0..self.ships.len())
                .filter(|&i| {
                    self.racing(i) && (self.ships[i].lat - spot.lat_mm).abs() <= CRATE_PICK_MM
                })
                .filter_map(|i| {
                    let (_, at) = self.track.crossing(prev[i], self.ships[i].s, spot.s_mm)?;
                    Some((prev[i] - at, i))
                })
                .min();
            let Some((_, i)) = picker else { continue };
            self.crates[k] = CrateSlot {
                active: false,
                back_at: t + CRATE_RESPAWN_TICKS,
            };
            out.push(ev(
                t,
                EventKind::Crate {
                    id: spot.id.clone(),
                    kind_type: spot.kind,
                    active: false,
                    by_slot: Some(slot(i)),
                },
            ));
            match spot.kind {
                CrateKind::Shield => self.ships[i].shield = true,
                CrateKind::Missile => self.fire(i, out),
                CrateKind::Phase => self.phase_jump(i, out),
            }
        }
    }

    /// The missile homes on the nearest rival ahead, or behind if none.
    fn fire(&mut self, from: usize, out: &mut Events) {
        let me = self.ships[from].s;
        let candidates = (0..self.ships.len()).filter(|&j| j != from && self.racing(j));
        let ahead = candidates
            .clone()
            .filter(|&j| self.ships[j].s >= me)
            .min_by_key(|&j| (self.ships[j].s - me, j));
        let target = ahead.or_else(|| candidates.min_by_key(|&j| (me - self.ships[j].s, j)));
        let Some(target) = target else { return };
        let dist = (self.ships[target].s - me).abs();
        let flight = u32::try_from(dist * TPS / MISSILE_SPEED_MM_S)
            .unwrap_or(MISSILE_MAX_TICKS)
            .clamp(MISSILE_MIN_TICKS, MISSILE_MAX_TICKS);
        let hit_tick = self.tick + flight;
        self.missiles.push(Missile { target, hit_tick });
        out.push(ev(
            self.tick,
            EventKind::Missile {
                from_slot: slot(from),
                target_slot: slot(target),
                hit_tick,
            },
        ));
    }

    /// A missile's outcome is decided when it lands: a shield absorbs it,
    /// otherwise the target explodes. A target that finished or is already
    /// respawning is missed.
    fn land_missiles(&mut self, out: &mut Events) {
        let t = self.tick;
        let (due, flying): (Vec<_>, Vec<_>) = std::mem::take(&mut self.missiles)
            .into_iter()
            .partition(|m| m.hit_tick <= t);
        self.missiles = flying;
        for m in due {
            if !self.racing(m.target) {
                continue;
            }
            if !self.absorb(m.target, Hazard::Missile, out) {
                self.explode(m.target, Hazard::Missile, out);
            }
        }
    }

    /// Phase jump: the collector moves just ahead of the ship in 4th place,
    /// which is braked. From 1st–4th, or if 4th has already finished, the
    /// crate does nothing.
    fn phase_jump(&mut self, i: usize, out: &mut Events) {
        let order = self.order();
        let from_rank = order.iter().position(|&j| j == i).expect("in order") + 1;
        if from_rank <= PHASE_JUMP_RANK {
            return;
        }
        let fourth = order[PHASE_JUMP_RANK - 1];
        if self.ships[fourth].finished.is_some() {
            return;
        }
        let len = self.track.length_mm;
        let s4 = self.ships[fourth].s;
        // Just ahead of 4th, but behind 3rd when the pack is tight.
        let s3 = self.ships[order[PHASE_JUMP_RANK - 2]].s;
        self.ships[i].s = (s4 + 1_000).min(s3 - 1).max(s4).min(len - 1);
        self.ships[i].v = self.ships[i].v.max(self.ships[fourth].v);
        self.ships[fourth].displaced_until = ends_after(self.tick, DISPLACED_TICKS);
        // The place it really took (a tie with 4th is broken by slot).
        let to_rank = self.order().iter().position(|&j| j == i).expect("in order") + 1;
        out.push(ev(
            self.tick,
            EventKind::PhaseJump {
                slot: slot(i),
                from_rank: slot(from_rank),
                to_rank: slot(to_rank),
                displaced_slot: Some(slot(fourth)),
            },
        ));
    }

    /// Ships that crossed the line this tick place in order of the exact
    /// crossing time; a true tie is broken by the CSPRNG.
    fn finishes(
        &mut self,
        prev: &[i64],
        rng: &mut dyn RaceRng,
        out: &mut Events,
    ) -> Result<(), RngError> {
        let len = self.track.length_mm;
        let step_ms = i64::from(FRAME_MS);
        let start_ms = self.sim_ms() - step_ms;
        let mut crossed = Vec::new();
        for (i, s) in self.ships.iter().enumerate() {
            if s.finished.is_some() || s.s < len {
                continue;
            }
            let moved = (s.s - prev[i]).max(1);
            let at_ms = start_ms + step_ms * (len - prev[i]).clamp(0, moved) / moved;
            crossed.push((at_ms, rng.next_u32()?, i));
        }
        crossed.sort();
        for (at_ms, _, i) in crossed {
            self.place(i, at_ms, out);
        }
        Ok(())
    }

    fn place(&mut self, i: usize, at_ms: i64, out: &mut Events) {
        let rank = self.next_rank;
        self.next_rank += 1;
        let len = self.track.length_mm;
        let s = &mut self.ships[i];
        s.finished = Some((rank, at_ms));
        s.s = s.s.min(len);
        s.v = 0;
        out.push(ev(
            self.tick,
            EventKind::Finish {
                slot: slot(i),
                rank,
                sim_ms: at_ms,
            },
        ));
    }

    /// At the time cap, the rest place in order of distance.
    fn force_finish(&mut self, out: &mut Events) {
        let now = self.sim_ms();
        for i in self.order() {
            if self.ships[i].finished.is_none() {
                self.place(i, now, out);
            }
        }
    }

    /// The `race.frame` for the current tick.
    pub fn frame(&self) -> Frame {
        let t = self.tick;
        let p = self
            .ships
            .iter()
            .enumerate()
            .map(|(i, s)| {
                let mut f = 0;
                if s.turbo_until > t {
                    f |= flags::TURBO;
                }
                if s.shield {
                    f |= flags::SHIELD;
                }
                if s.latched_until > t {
                    f |= flags::LATCHED;
                }
                if s.respawn_until > t {
                    f |= flags::RESPAWNING;
                }
                if s.finished.is_none() && self.track.in_nebula(s.s) {
                    f |= flags::IN_NEBULA;
                }
                if s.finished.is_some() {
                    f |= flags::FINISHED;
                }
                if s.finished.is_none() && self.in_hole(s.s) {
                    f |= flags::IN_BLACK_HOLE;
                }
                [i as i64, s.s, s.lat, s.v, i64::from(f)]
            })
            .collect();
        Frame {
            tick: t,
            sim_ms: self.sim_ms(),
            p,
            black_hole_s_mm: match self.phase {
                Phase::Running => self.hole.map(|h| h.s),
                _ => None,
            },
        }
    }

    pub fn grid(&self) -> Vec<GridEntry> {
        self.ships
            .iter()
            .enumerate()
            .map(|(i, s)| GridEntry {
                pilot_id: s.pilot_id.clone(),
                display_name: s.display_name.clone(),
                ship_id: s.ship_id.clone(),
                slot: slot(i),
                shielded: s.shield,
            })
            .collect()
    }

    pub fn chokes(&self) -> Vec<ChokeState> {
        (0..self.track.chokes.len())
            .map(|c| ChokeState {
                index: slot(c),
                occupied_by_slot: (0..self.ships.len())
                    .filter(|&i| {
                        self.ships[i].finished.is_none()
                            && self.track.choke_at(self.ships[i].s) == Some(c)
                    })
                    .max_by_key(|&i| (self.ships[i].s, std::cmp::Reverse(i)))
                    .map(slot),
            })
            .collect()
    }

    pub fn crates(&self) -> Vec<CrateState> {
        self.track
            .crates
            .iter()
            .zip(&self.crates)
            .map(|(spot, c)| CrateState {
                id: spot.id.clone(),
                kind: spot.kind,
                s_mm: spot.s_mm,
                lat_mm: spot.lat_mm,
                active: c.active,
            })
            .collect()
    }

    /// The current order for the streamer's console: finished ships by
    /// rank, then by distance covered. Information only: the podium comes
    /// from [`Race::results`].
    pub fn standings(&self) -> Vec<Standing> {
        let t = self.tick;
        let len = self.track.length_mm.max(1);
        self.order()
            .into_iter()
            .map(|i| {
                let s = &self.ships[i];
                Standing {
                    slot: slot(i),
                    pilot_id: s.pilot_id.clone(),
                    progress_permille: if s.finished.is_some() {
                        1_000
                    } else {
                        u16::try_from((s.s.clamp(0, len) * 1_000 / len).min(999)).unwrap_or(999)
                    },
                    turbos_left: s.turbo_left,
                    turbo: s.turbo_until > t,
                    shield: s.shield,
                    respawning: s.respawn_until > t,
                    finished_rank: s.finished.map(|(rank, _)| rank),
                }
            })
            .collect()
    }

    /// Final places once finished: `(rank, slot, pilot_id, sim_ms)`.
    pub fn results(&self) -> Vec<(u8, u8, &str, i64)> {
        if self.phase != Phase::Finished {
            return Vec::new();
        }
        let mut r: Vec<_> = self
            .ships
            .iter()
            .enumerate()
            .filter_map(|(i, s)| {
                s.finished
                    .map(|(rank, ms)| (rank, slot(i), s.pilot_id.as_str(), ms))
            })
            .collect();
        r.sort();
        r
    }
}

/// One ship in [`Race::standings`].
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Standing {
    pub slot: u8,
    pub pilot_id: String,
    /// 0–1000 of the track; 1000 only once finished.
    pub progress_permille: u16,
    pub turbos_left: u8,
    pub turbo: bool,
    pub shield: bool,
    pub respawning: bool,
    pub finished_rank: Option<u8>,
}

/// The podium prize split for `places` finishers (at most 3 are paid):
/// 55/30/15, rounded down, with every leftover unit going to 1st so the
/// total is always paid out. A missing place's share goes to 1st.
pub fn split_prize(total: i64, places: usize) -> Vec<i64> {
    assert!(total >= 0);
    let paid = places.min(3);
    if paid == 0 {
        return Vec::new();
    }
    let mut shares: Vec<i64> = [55, 30, 15][..paid]
        .iter()
        .map(|p| total * p / 100)
        .collect();
    let rest = total - shares.iter().sum::<i64>();
    shares[0] += rest;
    shares
}

#[cfg(test)]
mod tests {
    use super::super::track::tests::sample_json;
    use super::*;

    /// A test-only PRNG (xorshift). Production never uses it.
    pub(crate) struct TestRng(pub u64);

    impl RaceRng for TestRng {
        fn next_u32(&mut self) -> Result<u32, RngError> {
            let mut x = self.0;
            x ^= x << 13;
            x ^= x >> 7;
            x ^= x << 17;
            self.0 = x;
            Ok((x >> 32) as u32)
        }
    }

    /// Replays fixed values, then fails.
    struct Script(Vec<u32>);

    impl RaceRng for Script {
        fn next_u32(&mut self) -> Result<u32, RngError> {
            if self.0.is_empty() {
                Err(RngError)
            } else {
                Ok(self.0.remove(0))
            }
        }
    }

    fn track() -> Track {
        Track::from_json(&sample_json()).unwrap()
    }

    fn entrants(n: usize) -> Vec<Entrant> {
        (0..n)
            .map(|i| Entrant {
                pilot_id: format!("p{i}"),
                display_name: format!("Pilot{i}"),
                ship_id: (i % 2 == 0).then(|| "cometa".to_string()),
                subscriber: i % 3 == 0,
            })
            .collect()
    }

    fn race(n: usize, seed: u64) -> (Race, TestRng) {
        let mut rng = TestRng(seed);
        let r = Race::new(track(), entrants(n), &["cometa", "nova"], 60_000, &mut rng).unwrap();
        (r, rng)
    }

    fn run(r: &mut Race, rng: &mut TestRng) -> Events {
        let mut all = r.go(rng).unwrap();
        while r.phase() == Phase::Running {
            all.extend(r.step(rng).unwrap());
        }
        all
    }

    #[test]
    fn below_is_unbiased_and_in_range() {
        let mut s = Script(vec![u32::MAX, 7]);
        // u32::MAX is above the zone for n = 10 and is redrawn.
        assert_eq!(s.below(10), Ok(7));
        let mut rng = TestRng(1);
        let mut seen = [0u32; 6];
        for _ in 0..6_000 {
            seen[rng.below(6).unwrap() as usize] += 1;
        }
        assert!(seen.iter().all(|&c| (850..1_150).contains(&c)), "{seen:?}");
        assert_eq!(Script(vec![]).below(3), Err(RngError));
    }

    #[test]
    fn the_os_rng_works() {
        let mut r = OsRng;
        let a: Vec<u32> = (0..8).map(|_| r.next_u32().unwrap()).collect();
        assert!(a.windows(2).any(|w| w[0] != w[1]));
    }

    #[test]
    fn the_grid_is_shuffled_staggered_and_shielded() {
        let (r, _) = race(6, 3);
        let g = r.grid();
        assert_eq!(g.len(), 6);
        let ids: Vec<_> = g.iter().map(|e| e.pilot_id.as_str()).collect();
        assert_ne!(ids, ["p0", "p1", "p2", "p3", "p4", "p5"], "shuffled");
        for e in &g {
            let n: usize = e.pilot_id[1..].parse().unwrap();
            assert_eq!(
                e.shielded,
                n.is_multiple_of(3),
                "subscribers start shielded"
            );
            if n.is_multiple_of(2) {
                assert_eq!(e.ship_id, "cometa");
            } else {
                assert!(["cometa", "nova"].contains(&e.ship_id.as_str()));
            }
        }
        let f = r.frame();
        // Front row (4 ships) at 8 m, second row at 0, lanes −12/−4/4/12 m.
        let rows: Vec<_> = f.p.iter().map(|p| (p[1], p[2])).collect();
        assert_eq!(
            rows,
            [
                (8_000, -12_000),
                (8_000, -4_000),
                (8_000, 4_000),
                (8_000, 12_000),
                (0, -12_000),
                (0, -4_000)
            ]
        );
        assert_eq!(r.phase(), Phase::Countdown);
        assert_eq!(f.black_hole_s_mm, None);
    }

    #[test]
    fn a_full_race_places_everyone_once_in_order() {
        for seed in 1..=20 {
            let (mut r, mut rng) = race(12, seed);
            let events = run(&mut r, &mut rng);
            let finishes: Vec<_> = events
                .iter()
                .filter_map(|e| match &e.kind {
                    EventKind::Finish { slot, rank, sim_ms } => Some((*rank, *slot, *sim_ms)),
                    _ => None,
                })
                .collect();
            assert_eq!(finishes.len(), 12, "seed {seed}");
            let mut ranks: Vec<_> = finishes.iter().map(|f| f.0).collect();
            ranks.sort();
            assert_eq!(ranks, (1..=12).collect::<Vec<u8>>());
            assert!(
                finishes.windows(2).all(|w| w[0].2 <= w[1].2),
                "times follow ranks"
            );
            let mut slots: Vec<_> = finishes.iter().map(|f| f.1).collect();
            slots.sort();
            slots.dedup();
            assert_eq!(slots.len(), 12);
            assert_eq!(r.results().len(), 12);
            assert!(matches!(
                events.last().unwrap().kind,
                EventKind::Phase {
                    from: Phase::Running,
                    to: Phase::Finished
                }
            ));
            // Roughly the target duration (60 s), well before the cap.
            let winner = finishes.iter().find(|f| f.0 == 1).unwrap().2;
            assert!((40_000..120_000).contains(&winner), "{winner}");
        }
    }

    #[test]
    fn frames_stay_on_the_track() {
        let (mut r, mut rng) = race(16, 9);
        r.go(&mut rng).unwrap();
        while r.phase() == Phase::Running {
            r.step(&mut rng).unwrap();
            let f = r.frame();
            for p in &f.p {
                let w = r.track().half_width_at(p[1]) - SHIP_HALF_WIDTH_MM;
                assert!(p[2].abs() <= w.max(0), "lat {} at s {}", p[2], p[1]);
                assert!((0..=r.track().length_mm).contains(&p[1]));
                assert!(p[3] >= 0);
            }
        }
    }

    #[test]
    fn races_differ() {
        let finish_order = |seed| {
            let (mut r, mut rng) = race(8, seed);
            run(&mut r, &mut rng);
            r.results()
                .iter()
                .map(|x| x.2.to_string())
                .collect::<Vec<_>>()
        };
        let orders: std::collections::HashSet<_> = (1..=10).map(finish_order).collect();
        assert!(orders.len() > 5, "{orders:?}");
    }

    #[test]
    fn turbo_three_uses_running_only() {
        let (mut r, mut rng) = race(2, 5);
        assert_eq!(r.turbo("p0"), Err(TurboRefusal::NotRunning));
        r.go(&mut rng).unwrap();
        assert_eq!(r.turbo("nobody"), Err(TurboRefusal::UnknownPilot));
        let first = r.turbo("p0").unwrap();
        assert!(matches!(first.kind, EventKind::Turbo { uses_left: 2, .. }));
        assert_eq!(r.turbo("p0"), Err(TurboRefusal::AlreadyActive));
        let i = r.grid().iter().position(|g| g.pilot_id == "p0").unwrap();
        // Exactly 15 physics steps (1.5 s) carry the turbo, not 14.
        for n in 0..TURBO_TICKS {
            r.step(&mut rng).unwrap();
            assert_ne!(r.frame().p[i][4] & i64::from(flags::TURBO), 0, "step {n}");
        }
        r.step(&mut rng).unwrap();
        assert_eq!(r.frame().p[i][4] & i64::from(flags::TURBO), 0, "1.5 s");
        for left in [1, 0] {
            let e = r.turbo("p0").unwrap();
            assert!(matches!(e.kind, EventKind::Turbo { uses_left, .. } if uses_left == left));
            for _ in 0..TURBO_TICKS {
                r.step(&mut rng).unwrap();
            }
        }
        assert_eq!(r.turbo("p0"), Err(TurboRefusal::NoUsesLeft));
    }

    #[test]
    fn turbo_makes_a_ship_faster() {
        let (mut r, mut rng) = race(1, 2);
        r.go(&mut rng).unwrap();
        for _ in 0..50 {
            r.step(&mut rng).unwrap();
        }
        let before = r.frame().p[0][3];
        r.turbo("p0").unwrap();
        for _ in 0..10 {
            r.step(&mut rng).unwrap();
        }
        assert!(r.frame().p[0][3] > before * 13 / 10);
    }

    /// Puts ship `i` just before `s`, at `lat`, moving at cruise.
    fn place_at(r: &mut Race, i: usize, s: i64, lat: i64) {
        let v = r.cruise_mm_s;
        let sh = &mut r.ships[i];
        sh.s = s - v / TPS / 2;
        sh.lat = lat;
        sh.target_lat = lat;
        sh.v = v;
        sh.form = 1_000;
        sh.jitter = 1_000;
    }

    fn quiet_race(n: usize) -> (Race, TestRng) {
        let (mut r, mut rng) = race(n, 11);
        r.track.asteroids_mm.clear();
        r.track.crates.clear();
        r.crates.clear();
        r.go(&mut rng).unwrap();
        r.hole = None;
        // Spread everyone far apart unless a test places them.
        for i in 0..n {
            place_at(&mut r, i, 200_000 + i as i64 * 30_000, 0);
        }
        (r, rng)
    }

    fn crater(r: &Race, k: usize) -> (i64, i64) {
        (r.track.craters[k].s_mm, r.track.craters[k].lat_mm)
    }

    #[test]
    fn a_worm_latches_two_nearby_ships_and_rearms() {
        let (mut r, mut rng) = quiet_race(3);
        let (cs, clat) = crater(&r, 1);
        for ship in &mut r.ships[..3] {
            ship.shield = false;
        }
        place_at(&mut r, 0, cs, clat);
        place_at(&mut r, 1, cs - 10_000, clat + 3_000);
        place_at(&mut r, 2, cs - 40_000, clat);
        // No random steering during the test window.
        r.tick = 5;
        let ev = r.step(&mut rng).unwrap();
        let worm = ev
            .iter()
            .find_map(|e| match &e.kind {
                EventKind::Worm {
                    crater,
                    slots,
                    until_tick,
                } => Some((*crater, slots.clone(), *until_tick)),
                _ => None,
            })
            .expect("worm");
        assert_eq!(worm, (1, vec![0, 1], ends_after(6, WORM_TICKS)));
        let f = r.frame();
        assert_ne!(f.p[0][4] & i64::from(flags::LATCHED), 0);
        assert_ne!(f.p[1][4] & i64::from(flags::LATCHED), 0);
        assert_eq!(f.p[2][4] & i64::from(flags::LATCHED), 0);
        // Ships 1 and 2 are held back until the crater rearms (4 s), then
        // cross it. Ship 2 latches; ship 1 already latched on this crater.
        let mut ship2_latched = false;
        for _ in 0..120 {
            for e in r.step(&mut rng).unwrap() {
                if let EventKind::Worm { slots, .. } = e.kind {
                    assert_eq!(slots, [2], "ship 1 latches once per crater");
                    ship2_latched = true;
                }
            }
            if r.ships[1].s > cs && r.ships[2].s > cs {
                break;
            }
            for i in [1, 2] {
                r.ships[i].lat = clat;
                r.ships[i].target_lat = clat;
                if r.tick < 6 + CRATER_REARM_TICKS {
                    r.ships[i].s = r.ships[i].s.min(cs - 5_000 - 20_000 * (i as i64 - 1));
                }
            }
        }
        assert!(r.ships[1].s > cs, "ship 1 crossed after the rearm");
        assert!(ship2_latched);
    }

    /// A real closed circuit (ArcCorp GP 1) over three laps.
    fn lap_race(n: usize, seed: u64) -> (Race, TestRng) {
        let mut rng = TestRng(seed);
        let track = super::super::track::load("arccorp", 0, 3).unwrap();
        let r = Race::new(track, entrants(n), &["cometa", "nova"], 90_000, &mut rng).unwrap();
        (r, rng)
    }

    #[test]
    fn a_lap_race_places_everyone_after_all_laps() {
        for seed in 1..=8 {
            let (mut r, mut rng) = lap_race(10, seed);
            let len = r.track().length_mm;
            assert_eq!(len, r.track().lap_mm * 3);
            let events = run(&mut r, &mut rng);
            let finishes = events
                .iter()
                .filter(|e| matches!(e.kind, EventKind::Finish { .. }))
                .count();
            assert_eq!(finishes, 10, "seed {seed}");
            // The winner really covered all three laps.
            let winner = r.results()[0].1;
            assert_eq!(r.frame().p[usize::from(winner)][1], len);
            // Features repeat: crates are picked on more than one lap.
            let picks = events
                .iter()
                .filter(|e| {
                    matches!(
                        e.kind,
                        EventKind::Crate {
                            by_slot: Some(_),
                            ..
                        }
                    )
                })
                .count();
            assert!(picks > r.track().crates.len(), "seed {seed}: {picks} picks");
        }
    }

    #[test]
    fn a_worm_latches_once_per_crater_on_each_lap() {
        let (mut r, mut rng) = lap_race(1, 3);
        r.track.asteroids_mm.clear();
        r.track.crates.clear();
        r.crates.clear();
        r.go(&mut rng).unwrap();
        r.hole = None;
        r.ships[0].shield = false;
        let (cs, clat) = crater(&r, 0);
        let lap = r.track.lap_mm;
        let mut worms = 0;
        r.tick = 5;
        for l in 0..3 {
            for again in [false, true] {
                // Crossing the same crater twice on one lap latches once.
                place_at(&mut r, 0, cs + lap * l, clat);
                r.ships[0].latched_until = 0;
                r.crater_armed_at[0] = 0;
                if again {
                    r.ships[0].s -= 20_000;
                    while r.ships[0].s <= cs + lap * l + 1_000 {
                        r.ships[0].lat = clat;
                        r.ships[0].target_lat = clat;
                        r.crater_armed_at[0] = 0;
                        worms += count_worms(&r.step(&mut rng).unwrap());
                    }
                } else {
                    worms += count_worms(&r.step(&mut rng).unwrap());
                }
            }
            assert_eq!(worms, l + 1, "lap {l}");
        }
    }

    fn count_worms(ev: &Events) -> i64 {
        ev.iter()
            .filter(|e| matches!(e.kind, EventKind::Worm { .. }))
            .count() as i64
    }

    #[test]
    fn a_shield_blocks_a_worm_and_is_spent() {
        let (mut r, mut rng) = quiet_race(2);
        let (cs, clat) = crater(&r, 2);
        r.ships[0].shield = true;
        place_at(&mut r, 0, cs, clat);
        r.tick = 5;
        let ev = r.step(&mut rng).unwrap();
        assert!(ev.iter().any(|e| e.kind
            == EventKind::Shield {
                slot: 0,
                blocked: Hazard::Worm
            }));
        assert!(!ev.iter().any(|e| matches!(e.kind, EventKind::Worm { .. })));
        assert!(!r.ships[0].shield);
        assert_eq!(r.frame().p[0][4] & i64::from(flags::LATCHED), 0);
    }

    #[test]
    fn an_asteroid_explodes_an_unshielded_ship_which_respawns_and_recovers() {
        let (mut r, mut rng) = quiet_race(1);
        r.track.asteroids_mm = vec![600_000];
        r.asteroid_phase = vec![0];
        r.ships[0].shield = false;
        // Tick 6: the asteroid is at -w + 2w*6/20.
        r.tick = 5;
        let lat = -9_800 + 2 * 9_800 * 6 / 20;
        place_at(&mut r, 0, 600_000, lat);
        let ev = r.step(&mut rng).unwrap();
        assert!(ev.iter().any(|e| e.kind
            == EventKind::Explosion {
                slot: 0,
                cause: Hazard::Asteroid,
                respawn_tick: ends_after(6, RESPAWN_TICKS)
            }));
        let stuck = r.frame().p[0][1];
        for _ in 0..RESPAWN_TICKS {
            r.step(&mut rng).unwrap();
            assert_ne!(r.frame().p[0][4] & i64::from(flags::RESPAWNING), 0);
            assert_eq!(r.frame().p[0][1], stuck, "never a DNF, but stopped");
        }
        let mut speeds = Vec::new();
        for _ in 0..40 {
            r.step(&mut rng).unwrap();
            speeds.push(r.frame().p[0][3]);
        }
        assert_eq!(r.frame().p[0][4] & i64::from(flags::RESPAWNING), 0);
        assert!(
            speeds[0] > 0,
            "moves again on the 16th step (1.5 s stopped)"
        );
        assert!(speeds[0] < speeds[39] / 3, "slow restart: {speeds:?}");
        assert!(speeds[39] > r.cruise_mm_s * 9 / 10, "recovers: {speeds:?}");
    }

    #[test]
    fn a_shield_blocks_an_asteroid() {
        let (mut r, mut rng) = quiet_race(1);
        r.track.asteroids_mm = vec![600_000];
        r.asteroid_phase = vec![0];
        r.ships[0].shield = true;
        r.tick = 5;
        place_at(&mut r, 0, 600_000, -9_800 + 2 * 9_800 * 6 / 20);
        let ev = r.step(&mut rng).unwrap();
        assert_eq!(
            ev.iter().map(|e| e.kind.clone()).collect::<Vec<_>>(),
            [EventKind::Shield {
                slot: 0,
                blocked: Hazard::Asteroid
            }]
        );
        // A miss: far from the asteroid's lane.
        r.track.asteroids_mm = vec![700_000];
        place_at(&mut r, 0, 700_000, 9_000);
        r.tick = 5;
        assert!(r.step(&mut rng).unwrap().is_empty());
    }

    #[test]
    fn nebula_and_black_hole_slow_ships() {
        let (mut r, mut rng) = quiet_race(1);
        let neb = r.track.nebulae_mm[1];
        place_at(&mut r, 0, neb.0 + 1_000, 0);
        r.tick = 5;
        for _ in 0..5 {
            r.step(&mut rng).unwrap();
        }
        let f = r.frame();
        assert_ne!(f.p[0][4] & i64::from(flags::IN_NEBULA), 0);
        assert!(f.p[0][3] < r.cruise_mm_s * 8 / 10);

        let (mut r, mut rng) = quiet_race(1);
        place_at(&mut r, 0, 500_000, 0);
        r.hole = Some(Hole {
            s: 520_000,
            from_tick: 0,
            until_tick: 1_000,
        });
        r.tick = 5;
        for _ in 0..5 {
            r.step(&mut rng).unwrap();
        }
        let f = r.frame();
        assert_eq!(f.black_hole_s_mm, Some(520_000));
        assert_ne!(f.p[0][4] & i64::from(flags::IN_BLACK_HOLE), 0);
        assert!(f.p[0][3] < r.cruise_mm_s * 6 / 10);
    }

    #[test]
    fn the_black_hole_teleports_every_3_s() {
        let (mut r, mut rng) = race(2, 4);
        let first = r.go(&mut rng).unwrap();
        let holes = |ev: &Events| {
            ev.iter()
                .filter(|e| matches!(e.kind, EventKind::BlackHole { .. }))
                .count()
        };
        assert_eq!(holes(&first), 1);
        let mut n = 0;
        for _ in 0..90 {
            n += holes(&r.step(&mut rng).unwrap());
        }
        assert_eq!(n, 3);
    }

    #[test]
    fn chokes_are_single_file() {
        let (mut r, mut rng) = quiet_race(2);
        let c = r.track.chokes[0].clone();
        place_at(&mut r, 0, c.from_mm + 5_000, 0);
        place_at(&mut r, 1, c.from_mm - 3_000, 0);
        r.ships[0].v = r.cruise_mm_s / 2;
        r.ships[0].form = 500;
        r.ships[1].turbo_until = 1_000;
        for _ in 0..60 {
            r.step(&mut rng).unwrap();
            let (a, b) = (r.ships[0].s, r.ships[1].s);
            if r.track.choke_at(a).is_some() && r.track.choke_at(b).is_some() {
                assert!(b <= a - CHOKE_GAP_MM, "no overtaking: {a} {b}");
                assert_eq!(r.chokes()[0].occupied_by_slot, Some(0));
            }
            assert!(r.ships[0].lat.abs() <= 3_150 || r.track.choke_at(a).is_none());
        }
    }

    #[test]
    fn collisions_shove_apart_and_report_once_a_second() {
        let (mut r, mut rng) = quiet_race(2);
        place_at(&mut r, 0, 600_000, 0);
        place_at(&mut r, 1, 598_000, 500);
        r.ships[1].target_lat = 0;
        r.tick = 5;
        let ev = r.step(&mut rng).unwrap();
        assert!(
            ev.iter()
                .any(|e| matches!(e.kind, EventKind::Collision { a: 0, b: 1, .. }))
        );
        assert!(r.ships[1].lat > r.ships[0].lat);
        let mut more = 0;
        for _ in 0..(COLLISION_COOLDOWN_TICKS - 1) {
            let (s0, l0) = (r.ships[0].s, r.ships[0].lat);
            place_at(&mut r, 1, s0 - 1_000, l0);
            more += r
                .step(&mut rng)
                .unwrap()
                .iter()
                .filter(|e| matches!(e.kind, EventKind::Collision { .. }))
                .count();
        }
        assert_eq!(more, 0);
    }

    #[test]
    fn crates_give_shields_fire_missiles_and_come_back() {
        let (mut r, mut rng) = race(3, 21);
        r.track.asteroids_mm.clear();
        r.go(&mut rng).unwrap();
        r.hole = None;
        r.tick = 5;
        for i in 0..3 {
            place_at(&mut r, i, 100_000 + i as i64 * 40_000, 0);
            r.ships[i].shield = false;
        }
        // crate-0 is a shield crate at t = 0.075, lat -3800.
        let c0 = r.track.crates[0].clone();
        place_at(&mut r, 0, c0.s_mm, c0.lat_mm);
        let ev = r.step(&mut rng).unwrap();
        assert!(ev.iter().any(|e| e.kind
            == EventKind::Crate {
                id: "crate-0".into(),
                kind_type: CrateKind::Shield,
                active: false,
                by_slot: Some(0)
            }));
        assert!(r.ships[0].shield);
        assert!(!r.crates()[0].active);
        // crate-1 is a missile crate: it homes on the nearest ship ahead.
        let c1 = r.track.crates[1].clone();
        place_at(&mut r, 1, c1.s_mm, c1.lat_mm);
        place_at(&mut r, 2, c1.s_mm + 60_000, 0);
        r.ships[2].shield = false;
        let ev = r.step(&mut rng).unwrap();
        let hit_tick = ev
            .iter()
            .find_map(|e| match e.kind {
                EventKind::Missile {
                    from_slot: 1,
                    target_slot: 2,
                    hit_tick,
                } => Some(hit_tick),
                _ => None,
            })
            .expect("missile");
        // About 60 m at 150 m/s: 4–5 ticks.
        assert!((r.tick + 4..=r.tick + 5).contains(&hit_tick), "{hit_tick}");
        let mut exploded = false;
        while r.tick < hit_tick {
            for e in r.step(&mut rng).unwrap() {
                if e.kind
                    == (EventKind::Explosion {
                        slot: 2,
                        cause: Hazard::Missile,
                        respawn_tick: ends_after(hit_tick, RESPAWN_TICKS),
                    })
                {
                    assert_eq!(e.tick, hit_tick);
                    exploded = true;
                }
            }
        }
        assert!(exploded);
        // Crates come back after 10 s.
        let mut back = false;
        for _ in 0..CRATE_RESPAWN_TICKS {
            back |= r.step(&mut rng).unwrap().iter().any(|e| {
                e.kind
                    == EventKind::Crate {
                        id: "crate-0".into(),
                        kind_type: CrateKind::Shield,
                        active: true,
                        by_slot: None,
                    }
            });
        }
        assert!(back);
    }

    #[test]
    fn a_shielded_missile_target_loses_its_shield_only() {
        let (mut r, mut rng) = quiet_race(2);
        r.ships[1].shield = true;
        r.fire(0, &mut Vec::new());
        let mut ev = Vec::new();
        for _ in 0..MISSILE_MAX_TICKS {
            ev.extend(r.step(&mut rng).unwrap());
        }
        assert!(ev.iter().any(|e| e.kind
            == EventKind::Shield {
                slot: 1,
                blocked: Hazard::Missile
            }));
        assert!(
            !ev.iter()
                .any(|e| matches!(e.kind, EventKind::Explosion { .. }))
        );
    }

    #[test]
    fn phase_jump_moves_to_4th_and_brakes_the_displaced() {
        let (mut r, _) = quiet_race(6);
        // Order by s: 5,4,3,2,1,0 (ship 0 is last).
        let ev = &mut Vec::new();
        r.phase_jump(0, ev);
        assert_eq!(
            ev[0].kind,
            EventKind::PhaseJump {
                slot: 0,
                from_rank: 6,
                to_rank: 4,
                displaced_slot: Some(2)
            }
        );
        assert_eq!(r.order()[3], 0);
        assert_eq!(
            r.ships[2].displaced_until,
            ends_after(r.tick, DISPLACED_TICKS)
        );
        // From 4th or better it does nothing.
        let ev = &mut Vec::new();
        r.phase_jump(0, ev);
        r.phase_jump(5, ev);
        assert!(ev.is_empty());
        // A tight pack: 3rd is right on 4th's tail. The ship stays behind
        // 3rd, and the event reports the place it really took.
        let (mut r, _) = quiet_race(6);
        let o = r.order();
        let (third, fourth) = (o[2], o[3]);
        r.ships[third].s = r.ships[fourth].s + 400;
        let ev = &mut Vec::new();
        r.phase_jump(0, ev);
        let EventKind::PhaseJump { to_rank, .. } = ev[0].kind else {
            panic!("{ev:?}")
        };
        assert_eq!(
            usize::from(to_rank),
            r.order().iter().position(|&j| j == 0).unwrap() + 1
        );
        assert_eq!(to_rank, 4);
        assert!(r.ships[0].s < r.ships[third].s);
        // Fewer than 5 racers: nobody is behind 4th.
        let (mut r, _) = quiet_race(4);
        let ev = &mut Vec::new();
        r.phase_jump(0, ev);
        assert!(ev.is_empty());
    }

    #[test]
    fn standings_follow_the_race_order() {
        let (mut r, mut rng) = race(4, 21);
        r.go(&mut rng).unwrap();
        let st = r.standings();
        assert_eq!(st.len(), 4);
        assert!(
            st.iter()
                .all(|x| x.turbos_left == TURBO_USES && x.finished_rank.is_none())
        );
        let order: Vec<u8> = r.order().into_iter().map(slot).collect();
        assert_eq!(st.iter().map(|x| x.slot).collect::<Vec<_>>(), order);
        let lead = st[0].pilot_id.clone();
        r.turbo(&lead).unwrap();
        r.step(&mut rng).unwrap();
        let me = r
            .standings()
            .into_iter()
            .find(|x| x.pilot_id == lead)
            .unwrap();
        assert!(me.turbo && me.turbos_left == TURBO_USES - 1);
        while r.phase() == Phase::Running {
            r.step(&mut rng).unwrap();
        }
        let st = r.standings();
        let ranks: Vec<_> = st.iter().map(|x| x.finished_rank).collect();
        assert_eq!(ranks, [Some(1), Some(2), Some(3), Some(4)]);
        assert!(st.iter().all(|x| x.progress_permille == 1_000));
    }

    #[test]
    fn cancel_ends_any_live_race_once() {
        let (mut r, mut rng) = race(3, 8);
        let e = r.cancel().unwrap();
        assert_eq!(
            e.kind,
            EventKind::Phase {
                from: Phase::Countdown,
                to: Phase::Cancelled
            }
        );
        assert_eq!(r.cancel(), None);
        assert!(r.results().is_empty());
        let (mut r, _) = race(3, 8);
        r.go(&mut rng).unwrap();
        r.step(&mut rng).unwrap();
        assert!(r.cancel().is_some());
        assert_eq!(r.turbo("p0"), Err(TurboRefusal::NotRunning));
        assert!(r.results().is_empty(), "a cancelled race has no places");
    }

    #[test]
    fn rng_failure_is_an_error_not_a_panic() {
        let mut s = Script(vec![1, 2, 3]);
        assert!(Race::new(track(), entrants(4), &["cometa"], 60_000, &mut s).is_err());
    }

    #[test]
    fn the_time_cap_places_everyone_by_distance() {
        let (mut r, mut rng) = race(3, 13);
        r.max_ticks = 50;
        let ev = run(&mut r, &mut rng);
        let ranks: Vec<_> = ev
            .iter()
            .filter_map(|e| match e.kind {
                EventKind::Finish { rank, .. } => Some(rank),
                _ => None,
            })
            .collect();
        assert_eq!(ranks, [1, 2, 3]);
        assert_eq!(r.tick(), 50);
    }

    #[test]
    fn sizes_set_the_race_length() {
        let ms: Vec<_> = [
            TrackSize::Small,
            TrackSize::Medium,
            TrackSize::Large,
            TrackSize::Xl,
        ]
        .map(target_race_ms)
        .into();
        assert_eq!(ms, [60_000, 90_000, 120_000, 150_000]);
    }

    #[test]
    fn prize_split_is_55_30_15_and_pays_the_total() {
        assert_eq!(split_prize(1000, 12), [550, 300, 150]);
        assert_eq!(split_prize(7, 3), [4, 2, 1]);
        assert_eq!(split_prize(101, 5), [56, 30, 15]);
        assert_eq!(split_prize(1000, 2), [700, 300]);
        assert_eq!(split_prize(1000, 1), [1000]);
        assert!(split_prize(1000, 0).is_empty());
        for total in 0..300 {
            for n in 1..5 {
                assert_eq!(split_prize(total, n).iter().sum::<i64>(), total);
            }
        }
    }
}
