//! A race track as the simulation sees it: points and intervals along the
//! centreline distance `s`, in millimetres.
//!
//! The source is the shared track JSON (`RaceTrackJson` in
//! `packages/suit-renderers`), exported once per route to
//! `crates/suit-games/tracks/<system>-<variant>.json` (SQP-039): the overlay
//! draws the same file and Rust reads its `geometryRev`, so the two can no
//! longer drift. A Vitest test fails if the generator and the files differ.
//!
//! Anchors are a fraction `t` of one lap, so `s = round(t × lengthMm)`; the
//! overlay places a ship at `progress = s / lengthMm` on the same parameter.
//! `lat` is the offset from the centreline. The 3D shape (loop, crossing)
//! does not matter here: the two branches of the crossing have different
//! `s` and never meet.
//!
//! A closed circuit is raced for 1–10 laps: `s` runs over the whole race
//! (`length_mm = lap_mm × laps`) and every feature repeats each lap.

use serde::Deserialize;

use super::proto::CrateKind;

/// Most laps a closed circuit can be raced for (owner, 2026-12-21).
pub const MAX_LAPS: u8 = 10;
/// Laps of a closed circuit when the streamer does not say.
pub const DEFAULT_CLOSED_LAPS: u8 = 3;

/// The start platform keeps its wide half-width over this distance.
pub const START_ZONE_MM: i64 = 112_000;
/// Width changes are spread over this distance, so ships funnel in.
pub const TAPER_MM: i64 = 20_000;
/// A nebula is a cloud this far either side of its anchor.
pub const NEBULA_HALF_SPAN_MM: i64 = 25_000;

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct NarrowZoneJson {
    start_t: Fraction,
    end_t: Fraction,
    half_width_mm: i64,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct CraterJson {
    index: u8,
    t: Fraction,
    lat_mm: i64,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct CrateJson {
    id: String,
    kind: CrateKind,
    t: Fraction,
    lat_mm: i64,
}

/// The fields of the shared track JSON that the simulation reads. Other
/// fields (control points, ramps, names) are presentation.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct TrackJson {
    system: String,
    variant: u8,
    #[serde(default)]
    closed: bool,
    #[serde(default)]
    geometry_rev: String,
    length_mm: i64,
    base_half_width_mm: i64,
    start_half_width_mm: i64,
    narrow_zones: Vec<NarrowZoneJson>,
    worm_craters: Vec<CraterJson>,
    asteroid_anchors_t: Vec<Fraction>,
    nebulae_t: Vec<Fraction>,
    crates: Vec<CrateJson>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Choke {
    pub from_mm: i64,
    pub to_mm: i64,
    pub half_width_mm: i64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Crater {
    pub index: u8,
    pub s_mm: i64,
    pub lat_mm: i64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CrateSpot {
    pub id: String,
    pub kind: CrateKind,
    pub s_mm: i64,
    pub lat_mm: i64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Track {
    pub system: String,
    pub variant: u8,
    /// A lap circuit (`arccorp`, `microtech`, `hurston`, `grimhex`, `orison`).
    pub closed: bool,
    /// The file's content revision, sent to the overlay as `geometryRev`.
    pub geometry_rev: String,
    /// One lap (the whole route on an open track).
    pub lap_mm: i64,
    /// 1 on open routes; 1–10 on closed circuits.
    pub laps: u8,
    /// The whole race: `lap_mm × laps`.
    pub length_mm: i64,
    pub base_half_width_mm: i64,
    pub start_half_width_mm: i64,
    pub chokes: Vec<Choke>,
    pub craters: Vec<Crater>,
    pub asteroids_mm: Vec<i64>,
    /// `(from, to)` along `s`.
    pub nebulae_mm: Vec<(i64, i64)>,
    pub crates: Vec<CrateSpot>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TrackError(pub String);

impl std::fmt::Display for TrackError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "invalid track: {}", self.0)
    }
}

impl std::error::Error for TrackError {}

/// A fraction `t` of the track, kept as the exact decimal the JSON wrote
/// (no floating point): `num / 10^scale`.
#[derive(Debug, Clone, Copy)]
struct Fraction {
    num: i64,
    scale: u32,
}

impl<'de> Deserialize<'de> for Fraction {
    fn deserialize<D: serde::Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        let n = serde_json::Number::deserialize(d)?;
        parse_fraction(&n.to_string())
            .ok_or_else(|| serde::de::Error::custom("t: 0..=1, plain decimal"))
    }
}

fn parse_fraction(text: &str) -> Option<Fraction> {
    let (int, frac) = text.split_once('.').unwrap_or((text, ""));
    if frac.len() > 9 || !int.bytes().all(|b| b.is_ascii_digit()) || int.is_empty() {
        return None;
    }
    if !frac.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let scale = u32::try_from(frac.len()).ok()?;
    let num: i64 = format!("{int}{frac}").parse().ok()?;
    (num <= 10_i64.pow(scale)).then_some(Fraction { num, scale })
}

fn at(t: Fraction, length: i64) -> Result<i64, TrackError> {
    let den = 10_i64.pow(t.scale);
    // Round half up; exact for every t the generator writes.
    Ok((length * t.num * 2 + den) / (2 * den))
}

impl Track {
    /// Reads the shared track JSON and checks it.
    pub fn from_json(text: &str) -> Result<Track, TrackError> {
        let j: TrackJson = serde_json::from_str(text).map_err(|e| TrackError(e.to_string()))?;
        let len = j.length_mm;
        if !(100_000..=50_000_000).contains(&len) {
            return Err(TrackError(format!("length {len} mm")));
        }
        if j.base_half_width_mm < 3_000 || j.start_half_width_mm < j.base_half_width_mm {
            return Err(TrackError("half-widths".into()));
        }
        let mut chokes = Vec::new();
        for z in &j.narrow_zones {
            let (from_mm, to_mm) = (at(z.start_t, len)?, at(z.end_t, len)?);
            if from_mm >= to_mm
                || from_mm < START_ZONE_MM + TAPER_MM
                || !(1_500..=j.base_half_width_mm).contains(&z.half_width_mm)
            {
                return Err(TrackError("narrow zone".into()));
            }
            chokes.push(Choke {
                from_mm,
                to_mm,
                half_width_mm: z.half_width_mm,
            });
        }
        chokes.sort_by_key(|c| c.from_mm);
        if chokes
            .windows(2)
            .any(|w| w[1].from_mm < w[0].to_mm + 2 * TAPER_MM)
        {
            return Err(TrackError("narrow zones overlap".into()));
        }
        let craters = j
            .worm_craters
            .iter()
            .map(|c| {
                Ok(Crater {
                    index: c.index,
                    s_mm: at(c.t, len)?,
                    lat_mm: c.lat_mm,
                })
            })
            .collect::<Result<Vec<_>, TrackError>>()?;
        if craters.len() > 64 {
            return Err(TrackError("more than 64 craters".into()));
        }
        let asteroids_mm = j
            .asteroid_anchors_t
            .iter()
            .map(|&t| at(t, len))
            .collect::<Result<_, _>>()?;
        let nebulae_mm = j
            .nebulae_t
            .iter()
            .map(|&t| {
                let s = at(t, len)?;
                Ok((
                    (s - NEBULA_HALF_SPAN_MM).max(0),
                    (s + NEBULA_HALF_SPAN_MM).min(len),
                ))
            })
            .collect::<Result<_, TrackError>>()?;
        let crates = j
            .crates
            .iter()
            .map(|c| {
                Ok(CrateSpot {
                    id: c.id.clone(),
                    kind: c.kind,
                    s_mm: at(c.t, len)?,
                    lat_mm: c.lat_mm,
                })
            })
            .collect::<Result<Vec<_>, TrackError>>()?;
        if crates.len() > 64 {
            return Err(TrackError("more than 64 crates".into()));
        }
        if j.geometry_rev.len() > 64 {
            return Err(TrackError("geometryRev".into()));
        }
        Ok(Track {
            system: j.system,
            variant: j.variant,
            closed: j.closed,
            geometry_rev: j.geometry_rev,
            lap_mm: len,
            laps: 1,
            length_mm: len,
            base_half_width_mm: j.base_half_width_mm,
            start_half_width_mm: j.start_half_width_mm,
            chokes,
            craters,
            asteroids_mm,
            nebulae_mm,
            crates,
        })
    }

    /// The same circuit raced for `laps` laps. Only closed circuits have
    /// more than one; every feature repeats each lap.
    pub fn with_laps(mut self, laps: u8) -> Result<Track, TrackError> {
        if !(1..=MAX_LAPS).contains(&laps) || (!self.closed && laps != 1) {
            return Err(TrackError(format!("{laps} laps")));
        }
        // Worm latches are one bit per crater and lap.
        if self.craters.len() * usize::from(laps) > 64 {
            return Err(TrackError("too many craters for the laps".into()));
        }
        self.laps = laps;
        self.length_mm = self.lap_mm * i64::from(laps);
        Ok(self)
    }

    /// Where `s` falls within its lap.
    pub fn local(&self, s: i64) -> i64 {
        s.rem_euclid(self.lap_mm)
    }

    /// The lap `s` is on, from 0 (the finish line counts as the last lap).
    pub fn lap_of(&self, s: i64) -> u8 {
        let lap = (s / self.lap_mm).clamp(0, i64::from(self.laps) - 1);
        u8::try_from(lap).unwrap_or(0)
    }

    /// Where a ship moving from `from` to `to` passes `anchor` (a position
    /// within one lap), on the first lap it does: `(lap, s)`.
    pub fn crossing(&self, from: i64, to: i64, anchor: i64) -> Option<(u8, i64)> {
        (0..self.laps).find_map(|lap| {
            let at = anchor + self.lap_mm * i64::from(lap);
            (from < at && at <= to).then_some((lap, at))
        })
    }

    /// The usable half-width at `s`, tapering into and out of the start
    /// platform and the chokes (of `s`'s lap).
    pub fn half_width_at(&self, s: i64) -> i64 {
        let s = self.local(s);
        let base = self.base_half_width_mm;
        let mut w = if s <= START_ZONE_MM {
            self.start_half_width_mm
        } else if s < START_ZONE_MM + TAPER_MM {
            lerp(self.start_half_width_mm, base, s - START_ZONE_MM, TAPER_MM)
        } else {
            base
        };
        for c in &self.chokes {
            let narrow = if (c.from_mm..=c.to_mm).contains(&s) {
                c.half_width_mm
            } else if (c.from_mm - TAPER_MM..c.from_mm).contains(&s) {
                lerp(base, c.half_width_mm, s - (c.from_mm - TAPER_MM), TAPER_MM)
            } else if (c.to_mm + 1..c.to_mm + TAPER_MM).contains(&s) {
                lerp(c.half_width_mm, base, s - c.to_mm, TAPER_MM)
            } else {
                continue;
            };
            w = w.min(narrow);
        }
        w
    }

    /// The choke `s` is in, if any (the same choke on every lap).
    pub fn choke_at(&self, s: i64) -> Option<usize> {
        let s = self.local(s);
        self.chokes
            .iter()
            .position(|c| (c.from_mm..=c.to_mm).contains(&s))
    }

    pub fn in_nebula(&self, s: i64) -> bool {
        let s = self.local(s);
        self.nebulae_mm.iter().any(|&(a, b)| (a..=b).contains(&s))
    }
}

/// A fixed v9-layout test track (2 chokes, 4 craters, 7 asteroids,
/// 3 nebulae, 12 crates) on a 2.2 km course, with round numbers the
/// simulation tests rely on. The app races the shared files of [`shared_json`].
#[cfg(test)]
pub fn builtin_json(system: &str, variant: u8) -> String {
    let crates: Vec<_> = [
        (0.075, "shield"),
        (0.115, "missile"),
        (0.19, "phase"),
        (0.34, "shield"),
        (0.425, "missile"),
        (0.48, "phase"),
        (0.55, "shield"),
        (0.62, "missile"),
        (0.7, "phase"),
        (0.805, "missile"),
        (0.86, "shield"),
        (0.915, "phase"),
    ]
    .iter()
    .enumerate()
    .map(|(i, (t, k))| {
        let side = (i as i64 % 3) - 1;
        let lat = if *t > 0.39 && *t < 0.48 { 600 } else { 3800 };
        serde_json::json!({"id": format!("crate-{i}"), "kind": k, "t": t, "latMm": side * lat})
    })
    .collect();
    serde_json::json!({
        "system": system, "variant": variant,
        "lengthMm": 2_200_000, "baseHalfWidthMm": 9800, "startHalfWidthMm": 18500,
        "narrowZones": [
            {"startT": 0.4, "endT": 0.47, "halfWidthMm": 3150},
            {"startT": 0.77, "endT": 0.84, "halfWidthMm": 3150}
        ],
        "wormCraters": [
            {"index": 0, "t": 0.13, "latMm": 1200},
            {"index": 1, "t": 0.495, "latMm": -2000},
            {"index": 2, "t": 0.675, "latMm": 0},
            {"index": 3, "t": 0.875, "latMm": 3000}
        ],
        "asteroidAnchorsT": [0.1, 0.18, 0.35, 0.53, 0.63, 0.72, 0.9],
        "nebulaeT": [0.165, 0.59, 0.855],
        "crates": crates
    })
    .to_string()
}

/// The routes, as `RACE_TRACK_IDS` in `packages/suit-renderers`: 5 open
/// routes, then the 5 closed circuits.
pub const SYSTEMS: [&str; 10] = [
    "stanton",
    "pyro",
    "nyx",
    "terra",
    "crusader",
    "arccorp",
    "microtech",
    "hurston",
    "grimhex",
    "orison",
];

/// Whether `system` is one of the 5 closed lap circuits.
pub fn is_closed(system: &str) -> bool {
    SYSTEMS[5..].contains(&system)
}

macro_rules! shared_tracks {
    ($($system:literal),*) => {
        &[$(
            ($system, [
                include_str!(concat!("../../tracks/", $system, "-0.json")),
                include_str!(concat!("../../tracks/", $system, "-1.json")),
                include_str!(concat!("../../tracks/", $system, "-2.json")),
                include_str!(concat!("../../tracks/", $system, "-3.json")),
                include_str!(concat!("../../tracks/", $system, "-4.json")),
            ]),
        )*]
    };
}

/// The 50 shared track files, embedded in the binary.
const SHARED: &[(&str, [&str; 5])] = shared_tracks!(
    "stanton",
    "pyro",
    "nyx",
    "terra",
    "crusader",
    "arccorp",
    "microtech",
    "hurston",
    "grimhex",
    "orison"
);

/// The shared track JSON of a route (variant 0–4), as the overlay draws it.
pub fn shared_json(system: &str, variant: u8) -> Option<&'static str> {
    SHARED
        .iter()
        .find(|(s, _)| *s == system)
        .and_then(|(_, v)| v.get(usize::from(variant)).copied())
}

/// The track a race runs on: the shared file of the route, for `laps` laps.
pub fn load(system: &str, variant: u8, laps: u8) -> Result<Track, TrackError> {
    let json = shared_json(system, variant)
        .ok_or_else(|| TrackError(format!("unknown route {system}-{variant}")))?;
    let track = Track::from_json(json)?;
    if track.system != system || track.variant != variant || track.closed != is_closed(system) {
        return Err(TrackError("the file does not match its route".into()));
    }
    track.with_laps(laps)
}

fn lerp(a: i64, b: i64, num: i64, den: i64) -> i64 {
    a + (b - a) * num / den
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    pub(crate) fn sample_json() -> String {
        builtin_json("stanton", 0)
    }

    #[test]
    fn reads_the_shared_schema() {
        let t = Track::from_json(&sample_json()).unwrap();
        assert_eq!(t.length_mm, 2_200_000);
        assert_eq!(
            t.chokes[0],
            Choke {
                from_mm: 880_000,
                to_mm: 1_034_000,
                half_width_mm: 3150
            }
        );
        assert_eq!(t.craters[1].s_mm, 1_089_000);
        assert_eq!(t.asteroids_mm.len(), 7);
        assert_eq!(t.nebulae_mm[0], (338_000, 388_000));
        assert_eq!(t.crates[11].id, "crate-11");
        assert_eq!(t.crates[11].kind, CrateKind::Phase);
    }

    #[test]
    fn width_tapers_into_chokes_and_out_of_the_start() {
        let t = Track::from_json(&sample_json()).unwrap();
        assert_eq!(t.half_width_at(0), 18_500);
        assert_eq!(t.half_width_at(START_ZONE_MM + TAPER_MM / 2), 14_150);
        assert_eq!(t.half_width_at(500_000), 9_800);
        assert_eq!(t.half_width_at(880_000 - TAPER_MM / 2), 6_475);
        assert_eq!(t.half_width_at(900_000), 3_150);
        assert_eq!(t.choke_at(900_000), Some(0));
        assert_eq!(t.choke_at(500_000), None);
        assert!(t.in_nebula(363_000));
        assert!(!t.in_nebula(500_000));
    }

    #[test]
    fn rejects_bad_tracks() {
        let mut v: serde_json::Value = serde_json::from_str(&sample_json()).unwrap();
        v["narrowZones"][0]["startT"] = serde_json::json!(0.5);
        assert!(Track::from_json(&v.to_string()).is_err());
        let mut v: serde_json::Value = serde_json::from_str(&sample_json()).unwrap();
        v["nebulaeT"][0] = serde_json::json!(1.5);
        assert!(Track::from_json(&v.to_string()).is_err());
        assert!(Track::from_json("{}").is_err());
        let mut v: serde_json::Value = serde_json::from_str(&sample_json()).unwrap();
        v["nebulaeT"][0] = serde_json::json!(-0.1);
        assert!(Track::from_json(&v.to_string()).is_err());
    }

    #[test]
    fn all_50_shared_tracks_load_with_their_revision() {
        for system in SYSTEMS {
            for variant in 0..5 {
                let laps = if is_closed(system) {
                    DEFAULT_CLOSED_LAPS
                } else {
                    1
                };
                let t = load(system, variant, laps).unwrap();
                assert_eq!(t.closed, is_closed(system), "{system}-{variant}");
                let prefix = if t.closed { "v10c-" } else { "v9-" };
                assert!(t.geometry_rev.starts_with(prefix), "{}", t.geometry_rev);
                assert_eq!(t.length_mm, t.lap_mm * i64::from(laps));
                assert_eq!(
                    (t.chokes.len(), t.craters.len(), t.crates.len()),
                    (2, 4, 12)
                );
            }
        }
        assert!(load("stanton", 5, 1).is_err());
        assert!(load("sol", 0, 1).is_err());
        assert!(shared_json("orison", 4).is_some());
    }

    #[test]
    fn laps_only_on_closed_circuits_and_features_repeat() {
        assert!(load("stanton", 0, 3).is_err(), "open routes run once");
        assert!(load("arccorp", 0, 0).is_err());
        assert!(load("arccorp", 0, 11).is_err());
        let t = load("arccorp", 0, 10).unwrap();
        assert_eq!(t.laps, 10);
        let lap = t.lap_mm;
        let choke = t.chokes[0].from_mm + 10;
        assert_eq!(t.choke_at(choke), Some(0));
        assert_eq!(
            t.choke_at(choke + 3 * lap),
            Some(0),
            "the same choke on lap 4"
        );
        assert_eq!(
            t.half_width_at(lap + 10),
            t.start_half_width_mm,
            "start gate each lap"
        );
        assert_eq!(t.lap_of(0), 0);
        assert_eq!(t.lap_of(lap * 2 + 1), 2);
        assert_eq!(
            t.lap_of(t.length_mm),
            9,
            "the finish line is on the last lap"
        );
        let a = t.crates[0].s_mm;
        assert_eq!(t.crossing(a - 5, a + 5, a), Some((0, a)));
        assert_eq!(t.crossing(lap + a - 5, lap + a, a), Some((1, lap + a)));
        assert_eq!(t.crossing(a, a + 5, a), None, "already past it");
    }

    #[test]
    fn fractions_are_exact_decimals() {
        let f = parse_fraction("0.875").unwrap();
        assert_eq!(at(f, 2_200_000), Ok(1_925_000));
        assert_eq!(at(parse_fraction("1").unwrap(), 7), Ok(7));
        assert_eq!(at(parse_fraction("0.5").unwrap(), 3), Ok(2));
        assert!(parse_fraction("1.01").is_none());
        assert!(parse_fraction("1e-7").is_none());
        assert!(parse_fraction("-0.1").is_none());
        assert!(parse_fraction(".5").is_none());
    }
}
