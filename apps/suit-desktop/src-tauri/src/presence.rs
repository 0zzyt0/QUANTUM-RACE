//! Presence sampler (SQP-009): takes one chatter sample at every interval
//! boundary while the stream is live, and pays the interval between two
//! adjacent samples to the viewers present in both
//! ([`suit_economy::award_presence_interval`]). Port of v1 `PresenceTracker`.
//!
//! Each sample first reconciles the follower and subscriber roster with
//! Twitch ([`RosterSync`]), then scans the chatters and reads the stored
//! follower flags. Chatters carry no membership, so a sample without a
//! successful roster sync is a gap.
//!
//! An interval pays only when:
//!
//! * both samples started and ended within [`MAX_SAMPLE_SKEW_MS`] of their
//!   boundary, on a clock that did not go backwards;
//! * the viewer was a follower in both samples (and still is inside the
//!   paying transaction);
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
/// How often live stream chatters are silently refreshed for the Bank yellow-dot indicator (`SQP-070`).
pub const LIVE_CHATTERS_EVERY: Duration = Duration::from_secs(5 * 60);

/// Thread-safe set of Twitch user IDs currently present in the live stream (`SQP-070`).
#[derive(Clone, Default)]
pub struct LivePresenceTracker {
    ids: Arc<std::sync::RwLock<HashSet<String>>>,
}

impl LivePresenceTracker {
    pub fn set(&self, ids: HashSet<String>) {
        let mut guard = self.ids.write().unwrap_or_else(|e| e.into_inner());
        *guard = ids;
    }

    pub fn clear(&self) {
        self.ids.write().unwrap_or_else(|e| e.into_inner()).clear();
    }

    pub fn snapshot(&self) -> HashSet<String> {
        self.ids.read().unwrap_or_else(|e| e.into_inner()).clone()
    }
}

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
/// One complete follower and subscriber reconciliation (Helix
/// `sync_followers` and `sync_subscribers`). A failure keeps the prior roster.
pub type RosterSync = Arc<dyn Fn() -> BoxFuture<Result<()>> + Send + Sync>;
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

/// Active Hype Train window tracked from committed EventSub events (SQP-063).
#[derive(Debug, Clone)]
struct HypeWindow {
    id: String,
    started_at: Millis,
    until: Millis,
    ended: bool,
}

/// Thread-safe tracker shared between EventSub (`HostEffects`) and the
/// presence [`Sampler`] so Hype Trains activate the real ×2 presence multiplier.
#[derive(Clone, Default)]
pub struct HypeTracker {
    windows: Arc<std::sync::Mutex<Vec<HypeWindow>>>,
}

impl HypeTracker {
    /// Records a committed `channel.hype_train.{begin,progress,end}` window.
    pub fn record(&self, id: &str, started_at: Millis, until: Millis, ended: bool) {
        if until < started_at {
            return;
        }
        let mut windows = self.windows.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(existing) = windows.iter_mut().find(|w| w.id == id) {
            if !existing.ended {
                existing.started_at = existing.started_at.min(started_at);
                existing.until = if ended {
                    until
                } else {
                    existing.until.max(until)
                };
                existing.ended = ended;
            }
        } else {
            windows.push(HypeWindow {
                id: id.to_owned(),
                started_at,
                until,
                ended,
            });
        }
        let cutoff = started_at.saturating_sub(3_600_000);
        windows.retain(|w| w.until >= cutoff);
        if windows.len() > 32 {
            let excess = windows.len() - 32;
            windows.drain(0..excess);
        }
    }

    /// True if any recorded Hype Train overlaps `[interval_start, interval_end)`.
    pub fn active_for(&self, interval_start: Millis, interval_end: Millis) -> bool {
        let windows = self.windows.lock().unwrap_or_else(|e| e.into_inner());
        windows
            .iter()
            .any(|w| w.started_at < interval_end && w.until > interval_start)
    }

    /// Clears tracked windows when the live stream ends.
    pub fn clear(&self) {
        self.windows
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .clear();
    }
}

pub struct Sampler {
    roster: RosterSync,
    source: ChatterSource,
    pool: SqlitePool,
    live: watch::Receiver<LiveWindow>,
    clock: Clock,
    broadcaster_id: String,
    bot_login: String,
    hype: HypeTracker,
    live_presence: LivePresenceTracker,
    last: Option<Sample>,
}

impl Sampler {
    pub fn new(
        roster: RosterSync,
        source: ChatterSource,
        pool: SqlitePool,
        live: watch::Receiver<LiveWindow>,
        clock: Clock,
        broadcaster_id: &str,
        bot_login: &str,
    ) -> Self {
        Self {
            roster,
            source,
            pool,
            live,
            clock,
            broadcaster_id: broadcaster_id.to_owned(),
            bot_login: bot_login.to_ascii_lowercase(),
            hype: HypeTracker::default(),
            live_presence: LivePresenceTracker::default(),
            last: None,
        }
    }

    /// Attaches the shared Hype Train tracker populated by EventSub.
    pub fn with_hype(mut self, hype: HypeTracker) -> Self {
        self.hype = hype;
        self
    }

    /// Attaches the shared live-presence set used by the Bank console (`SQP-070`).
    pub fn with_live_presence(mut self, live_presence: LivePresenceTracker) -> Self {
        self.live_presence = live_presence;
        self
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
            self.live_presence.clear();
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
        let boundary = bucket * size;
        if started - boundary > MAX_SAMPLE_SKEW_MS {
            // This boundary is already too old: a gap, without asking Twitch.
            self.last = None;
            return Ok(None);
        }
        (self.roster)().await?;
        let chatters = (self.source)().await?;
        let followers = self.followers().await?;
        let ended = (self.clock)();
        if self.generation() != Some(generation)
            || ended < started
            || ended - boundary > MAX_SAMPLE_SKEW_MS
        {
            // Another observation, a clock that went back, or too late to
            // stand for this boundary.
            self.last = None;
            return Ok(None);
        }
        let viewers: HashMap<String, Seen> = chatters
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
        self.live_presence.set(viewers.keys().cloned().collect());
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
                    follower_in_both_samples: before.follower && seen.follower,
                })
            })
            .collect();
        let started_at = prev.bucket * size;
        let interval = PresenceInterval {
            started_at,
            ended_at: boundary,
            viewers: &both,
            hype_train: self.hype.active_for(started_at, boundary),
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

/// How often the roster is reconciled outside the presence samples, live or
/// not (SQP-007 host contract: startup, fresh connections and periodically).
pub const ROSTER_EVERY: Duration = Duration::from_secs(10 * 60);

/// Reconciles the roster at start, whenever `kick` fires (a fresh EventSub
/// connection) and every `every`, until `stop`. Never fails: a failed sync
/// keeps the prior roster and is retried on the next occasion.
pub async fn keep_roster(
    roster: RosterSync,
    kick: Arc<tokio::sync::Notify>,
    every: Duration,
    mut stop: watch::Receiver<bool>,
) {
    loop {
        if let Err(e) = roster().await {
            tracing::warn!(code = ?e.code, "roster sync failed; keeping the prior roster");
        }
        tokio::select! {
            _ = stop.wait_for(|b| *b) => return,
            _ = kick.notified() => {}
            _ = tokio::time::sleep(every) => {}
        }
    }
}

/// Makes every caller of `roster` take turns: one reconciliation runs at a
/// time, from its first Helix read to its last write. The keeper and the
/// sampler share one roster per watcher; overlapping runs let a newer
/// snapshot commit first, and the older one is then rejected as outdated
/// (`Roster::apply`), which would turn a payable sample into a gap.
pub fn serialize_roster(roster: RosterSync) -> RosterSync {
    let turn = Arc::new(tokio::sync::Mutex::new(()));
    Arc::new(move || {
        let (roster, turn) = (roster.clone(), turn.clone());
        Box::pin(async move {
            let _turn = turn.lock().await;
            roster().await
        })
    })
}

/// Silently refreshes the live stream chatter presence every `every` (default
/// 5 min, `SQP-070`) while the stream is live, recording newly-seen viewers in
/// `users` (without altering follower flags) and updating [`LivePresenceTracker`].
/// Clears the tracker immediately when the stream goes offline.
#[allow(clippy::too_many_arguments)]
pub async fn keep_live_chatters(
    source: ChatterSource,
    pool: SqlitePool,
    mut live: watch::Receiver<LiveWindow>,
    tracker: LivePresenceTracker,
    broadcaster_id: String,
    bot_login: String,
    every: Duration,
    mut stop: watch::Receiver<bool>,
) {
    let bot = bot_login.to_ascii_lowercase();
    loop {
        if matches!(*live.borrow(), LiveWindow::Open { .. }) {
            if let Ok(chatters) = source().await {
                let active: Vec<Chatter> = chatters
                    .into_iter()
                    .filter(|c| c.id != broadcaster_id && c.login.to_ascii_lowercase() != bot)
                    .collect();
                let ids: HashSet<String> = active.iter().map(|c| c.id.clone()).collect();
                tracker.set(ids);
                if let Ok(mut tx) = pool.begin_with("BEGIN IMMEDIATE").await {
                    let at = suit_core::now_millis();
                    for c in &active {
                        let _ = suit_economy::upsert_viewer(
                            &mut tx,
                            &suit_economy::ViewerInput {
                                twitch_user_id: &c.id,
                                login: &c.login,
                                display_name: &c.display_name,
                                is_follower: None,
                            },
                            at,
                        )
                        .await;
                    }
                    let _ = tx.commit().await;
                }
            }
        } else {
            tracker.clear();
        }
        tokio::select! {
            _ = stop.wait_for(|b| *b) => {
                tracker.clear();
                return;
            }
            changed = live.changed() => {
                if changed.is_err() {
                    tracker.clear();
                    return;
                }
            }
            _ = tokio::time::sleep(every) => {}
        }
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

    type Hook = Box<dyn FnOnce() -> BoxFuture<()> + Send>;

    /// The fake Twitch: the chatter list, what the roster sync does, and
    /// something to do while the chatters are being fetched.
    #[derive(Default)]
    struct Script {
        chatters: Vec<Chatter>,
        fail: bool,
        roster_fail: bool,
        /// `(twitch id, follower)` the next roster syncs write.
        roster: Vec<(String, bool)>,
        syncs: usize,
        scans: usize,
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
        let roster: RosterSync = {
            let (script, pool) = (script.clone(), pool.clone());
            Arc::new(move || {
                let (rows, fail) = {
                    let mut s = script.lock().unwrap();
                    s.syncs += 1;
                    (s.roster.clone(), s.roster_fail)
                };
                let pool = pool.clone();
                Box::pin(async move {
                    if fail {
                        return Err(Error::new(suit_core::ErrorCode::Internal, "roster down"));
                    }
                    for (id, follower) in rows {
                        sqlx::query("UPDATE users SET is_follower = ? WHERE twitch_user_id = ?")
                            .bind(follower)
                            .bind(id)
                            .execute(&pool)
                            .await
                            .unwrap();
                    }
                    Ok(())
                })
            })
        };
        let source: ChatterSource = {
            let script = script.clone();
            Arc::new(move || {
                let (list, fail, during) = {
                    let mut s = script.lock().unwrap();
                    s.scans += 1;
                    (s.chatters.clone(), s.fail, s.during.take())
                };
                Box::pin(async move {
                    if let Some(f) = during {
                        f().await;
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
            roster,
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
            self.script.lock().unwrap().during = Some(Box::new(move || {
                f();
                Box::pin(async {})
            }));
        }

        fn during_async(&self, f: impl FnOnce() -> BoxFuture<()> + Send + 'static) {
            self.script.lock().unwrap().during = Some(Box::new(f));
        }

        /// What Twitch reports as followers from the next roster sync on.
        fn roster(&self, rows: &[(&str, bool)]) {
            self.script.lock().unwrap().roster =
                rows.iter().map(|(id, f)| ((*id).to_owned(), *f)).collect();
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

    #[tokio::test]
    async fn the_roster_is_reconciled_before_each_sample() {
        let mut w = world().await;
        // Stored as a follower, but Twitch says they unfollowed while the
        // app was closed: the sync corrects it before anyone is paid.
        let stale = w.viewer("1", true).await;
        // Stored as not following, but Twitch lists them as a follower.
        let missed = w.viewer("2", false).await;
        w.roster(&[("1", false), ("2", true)]);
        w.chat(&["1", "2"]);
        w.gate.open(B - 1_000);
        w.tick_at(B + 1_000).await;
        let out = w.tick_at(B + FIVE + 1_000).await.unwrap();
        assert_eq!((out.credited, out.ineligible), (1, 1));
        assert_eq!(w.qc(stale).await, 0);
        assert_eq!(w.qc(missed).await, 50);
        assert_eq!(w.script.lock().unwrap().syncs, 2, "one sync per sample");
    }

    #[tokio::test]
    async fn a_failed_roster_sync_is_a_gap() {
        let mut w = world().await;
        let u = w.viewer("1", true).await;
        w.chat(&["1"]);
        w.gate.open(B - 1_000);
        w.tick_at(B + 1_000).await;
        w.script.lock().unwrap().roster_fail = true;
        w.now.store(B + FIVE + 1_000, Ordering::SeqCst);
        assert!(w.sampler.tick().await.is_err());
        assert_eq!(
            w.script.lock().unwrap().scans,
            1,
            "no chatter scan without a roster"
        );
        w.script.lock().unwrap().roster_fail = false;
        assert_eq!(
            w.tick_at(B + FIVE + 20_000).await,
            None,
            "a retry is a first sample"
        );
        assert_eq!(w.tick_at(B + 2 * FIVE + 1_000).await.unwrap().qc, 50);
        assert_eq!(w.qc(u).await, 50);
    }

    #[tokio::test]
    async fn the_closing_sample_must_show_a_follower_too() {
        let mut w = world().await;
        let u = w.viewer("1", true).await;
        w.chat(&["1"]);
        w.gate.open(B - 1_000);
        w.tick_at(B + 1_000).await;
        // They unfollow before the closing sample, and a re-follow is being
        // written (uncommitted) while it is taken; it commits before we pay.
        w.roster(&[("1", false)]);
        let pool = w.pool.clone();
        w.during_async(move || {
            Box::pin(async move {
                let mut writer = pool.begin_with("BEGIN IMMEDIATE").await.unwrap();
                sqlx::query("UPDATE users SET is_follower = 1 WHERE twitch_user_id = '1'")
                    .execute(&mut *writer)
                    .await
                    .unwrap();
                tokio::spawn(async move {
                    tokio::time::sleep(Duration::from_millis(300)).await;
                    writer.commit().await.unwrap();
                });
            })
        });
        let out = w.tick_at(B + FIVE + 1_000).await.unwrap();
        assert_eq!((out.credited, out.ineligible), (0, 1));
        assert_eq!(w.qc(u).await, 0);
    }

    #[tokio::test]
    async fn a_clock_that_goes_back_during_a_scan_is_a_gap() {
        let mut w = world().await;
        let u = w.viewer("1", true).await;
        w.chat(&["1"]);
        w.gate.open(B - 1_000);
        w.tick_at(B + 1_000).await;
        // The closing scan starts just after B+5 and "ends" before it: it
        // cannot stand for the end of the interval.
        let now = w.now.clone();
        w.during(move || now.store(B + FIVE - 1_000, Ordering::SeqCst));
        w.now.store(B + FIVE + 1_000, Ordering::SeqCst);
        assert_eq!(w.sampler.tick().await.unwrap(), None);
        assert_eq!(w.qc(u).await, 0);
    }

    #[tokio::test]
    async fn a_boundary_that_is_already_too_old_is_not_scanned() {
        let mut w = world().await;
        w.viewer("1", true).await;
        w.chat(&["1"]);
        w.gate.open(B - 1_000);
        for i in 0..16 {
            assert_eq!(w.tick_at(B + 65_000 + i * 15_000).await, None);
        }
        let counts = {
            let s = w.script.lock().unwrap();
            (s.syncs, s.scans)
        };
        assert_eq!(counts, (0, 0));
        // A valid sample is kept by later ticks at the same boundary.
        w.tick_at(B + FIVE + 1_000).await;
        w.tick_at(B + FIVE + 50_000).await;
        w.tick_at(B + FIVE + 200_000).await;
        assert_eq!(w.script.lock().unwrap().scans, 1);
        assert_eq!(w.tick_at(B + 2 * FIVE + 1_000).await.unwrap().qc, 50);
    }

    #[tokio::test]
    async fn the_roster_keeper_syncs_at_start_on_kick_and_periodically() {
        let count = Arc::new(AtomicI64::new(0));
        let roster: RosterSync = {
            let count = count.clone();
            Arc::new(move || {
                count.fetch_add(1, Ordering::SeqCst);
                Box::pin(async { Err(Error::new(suit_core::ErrorCode::Internal, "down")) })
            })
        };
        let kick = Arc::new(tokio::sync::Notify::new());
        let (stop, stop_rx) = watch::channel(false);
        let task = tokio::spawn(keep_roster(
            roster,
            kick.clone(),
            Duration::from_millis(200),
            stop_rx,
        ));
        tokio::time::sleep(Duration::from_millis(50)).await;
        assert_eq!(
            count.load(Ordering::SeqCst),
            1,
            "at start, and failures do not stop it"
        );
        kick.notify_one();
        tokio::time::sleep(Duration::from_millis(50)).await;
        assert_eq!(count.load(Ordering::SeqCst), 2, "after a fresh connection");
        tokio::time::sleep(Duration::from_millis(250)).await;
        assert_eq!(count.load(Ordering::SeqCst), 3, "periodically");
        stop.send(true).unwrap();
        tokio::time::timeout(Duration::from_secs(1), task)
            .await
            .unwrap()
            .unwrap();
    }

    /// A fake roster with `Roster::apply`'s freshness rule: a snapshot whose
    /// reads started before an already committed one is rejected. The first
    /// call is slow, the second fast, so overlapping calls commit out of order.
    fn racy_roster() -> RosterSync {
        let state = Arc::new(StdMutex::new((0u32, None::<u32>)));
        Arc::new(move || {
            let state = state.clone();
            Box::pin(async move {
                let me = {
                    let mut s = state.lock().unwrap();
                    s.0 += 1;
                    s.0
                };
                let wait = if me == 1 { 50 } else { 0 };
                tokio::time::sleep(Duration::from_millis(wait)).await;
                let mut s = state.lock().unwrap();
                if s.1.is_some_and(|done| done > me) {
                    return Err(Error::new(
                        suit_core::ErrorCode::Conflict,
                        "Outdated Twitch snapshot",
                    ));
                }
                s.1 = Some(me);
                Ok(())
            })
        })
    }

    async fn overlapping(roster: RosterSync) -> (Result<()>, Result<()>) {
        let second = roster.clone();
        tokio::join!(roster(), async move {
            tokio::time::sleep(Duration::from_millis(10)).await;
            second().await
        })
    }

    #[tokio::test]
    async fn overlapping_roster_syncs_take_turns() {
        let (slow, fast) = overlapping(racy_roster()).await;
        assert!(
            fast.is_ok() && slow.is_err(),
            "the fake reproduces the race"
        );
        let (slow, fast) = overlapping(serialize_roster(racy_roster())).await;
        assert!(slow.is_ok() && fast.is_ok(), "{slow:?} {fast:?}");
    }

    #[test]
    fn hype_tracker_activates_overlapping_intervals_and_clears_offline() {
        let tracker = HypeTracker::default();
        assert!(!tracker.active_for(300_000, 600_000));
        tracker.record("ht-1", 400_000, 700_000, false);
        assert!(tracker.active_for(300_000, 600_000));
        assert!(tracker.active_for(600_000, 900_000));
        assert!(!tracker.active_for(900_000, 1_200_000));
        // End clamps the window and cannot be re-extended by a late Progress event
        tracker.record("ht-1", 400_000, 550_000, true);
        tracker.record("ht-1", 400_000, 850_000, false);
        assert!(tracker.active_for(300_000, 600_000));
        assert!(!tracker.active_for(600_000, 900_000));
        tracker.clear();
        assert!(!tracker.active_for(300_000, 600_000));
    }
}
