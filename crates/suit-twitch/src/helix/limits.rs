use reqwest::header::HeaderMap;
use std::collections::{HashMap, VecDeque};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tokio::time::Instant;

const SECOND: Duration = Duration::from_secs(1);
const MINUTE: Duration = Duration::from_secs(60);
const DAY: Duration = Duration::from_secs(86_400);

/// Conservative rolling windows for a single bot. Twitch remains authoritative
/// for traffic from other clients and sessions that predate this process.
#[derive(Default)]
pub(super) struct Limits {
    attempts: VecDeque<Instant>,
    recipients: HashMap<String, Instant>,
    blocked_until: Option<Instant>,
}

impl Limits {
    pub(super) fn wait(&mut self, to: &str, now: Instant) -> Option<Duration> {
        while self.attempts.front().is_some_and(|t| *t + MINUTE <= now) {
            self.attempts.pop_front();
        }
        self.recipients.retain(|_, t| *t + DAY > now);
        let mut until = self.blocked_until.unwrap_or(now);
        if let Some(t) = self.attempts.iter().rev().nth(2) {
            until = until.max(*t + SECOND);
        }
        if self.attempts.len() >= 100 {
            until = until.max(self.attempts[0] + MINUTE);
        }
        if self.recipients.len() >= 40
            && !self.recipients.contains_key(to)
            && let Some(t) = self.recipients.values().min()
        {
            until = until.max(*t + DAY);
        }
        (until > now).then(|| until - now)
    }

    pub(super) fn record(&mut self, to: &str, now: Instant) {
        self.attempts.push_back(now);
        self.recipients.insert(to.to_owned(), now);
    }

    pub(super) fn backoff(&mut self, headers: &HeaderMap, now: Instant) -> Duration {
        let seconds = |name: &str| headers.get(name)?.to_str().ok()?.parse::<u64>().ok();
        let reset = seconds("ratelimit-reset").and_then(|at| {
            let epoch = SystemTime::now().duration_since(UNIX_EPOCH).ok()?.as_secs();
            at.checked_sub(epoch)
        });
        let delay = seconds("retry-after")
            .max(reset)
            .filter(|s| *s > 0)
            .map(Duration::from_secs)
            .unwrap_or(MINUTE)
            .min(DAY);
        self.blocked_until = Some(now + delay);
        delay
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn enforces_three_per_second_and_a_hundred_per_rolling_minute() {
        let mut limits = Limits::default();
        let start = Instant::now();
        for n in 0..100 {
            let now = start + SECOND * (n / 3);
            assert_eq!(limits.wait("1", now), None);
            limits.record("1", now);
            if n == 2 {
                assert_eq!(limits.wait("2", now), Some(SECOND));
            }
        }
        assert_eq!(limits.wait("2", start + SECOND * 34), Some(SECOND * 26));
        assert_eq!(limits.wait("2", start + MINUTE), None);
    }

    #[test]
    fn fortieth_recipient_can_repeat_but_new_recipient_must_wait() {
        let mut limits = Limits::default();
        let start = Instant::now();
        for n in 1..=40 {
            let now = start + SECOND * n;
            assert_eq!(limits.wait(&n.to_string(), now), None);
            limits.record(&n.to_string(), now);
        }
        let now = start + MINUTE;
        assert_eq!(limits.wait("40", now), None);
        assert_eq!(limits.wait("41", now), Some(DAY - SECOND * 59));
        limits.record("1", now);
        assert_eq!(limits.wait("41", start + DAY + SECOND), Some(SECOND));
        assert_eq!(limits.wait("41", start + DAY + SECOND * 2), None);
        assert_eq!(limits.recipients.len(), 39);
    }

    #[test]
    fn backoff_survives_malformed_and_extreme_headers() {
        let mut limits = Limits::default();
        let mut headers = HeaderMap::new();
        let now = Instant::now();
        headers.insert("retry-after", "bad".parse().unwrap());
        assert_eq!(limits.backoff(&headers, now), MINUTE);
        assert_eq!(limits.wait("1", now + SECOND), Some(SECOND * 59));
        assert_eq!(limits.wait("1", now + MINUTE), None);
        headers.insert("ratelimit-reset", u64::MAX.into());
        assert_eq!(limits.backoff(&headers, now), DAY);
    }
}
