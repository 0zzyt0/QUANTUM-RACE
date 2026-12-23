//! One log line per event: Europe/Madrid local time with its UTC offset, level,
//! target, message and `key=value` fields, all already redacted (SQP-072).

use std::fmt::Write as _;

use tracing::field::{Field, Visit};

use crate::redact;

/// Longest value kept for one field; the rest is cut with a marker.
pub const MAX_VALUE_CHARS: usize = 1_500;

/// Days since 1970-01-01 → (year, month, day), proleptic Gregorian
/// (Howard Hinnant's `civil_from_days`).
fn civil_from_days(days: i64) -> (i64, u32, u32) {
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1_460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = if m <= 2 { y + 1 } else { y };
    (
        y,
        u32::try_from(m).unwrap_or(1),
        u32::try_from(d).unwrap_or(1),
    )
}

/// (year, month, day) → days since 1970-01-01.
fn days_from_civil(y: i64, m: u32, d: u32) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = y.div_euclid(400);
    let yoe = y.rem_euclid(400);
    let m = i64::from(m);
    let mp = if m > 2 { m - 3 } else { m + 9 };
    let doy = (153 * mp + 2) / 5 + i64::from(d) - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}

/// Day (1–31) of the last Sunday of a month.
fn last_sunday(y: i64, m: u32, days_in_month: u32) -> u32 {
    let last = days_from_civil(y, m, days_in_month);
    // 1970-01-01 was a Thursday: weekday 0 = Sunday.
    let weekday = (last + 4).rem_euclid(7);
    days_in_month - u32::try_from(weekday).unwrap_or(0)
}

const HOUR_MS: i64 = 3_600_000;
const DAY_MS: i64 = 86_400_000;

/// Europe/Madrid offset in minutes for a UTC instant (EU rule: summer time
/// from 01:00 UTC on the last Sunday of March to 01:00 UTC on the last Sunday
/// of October). The owner's timezone is fixed by AGENTS.md.
pub fn madrid_offset_minutes(utc_ms: i64) -> i64 {
    let (y, _, _) = civil_from_days(utc_ms.div_euclid(DAY_MS));
    let start = days_from_civil(y, 3, last_sunday(y, 3, 31)) * DAY_MS + HOUR_MS;
    let end = days_from_civil(y, 10, last_sunday(y, 10, 31)) * DAY_MS + HOUR_MS;
    if (start..end).contains(&utc_ms) {
        120
    } else {
        60
    }
}

/// `2026-12-23T19:40:01.123+01:00` (Europe/Madrid local time).
pub fn timestamp(utc_ms: i64) -> String {
    let offset = madrid_offset_minutes(utc_ms);
    let local = utc_ms + offset * 60_000;
    let (y, mo, d) = civil_from_days(local.div_euclid(DAY_MS));
    let in_day = local.rem_euclid(DAY_MS);
    let (h, mi, s, ms) = (
        in_day / HOUR_MS,
        (in_day / 60_000) % 60,
        (in_day / 1_000) % 60,
        in_day % 1_000,
    );
    format!(
        "{y:04}-{mo:02}-{d:02}T{h:02}:{mi:02}:{s:02}.{ms:03}+{:02}:{:02}",
        offset / 60,
        offset % 60
    )
}

fn truncate(mut s: String) -> String {
    if let Some((idx, _)) = s.char_indices().nth(MAX_VALUE_CHARS) {
        s.truncate(idx);
        s.push_str("…[cut]");
    }
    s
}

/// Quotes a value when it would be ambiguous in `key=value` form.
fn quote(value: &str) -> String {
    let plain = !value.is_empty()
        && value
            .chars()
            .all(|c| !c.is_whitespace() && !matches!(c, '"' | '=' | '|' | '\\') && !c.is_control());
    if plain {
        value.to_owned()
    } else {
        serde_json::to_string(value).unwrap_or_else(|_| "\"?\"".to_owned())
    }
}

/// Collects an event's message and fields, redacting as it goes.
pub struct LineVisitor<'a> {
    salt: &'a [u8],
    pub message: String,
    pub fields: String,
}

impl<'a> LineVisitor<'a> {
    pub fn new(salt: &'a [u8]) -> Self {
        Self {
            salt,
            message: String::new(),
            fields: String::new(),
        }
    }

    fn push(&mut self, field: &Field, raw: String) {
        let name = field.name();
        if name == "message" {
            self.message = truncate(redact::scrub(&raw));
            return;
        }
        let value = if redact::is_secret_name(name) {
            redact::REDACTED.to_owned()
        } else if redact::is_user_id_name(name) {
            redact::pseudonym(self.salt, &raw)
        } else {
            truncate(redact::scrub(&raw))
        };
        let _ = write!(self.fields, " {name}={}", quote(&value));
    }
}

impl Visit for LineVisitor<'_> {
    fn record_debug(&mut self, field: &Field, value: &dyn std::fmt::Debug) {
        self.push(field, format!("{value:?}"));
    }

    fn record_str(&mut self, field: &Field, value: &str) {
        self.push(field, value.to_owned());
    }

    fn record_i64(&mut self, field: &Field, value: i64) {
        self.push(field, value.to_string());
    }

    fn record_u64(&mut self, field: &Field, value: u64) {
        self.push(field, value.to_string());
    }

    fn record_bool(&mut self, field: &Field, value: bool) {
        self.push(field, value.to_string());
    }

    fn record_error(&mut self, field: &Field, value: &(dyn std::error::Error + 'static)) {
        self.push(field, value.to_string());
    }
}

/// Assembles the final line (no trailing newline).
pub fn line(utc_ms: i64, level: &tracing::Level, target: &str, v: &LineVisitor<'_>) -> String {
    let message = v.message.replace(['\n', '\r'], " ");
    format!(
        "{} {:<5} {target} | {message}{}",
        timestamp(utc_ms),
        level.as_str(),
        v.fields
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn civil_round_trip() {
        for days in [-1, 0, 59, 365, 10_957, 20_810, 30_000] {
            let (y, m, d) = civil_from_days(days);
            assert_eq!(days_from_civil(y, m, d), days);
        }
        assert_eq!(civil_from_days(0), (1970, 1, 1));
    }

    #[test]
    fn madrid_time_follows_eu_summer_time() {
        // 2026-12-23 18:38:49Z → 19:38:49 CET.
        let winter = 1_798_051_129_000;
        assert_eq!(timestamp(winter), "2026-12-23T19:38:49.000+01:00");
        // 2026: summer time from 2026-03-29 01:00Z to 2026-10-25 01:00Z.
        let before = days_from_civil(2026, 3, 29) * DAY_MS + HOUR_MS - 1;
        assert_eq!(madrid_offset_minutes(before), 60);
        assert_eq!(madrid_offset_minutes(before + 1), 120);
        let end = days_from_civil(2026, 10, 25) * DAY_MS + HOUR_MS;
        assert_eq!(madrid_offset_minutes(end - 1), 120);
        assert_eq!(madrid_offset_minutes(end), 60);
        assert_eq!(
            timestamp(days_from_civil(2026, 7, 1) * DAY_MS + 12 * HOUR_MS + 5),
            "2026-07-01T14:00:00.005+02:00"
        );
    }

    #[test]
    fn values_are_quoted_only_when_needed() {
        assert_eq!(quote("helix"), "helix");
        assert_eq!(quote("two words"), "\"two words\"");
        assert_eq!(quote("a=b"), "\"a=b\"");
        assert_eq!(quote(""), "\"\"");
        assert_eq!(quote("line\nbreak"), "\"line\\nbreak\"");
    }

    #[test]
    fn long_values_are_cut() {
        let cut = truncate("x".repeat(MAX_VALUE_CHARS + 10));
        assert!(cut.ends_with("…[cut]"));
        assert_eq!(
            cut.chars().count(),
            MAX_VALUE_CHARS + "…[cut]".chars().count()
        );
    }
}
