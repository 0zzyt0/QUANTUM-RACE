//! Presence sampler (SQP-009): takes one chatter sample at every interval
//! boundary while the stream is live, and pays the interval between two
//! adjacent samples to the viewers present in both
//! ([`suit_economy::award_presence_interval`]). Port of v1 `PresenceTracker`.
//!
//! An interval pays only when:
//!
//! * both samples were taken within [`MAX_SAMPLE_SKEW_MS`] of their boundary;
//! * both belong to the same live observation (one [`LiveWindow`]
//!   generation), and that generation is still open right before commit;
//! * the interval length did not change between them.
//!
//! Anything else is a gap: that interval pays nobody and nothing is caught up
//! later. The broadcaster and the bot never earn. Failures never stop the
//! stream watcher: they are gaps too.

use std::collections::{HashMap, HashSet};
use std::future::Future;
use std::pin::Pin;
use std::sync::Arc;
use std::time::Duration;

use sqlx::SqlitePool;
use suit_commands::LiveWindow;
use suit_core::{Error, Millis, Result};
use suit_economy::{
    PresenceInterval, PresenceOutcome, PresenceViewer, award_presence_interval, earning_settings_at,
};
use tokio::sync::watch;

/// A boundary sample counts only if taken this close to the boundary (v1).
pub const MAX_SAMPLE_SKEW_MS: Millis = 60_000;
/// How often the sampler looks for a new boundary (v1: 15 s).
pub const TICK: Duration = Duration::from_secs(15);

/// One user in the chatter list.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Chatter {
    pub id: String,
    pub login: String,
    pub display_name: String,
}

type BoxFuture<T> = Pin<Box<dyn Future<Output = T> + Send>>;
/// One complete chatter scan (Helix `GET /chat/chatters`).
pub type ChatterSource = Arc<dyn Fn() -> BoxFuture<Result<Vec<Chatter>>> + Send + Sync>;
pub type Clock = Arc<dyn Fn() -> Millis + Send + Sync>;

struct Seen {
    login: String,
    display_name: String,
    follower: bool,
}

struct Sample {
    bucket: i64,
    size: i64,
    generation: u64,
    viewers: HashMap<String, Seen>,
}

pub struct Sampler {
    source: ChatterSource,
    pool: SqlitePool,
    live: watch::Receiver<LiveWindow>,
    clock: Clock,
    broadcaster_id: String,
    bot_login: String,
    last: Option<Sample>,
}

impl Sampler {
    pub fn new(
        source: ChatterSource,
        pool: SqlitePool,
        live: watch::Receiver<LiveWindow>,
        clock: Clock,
        broadcaster_id: &str,
        bot_login: &str,
    ) -> Self {
        Self {
            source,
            pool,
            live,
            clock,
            broadcaster_id: broadcaster_id.to_owned(),
            bot_login: bot_login.to_ascii_lowercase(),
            last: None,
        }
    }

    /// The open observation as `(generation, since)`. A lost gate reads as
    /// closed, as in the router.
    fn window(&self) -> Option<(u64, Millis)> {
        if self.live.has_changed().is_err() {
            return None;
        }
        match *self.live.borrow() {
            LiveWindow::Open { generation, since } => Some((generation, since)),
            LiveWindow::Closed => None,
        }
    }

    fn generation(&self) -> Option<u64> {
        self.window().map(|(g, _)| g)
    }

    /// Samples until `stop` turns true or closes. Never fails.
    pub async fn run(mut self, mut stop: watch::Receiver<bool>) {
        loop {
            if let Err(e) = self.tick().await {
                tracing::warn!(code = ?e.code, "presence sample skipped");
            }
            tokio::select! {
                _ = stop.wait_for(|b| *b) => return,
                _ = tokio::time::sleep(TICK) => {}
            }
        }
    }

    /// Acts once per boundary. Returns what the interval paid, if one was
    /// paid. An error forgets the last sample (a gap).
    pub async fn tick(&mut self) -> Result<Option<PresenceOutcome>> {
        let r = self.step().await;
        if r.is_err() {
            self.last = None;
        }
        r
    }

    async fn step(&mut self) -> Result<Option<PresenceOutcome>> {
        let Some((generation, since)) = self.window() else {
            self.last = None;
            return Ok(None);
        };
        let started = (self.clock)();
        let size = {
            let mut c = self.pool.acquire().await.map_err(storage)?;
            earning_settings_at(&mut c, started)
                .await?
                .1
                .interval_minutes
                * 60_000
        };
        let bucket = started.div_euclid(size);
        if self
            .last
            .as_ref()
            .is_some_and(|l| l.bucket == bucket && l.size == size)
        {
            return Ok(None);
        }
        let chatters = (self.source)().await;
        let followers = self.followers().await;
        let ended = (self.clock)();
        let boundary = bucket * size;
        // `ended` is never before `started`, so one bound covers both.
        if self.generation() != Some(generation) || ended - boundary > MAX_SAMPLE_SKEW_MS {
            // Another observation, or too late to stand for this boundary.
            self.last = None;
            return Ok(None);
        }
        let (chatters, followers) = (chatters?, followers?);
        let viewers = chatters
            .into_iter()
            .filter(|c| {
                c.id != self.broadcaster_id && c.login.to_ascii_lowercase() != self.bot_login
            })
            .map(|c| {
                let follower = followers.contains(&c.id);
                (
                    c.id,
                    Seen {
                        login: c.login,
                        display_name: c.display_name,
                        follower,
                    },
                )
            })
            .collect();
        let sample = Sample {
            bucket,
            size,
            generation,
            viewers,
        };
        let Some(prev) = self.last.replace(sample) else {
            return Ok(None);
        };
        // Adjacent boundaries of one observation, verified live no later
        // than the start of the interval (no backfill).
        if prev.bucket != bucket - 1
            || prev.size != size
            || prev.generation != generation
            || since > prev.bucket * size
        {
            return Ok(None);
        }
        let now = self.last.as_ref().expect("just stored");
        let both: Vec<PresenceViewer> = now
            .viewers
            .iter()
            .filter_map(|(id, seen)| {
                let before = prev.viewers.get(id)?;
                Some(PresenceViewer {
                    twitch_user_id: id,
                    login: &seen.login,
                    display_name: &seen.display_name,
                    follower_at_start: before.follower,
                })
            })
            .collect();
        let interval = PresenceInterval {
            started_at: prev.bucket * size,
            ended_at: boundary,
            viewers: &both,
            // No hype-train state is recorded yet (EventSub hype events).
            hype_train: false,
        };
        let mut tx = self
            .pool
            .begin_with("BEGIN IMMEDIATE")
            .await
            .map_err(storage)?;
        let out = award_presence_interval(&mut tx, &interval).await?;
        // The stream may have ended while we waited for the writer.
        if self.generation() != Some(generation) {
            tx.rollback().await.map_err(storage)?;
            return Ok(None);
        }
        tx.commit().await.map_err(storage)?;
        Ok(Some(out))
    }

    /// Twitch ids of the viewers stored as followers right now.
    async fn followers(&self) -> Result<HashSet<String>> {
        let ids: Vec<String> = sqlx::query_scalar(
            "SELECT twitch_user_id FROM users WHERE is_follower = 1 AND anonymized_at IS NULL",
        )
        .fetch_all(&self.pool)
        .await
        .map_err(storage)?;
        Ok(ids.into_iter().collect())
    }
}

fn storage(_: sqlx::Error) -> Error {
    Error::new(suit_core::ErrorCode::Internal, "presence storage failed")
}

#[cfg(test)]
mod tests {
    use std::sync::Mutex as StdMutex;
    use std::sync::atomic::{AtomicI64, Ordering};

    use suit_commands::LiveGate;
    use suit_core::DataEnvironment;
    use suit_db::{OpenOptions, open_database};

    use super::*;

    const T0: Millis = 1_765_700_000_000;
    const FIVE: Millis = 5 * 60_000;
    const B: Millis = (T0 / FIVE + 1) * FIVE;
    const CHANNEL_ID: &str = "900";

    type Hook = Box<dyn FnOnce() + Send>;

    /// The fake chatter list and something to do while it is being fetched.
    #[derive(Default)]
    struct Script {
        chatters: Vec<Chatter>,
        fail: bool,
        during: Option<Hook>,
    }

    struct World {
        _dir: tempfile::TempDir,
        pool: SqlitePool,
        gate: Arc<LiveGate>,
        now: Arc<AtomicI64>,
        script: Arc<StdMutex<Script>>,
        sampler: Sampler,
    }

    fn chatter(id: &str) -> Chatter {
        Chatter {
            id: id.into(),
            login: format!("pilot{id}"),
            display_name: format!("Pilot{id}"),
        }
    }

    async fn world() -> World {
        let dir = tempfile::tempdir().unwrap();
        let mut o = OpenOptions::new(dir.path().join("suit.sqlite"), DataEnvironment::Demo);
        o.now = Some(T0);
        let pool = open_database(o).await.unwrap().pool;
        let mut c = pool.acquire().await.unwrap();
        suit_economy::ensure_rules(&mut c, T0).await.unwrap();
        drop(c);
        let gate = Arc::new(LiveGate::new());
        let now = Arc::new(AtomicI64::new(T0));
        let script = Arc::new(StdMutex::new(Script::default()));
        let source: ChatterSource = {
            let script = script.clone();
            Arc::new(move || {
                let (list, fail, during) = {
                    let mut s = script.lock().unwrap();
                    (s.chatters.clone(), s.fail, s.during.take())
                };
                Box::pin(async move {
                    if let Some(f) = during {
                        f();
                    }
                    if fail {
                        Err(Error::new(suit_core::ErrorCode::Internal, "helix down"))
                    } else {
                        Ok(list)
                    }
                })
            })
        };
        let clock: Clock = {
            let now = now.clone();
            Arc::new(move || now.load(Ordering::SeqCst))
        };
        let sampler = Sampler::new(
            source,
            pool.clone(),
            gate.subscribe(),
            clock,
            CHANNEL_ID,
            "QuantumBot",
        );
        World {
            _dir: dir,
            pool,
            gate,
            now,
            script,
            sampler,
        }
    }

    impl World {
        async fn viewer(&self, id: &str, follower: bool) -> i64 {
            sqlx::query(
                "INSERT INTO users (twitch_user_id, login, display_name, is_follower, created_at, updated_at) \
                 VALUES (?, ?, ?, ?, ?, ?)",
            )
            .bind(id)
            .bind(format!("pilot{id}"))
            .bind(format!("Pilot{id}"))
            .bind(follower)
            .bind(T0)
            .bind(T0)
            .execute(&self.pool)
            .await
            .unwrap()
            .last_insert_rowid()
        }

        async fn set_follower(&self, user: i64, follower: bool) {
            sqlx::query("UPDATE users SET is_follower = ? WHERE id = ?")
                .bind(follower)
                .bind(user)
                .execute(&self.pool)
                .await
                .unwrap();
        }

        fn chat(&self, ids: &[&str]) {
            let mut list: Vec<Chatter> = ids.iter().map(|id| chatter(id)).collect();
            // The broadcaster and the bot are always in the list.
            list.push(chatter(CHANNEL_ID));
            list.push(Chatter {
                id: "901".into(),
                login: "quantumbot".into(),
                display_name: "QuantumBot".into(),
            });
            self.script.lock().unwrap().chatters = list;
        }

        fn during(&self, f: impl FnOnce() + Send + 'static) {
            self.script.lock().unwrap().during = Some(Box::new(f));
        }

        async fn tick_at(&mut self, at: Millis) -> Option<PresenceOutcome> {
            self.now.store(at, Ordering::SeqCst);
            self.sampler.tick().await.unwrap()
        }

        async fn qc(&self, user: i64) -> i64 {
            let mut c = self.pool.acquire().await.unwrap();
            suit_economy::balances(&mut c, user).await.unwrap().qc
        }
    }

    #[tokio::test]
    async fn two_adjacent_live_samples_pay_the_viewers_in_both() {
        let mut w = world().await;
        let stays = w.viewer("1", true).await;
        let leaves = w.viewer("2", true).await;
        let arrives = w.viewer("3", true).await;
        let follows_late = w.viewer("4", false).await;
        w.gate.open(B - 1_000);
        w.chat(&["1", "2", "4"]);
        assert_eq!(w.tick_at(B + 2_000).await, None, "first sample");
        assert_eq!(w.tick_at(B + 20_000).await, None, "same boundary");
        w.set_follower(follows_late, true).await;
        w.chat(&["1", "3", "4"]);
        let out = w.tick_at(B + FIVE + 2_000).await.unwrap();
        assert_eq!((out.credited, out.qc, out.ineligible), (1, 50, 1));
        assert_eq!(w.qc(stays).await, 50);
        for u in [leaves, arrives, follows_late] {
            assert_eq!(w.qc(u).await, 0);
        }
        let paid: Vec<String> = sqlx::query_scalar(
            "SELECT u.twitch_user_id FROM presence_intervals p JOIN users u ON u.id = p.user_id",
        )
        .fetch_all(&w.pool)
        .await
        .unwrap();
        assert_eq!(paid, ["1"], "never the broadcaster or the bot");

        // The next boundary pays the next interval, the late follower too.
        let out = w.tick_at(B + 2 * FIVE + 2_000).await.unwrap();
        assert_eq!(out.credited, 3);
        assert_eq!(w.qc(follows_late).await, 50);
    }

    #[tokio::test]
    async fn a_new_live_observation_between_samples_pays_nobody() {
        let mut w = world().await;
        let u = w.viewer("1", true).await;
        w.chat(&["1"]);
        w.gate.open(B - 1_000);
        w.tick_at(B + 1_000).await;
        w.gate.close();
        assert_eq!(w.tick_at(B + 60_000).await, None, "offline: a gap");
        w.gate.open(B + 120_000);
        assert_eq!(w.tick_at(B + FIVE + 1_000).await, None);
        // The first full interval of the new observation pays.
        assert_eq!(w.tick_at(B + 2 * FIVE + 1_000).await.unwrap().qc, 50);
        assert_eq!(w.qc(u).await, 50);
    }

    #[tokio::test]
    async fn live_verified_after_the_interval_start_does_not_pay_it() {
        let mut w = world().await;
        let u = w.viewer("1", true).await;
        w.chat(&["1"]);
        w.gate.open(B + 500);
        w.tick_at(B + 1_000).await;
        assert_eq!(w.tick_at(B + FIVE + 1_000).await, None);
        assert_eq!(w.tick_at(B + 2 * FIVE + 1_000).await.unwrap().qc, 50);
        assert_eq!(w.qc(u).await, 50);
    }

    #[tokio::test]
    async fn late_samples_and_failed_scans_are_gaps() {
        let mut w = world().await;
        let u = w.viewer("1", true).await;
        w.chat(&["1"]);
        w.gate.open(B - FIVE);
        // Too late for its boundary.
        w.tick_at(B + MAX_SAMPLE_SKEW_MS + 1).await;
        assert_eq!(w.tick_at(B + FIVE + 1_000).await, None);
        // A scan that ends too late is a gap as well.
        let now = w.now.clone();
        w.during(move || now.store(B + 2 * FIVE + MAX_SAMPLE_SKEW_MS + 1, Ordering::SeqCst));
        w.now.store(B + 2 * FIVE + 1_000, Ordering::SeqCst);
        assert_eq!(w.sampler.tick().await.unwrap(), None);
        // A failed scan forgets the last sample.
        w.tick_at(B + 3 * FIVE + 1_000).await;
        w.script.lock().unwrap().fail = true;
        assert!(w.sampler.tick().await.is_ok_and(|o| o.is_none()));
        w.now.store(B + 4 * FIVE + 1_000, Ordering::SeqCst);
        assert!(w.sampler.tick().await.is_err());
        // A retry at the same boundary is a new first sample: the interval
        // before the failure is not paid.
        w.script.lock().unwrap().fail = false;
        assert_eq!(w.tick_at(B + 4 * FIVE + 20_000).await, None);
        assert_eq!(w.qc(u).await, 0);
        assert_eq!(w.tick_at(B + 5 * FIVE + 1_000).await.unwrap().qc, 50);
    }

    #[tokio::test]
    async fn a_skipped_boundary_pays_nothing() {
        let mut w = world().await;
        let u = w.viewer("1", true).await;
        w.chat(&["1"]);
        w.gate.open(B - 1_000);
        w.tick_at(B + 1_000).await;
        // The app slept through the next boundary.
        assert_eq!(w.tick_at(B + 2 * FIVE + 1_000).await, None);
        assert_eq!(w.qc(u).await, 0);
        assert_eq!(w.tick_at(B + 3 * FIVE + 1_000).await.unwrap().qc, 50);
    }

    #[tokio::test]
    async fn the_stream_ending_during_the_scan_pays_nobody() {
        let mut w = world().await;
        let u = w.viewer("1", true).await;
        w.chat(&["1"]);
        w.gate.open(B - 1_000);
        w.tick_at(B + 1_000).await;
        let gate = w.gate.clone();
        w.during(move || gate.close());
        assert_eq!(w.tick_at(B + FIVE + 1_000).await, None);
        assert_eq!(w.qc(u).await, 0);
    }

    #[tokio::test]
    async fn the_stream_ending_while_waiting_for_the_writer_rolls_back() {
        let mut w = world().await;
        let u = w.viewer("1", true).await;
        w.chat(&["1"]);
        w.gate.open(B - 1_000);
        w.tick_at(B + 1_000).await;
        // Another writer holds the database while the stream ends.
        let writer = w.pool.begin_with("BEGIN IMMEDIATE").await.unwrap();
        w.now.store(B + FIVE + 1_000, Ordering::SeqCst);
        let gate = w.gate.clone();
        let release = tokio::spawn(async move {
            tokio::time::sleep(Duration::from_millis(300)).await;
            gate.close();
            writer.rollback().await.unwrap();
        });
        assert_eq!(w.sampler.tick().await.unwrap(), None);
        release.await.unwrap();
        assert_eq!(w.qc(u).await, 0);
        let rows: i64 = sqlx::query_scalar("SELECT count(*) FROM presence_intervals")
            .fetch_one(&w.pool)
            .await
            .unwrap();
        assert_eq!(rows, 0);
    }

    #[tokio::test]
    async fn a_lost_gate_reads_as_offline() {
        let mut w = world().await;
        let u = w.viewer("1", true).await;
        w.chat(&["1"]);
        w.gate.open(B - 1_000);
        w.tick_at(B + 1_000).await;
        // The only sender goes away while the last window still says open.
        drop(std::mem::replace(&mut w.gate, Arc::new(LiveGate::new())));
        assert_eq!(w.tick_at(B + FIVE + 1_000).await, None);
        assert_eq!(w.qc(u).await, 0);
    }
}
