//! https://dev.twitch.tv/docs/eventsub/handling-websocket-events
use super::{
    Effects, Event, EventSubLink, StreamState, TopicFailure, WatcherHealth, begin_event, process,
    protocol::*,
    stream_end::{StreamEnd, force_remember_verified, remember_verified},
};
use crate::{
    auth::{TokenSource, TwitchAuth},
    helix::{Helix, Stream, valid_id},
    membership::{invalid, invalid_reason, storage},
};
use futures_util::{SinkExt, StreamExt, future::join_all};
use serde_json::Value;
use sqlx::SqlitePool;
use std::time::Duration;
use suit_core::{Error, ErrorCode, Result, now_millis};
use tokio::{
    net::TcpStream,
    sync::watch,
    time::{Instant, sleep, timeout},
};
use tokio_tungstenite::{
    MaybeTlsStream, WebSocketStream, connect_async_with_config,
    tungstenite::{Message, protocol::WebSocketConfig},
};

const URL: &str = "wss://eventsub.wss.twitch.tv/ws";
const LIVE_INTERVAL: Duration = Duration::from_secs(15);
const OFFLINE_INTERVAL: Duration = Duration::from_secs(15);
const GRACE_CHECK_INTERVAL: Duration = Duration::from_secs(10);
const RETRY_INTERVAL: Duration = Duration::from_secs(15);
/// Consecutive offline / transient-error checks required before closing an
/// active live stream (Aaron's amendment 8004034506: ~20–30 s grace window so
/// a transient hiccup never cancels an in-progress minigame).
const OFFLINE_GRACE_CONFIRMATIONS: u8 = 3;
/// Consecutive identical Helix live confirmations required to expire a stale
/// offline/pending veto (`SQP-071`). Single stale reads after `stream.offline`
/// remain rejected; sustained live confirmation from Helix always wins.
const VETO_OVERRIDE_CONFIRMATIONS: u8 = 3;
const LIMIT: usize = 64 * 1024;
type Socket = WebSocketStream<MaybeTlsStream<TcpStream>>;

#[derive(Debug)]
enum Fault {
    Lost,
    Stop(Error),
}
impl From<Error> for Fault {
    fn from(e: Error) -> Self {
        Self::Stop(e)
    }
}
type Link<T> = std::result::Result<T, Fault>;

struct Session {
    socket: Socket,
    id: String,
    idle: Duration,
}

async fn frame(socket: &mut Socket) -> Link<Value> {
    loop {
        match socket.next().await {
            Some(Ok(Message::Ping(_))) => socket.flush().await.map_err(|_| Fault::Lost)?,
            Some(Ok(Message::Pong(_))) => continue,
            Some(Ok(Message::Text(raw))) => return Ok(envelope(&raw, now_millis())?),
            Some(Ok(Message::Close(_))) | Some(Err(_)) | None => return Err(Fault::Lost),
            _ => return Err(invalid().into()),
        }
    }
}

async fn open(url: &str) -> Link<Session> {
    timeout(Duration::from_secs(10), async {
        let config = WebSocketConfig::default()
            .max_message_size(Some(LIMIT))
            .max_frame_size(Some(LIMIT));
        let (mut socket, _) = connect_async_with_config(url, Some(config), false)
            .await
            .map_err(|_| Fault::Lost)?;
        let v = frame(&mut socket).await?;
        let session = &v["payload"]["session"];
        if v["metadata"]["message_type"] != "session_welcome" || session["status"] != "connected" {
            return Err(invalid().into());
        }
        let seconds = session["keepalive_timeout_seconds"]
            .as_u64()
            .filter(|n| (10..=600).contains(n))
            .ok_or_else(invalid)?;
        Ok(Session {
            socket,
            id: opaque(&session["id"])?.into(),
            idle: Duration::from_secs(seconds + 2),
        })
    })
    .await
    .map_err(|_| Fault::Lost)?
}

pub(super) fn reconnect_url(raw: &str) -> Result<&str> {
    if raw.len() > 4096 || raw.contains(['#', '\\']) || !raw.bytes().all(|b| b.is_ascii_graphic()) {
        return Err(invalid());
    }
    // Pass the exact URL through. No alternate authority, port, userinfo,
    // fragments, redirects or OAuth headers.
    let rest = raw
        .strip_prefix("wss://eventsub.wss.twitch.tv")
        .ok_or_else(invalid)?;
    if !matches!(rest.split('?').next(), Some("" | "/" | "/ws")) || !rest.contains('?') {
        return Err(invalid());
    }
    Ok(raw)
}

fn http_status(e: &Error) -> Option<u16> {
    e.details
        .as_ref()
        .and_then(|d| d["status"].as_u64())
        .and_then(|s| u16::try_from(s).ok())
}

fn is_fatal_auth_error(e: &Error) -> bool {
    if e.code == ErrorCode::Conflict {
        return true;
    }
    let Some(d) = &e.details else {
        return false;
    };
    matches!(d["status"].as_u64(), Some(401))
        || matches!(
            d["twitchAuth"].as_str(),
            Some("UNAUTHORIZED" | "DENIED" | "DISCONNECTED")
        )
}

fn same_error(a: &Option<Error>, b: &Option<Error>) -> bool {
    match (a, b) {
        (None, None) => true,
        (Some(x), Some(y)) => x.code == y.code && x.message == y.message && x.details == y.details,
        _ => false,
    }
}

fn error_reason(e: &Error) -> Option<String> {
    e.details
        .as_ref()
        .and_then(|d| d["reason"].as_str())
        .map(str::to_owned)
}

async fn subscribe(
    h: &Helix<impl TokenSource>,
    channel: &str,
    id: &str,
) -> Result<(Registry, Vec<TopicFailure>)> {
    let outcomes = join_all(TOPICS.iter().map(|&(kind, version)| async move {
        let body = subscription(kind, version, channel, id);
        let outcome = async {
            let response = h
                .request(channel, "eventsub/subscriptions", &[], Some(body.clone()))
                .await?;
            let [s] = response["data"]
                .as_array()
                .ok_or_else(|| invalid_reason("eventsub_data_shape"))?
                .as_slice()
            else {
                return Err(invalid_reason("eventsub_data_shape"));
            };
            check_subscription(s, &body)
        }
        .await;
        (kind, outcome)
    }))
    .await;

    let mut ids = Registry::new();
    let mut failed = Vec::new();
    let mut first_fatal: Option<Error> = None;

    for (kind, outcome) in outcomes {
        match outcome {
            Ok(sub_id) => {
                if ids.insert(sub_id, kind).is_some() {
                    let err = invalid_reason("eventsub_duplicate_id");
                    tracing::warn!(
                        target: "suit::live",
                        topic = kind,
                        code = ?err.code,
                        reason = "eventsub_duplicate_id",
                        "EventSub topic returned duplicate subscription id"
                    );
                    failed.push(TopicFailure {
                        topic: kind,
                        status: None,
                        code: err.code,
                        reason: Some("eventsub_duplicate_id".into()),
                    });
                }
            }
            Err(err) => {
                let status = http_status(&err);
                let reason = error_reason(&err);
                if first_fatal.is_none() && is_fatal_auth_error(&err) {
                    first_fatal = Some(err.clone());
                }
                tracing::warn!(
                    target: "suit::live",
                    topic = kind,
                    status = ?status,
                    code = ?err.code,
                    reason = ?reason,
                    "EventSub topic subscription failed; continuing"
                );
                failed.push(TopicFailure {
                    topic: kind,
                    status,
                    code: err.code,
                    reason,
                });
            }
        }
    }

    if ids.is_empty()
        && let Some(fatal) = first_fatal
    {
        return Err(fatal);
    }
    Ok((ids, failed))
}

/// Helix can briefly lag behind stream.online. Keep servicing the socket
/// between probes so an offline event cancels the outstanding check.
struct OnlineProbe {
    id: String,
    started_at: suit_core::Millis,
    retries: usize,
}

/// Tracks consecutive Helix live confirmations while a stale offline/pending
/// veto is blocking the stream, so sustained Helix proof expires the veto.
struct VetoedLive {
    id: String,
    started_at: suit_core::Millis,
    confirmations: u8,
}

struct Worker<'a, E: Effects> {
    channel: &'a str,
    helix: &'a Helix<TwitchAuth>,
    stream: StreamState,
    end: Option<StreamEnd>,
    pending_end: Option<StreamEnd>,
    last_closed_start: Option<suit_core::Millis>,
    probe: Option<OnlineProbe>,
    vetoed: Option<VetoedLive>,
    offline_grace: u8,
    offline_strikes: u8,
    health: WatcherHealth,
    next_check: Option<Instant>,
    pool: &'a SqlitePool,
    effects: &'a mut E,
    stop: watch::Receiver<bool>,
}
impl<E: Effects> Drop for Worker<'_, E> {
    fn drop(&mut self) {
        // Also runs when the host aborts the task or drops the future.
        self.publish(StreamState::Unknown);
    }
}

impl<'a, E: Effects> Worker<'a, E> {
    fn new(
        h: &'a Helix<TwitchAuth>,
        channel: &'a str,
        pool: &'a SqlitePool,
        effects: &'a mut E,
        stop: watch::Receiver<bool>,
    ) -> Self {
        Self {
            helix: h,
            stream: StreamState::Unknown,
            end: None,
            pending_end: None,
            last_closed_start: None,
            probe: None,
            vetoed: None,
            offline_grace: OFFLINE_GRACE_CONFIRMATIONS,
            offline_strikes: 0,
            health: WatcherHealth::default(),
            next_check: None,
            channel,
            pool,
            effects,
            stop,
        }
    }

    #[cfg(test)]
    fn without_offline_grace(mut self) -> Self {
        self.offline_grace = 1;
        self
    }

    fn set_eventsub_health(&mut self, eventsub: EventSubLink, failed_topics: Vec<TopicFailure>) {
        if self.health.eventsub != eventsub || self.health.failed_topics != failed_topics {
            self.health.eventsub = eventsub;
            self.health.failed_topics = failed_topics;
            self.effects.watcher_health(self.health.clone());
        }
    }

    fn set_last_error(&mut self, error: Option<Error>) {
        if !same_error(&self.health.last_error, &error) {
            self.health.last_error = error;
            self.effects.watcher_health(self.health.clone());
        }
    }

    fn can_open(&self, id: &str, started_at: suit_core::Millis) -> bool {
        self.last_closed_start.is_none_or(|t| started_at > t)
            && self
                .end
                .as_ref()
                .is_none_or(|end| end.allows(id, started_at))
    }

    fn publish(&mut self, next: StreamState) {
        if self.stream != next {
            // SQP-072: every watcher transition, before the host sees it.
            let state = match &next {
                StreamState::Unknown => "unknown",
                StreamState::Offline => "offline",
                StreamState::Live { .. } => "live",
            };
            tracing::info!(target: "suit::live", state, "stream watcher state changed");
            self.stream = next.clone();
            self.effects.stream_state(next);
        }
    }

    /// On setup or handover, even a matching stream starts a new interval.
    async fn refresh(&mut self) -> Result<()> {
        self.publish(StreamState::Unknown);
        self.check_helix_now().await
    }

    /// Queries Helix `/streams` once without tearing down an already-open live
    /// interval (used by the decoupled Helix fallback when EventSub WS is down).
    async fn check_helix_now(&mut self) -> Result<()> {
        let result = tokio::select! {
            biased;
            _ = self.stop.wait_for(|b| *b) => return Ok(()),
            result = self.helix.stream_status(self.channel) => result,
        };
        self.observe(result).await
    }

    /// Polls Helix on schedule until `until` (or stop) while EventSub WS is
    /// unavailable, so live detection remains fully decoupled from EventSub.
    async fn poll_helix_until(&mut self, until: Instant) -> Result<()> {
        loop {
            let now = Instant::now();
            if now >= until {
                return Ok(());
            }
            let next_poll = self.next_check.unwrap_or(until);
            let wake = next_poll.min(until);
            let mut stop = self.stop.clone();
            tokio::select! {
                _ = async { let _ = stop.wait_for(|b| *b).await; } => return Ok(()),
                _ = tokio::time::sleep_until(wake) => {}
            }
            if *self.stop.borrow() || self.stop.has_changed().is_err() {
                return Ok(());
            }
            if self.next_check.is_some_and(|d| Instant::now() >= d) {
                self.check_helix_now().await?;
            }
        }
    }

    async fn observe(&mut self, result: Result<Option<Stream>>) -> Result<()> {
        self.next_check = None;
        // SQP-072: the result of every Helix live check.
        match &result {
            Ok(Some(s)) => tracing::info!(
                target: "suit::live",
                source = "helix",
                stream_id = %s.id,
                started_at = s.started_at,
                viewers = s.viewers,
                strikes = self.offline_strikes,
                "Helix check: live"
            ),
            Ok(None) => tracing::info!(
                target: "suit::live",
                source = "helix",
                strikes = self.offline_strikes,
                "Helix check: offline"
            ),
            Err(e) => tracing::warn!(
                target: "suit::live",
                source = "helix",
                code = ?e.code,
                details = ?e.details,
                strikes = self.offline_strikes,
                "Helix check failed"
            ),
        }
        let current = match result {
            Ok(current) => {
                self.set_last_error(None);
                current
            }
            Err(e) => {
                self.set_last_error(Some(e.clone()));
                let transient = e.details.as_ref().is_some_and(|d| {
                    d["helix"] == "NETWORK"
                        || d["twitchAuth"] == "NETWORK"
                        || matches!(d["status"].as_u64(), Some(408 | 429 | 500..=599))
                });
                if !transient {
                    self.offline_strikes = 0;
                    self.pending_end = None;
                    self.publish(StreamState::Unknown);
                    return Err(e);
                }
                let delay = Duration::from_millis(
                    e.details
                        .as_ref()
                        .and_then(|d| d["retryAfterMs"].as_u64())
                        .unwrap_or(0),
                );
                if matches!(self.stream, StreamState::Live { .. }) {
                    self.offline_strikes = self.offline_strikes.saturating_add(1);
                    if self.offline_strikes < self.offline_grace {
                        tracing::warn!(
                            target: "suit::live",
                            strikes = self.offline_strikes,
                            grace = self.offline_grace,
                            "transient Helix error during live: grace, gate kept open"
                        );
                        // Transient Helix error within grace: keep live open and re-check quickly.
                        self.next_check = Some(Instant::now() + delay.max(GRACE_CHECK_INTERVAL));
                        return Ok(());
                    }
                    self.offline_strikes = 0;
                    self.pending_end = None;
                }
                self.publish(StreamState::Unknown);
                self.next_check = Some(Instant::now() + delay.max(RETRY_INTERVAL));
                return Ok(());
            }
        };
        if let Some(probe) = &mut self.probe
            && current
                .as_ref()
                .is_none_or(|s| s.id != probe.id || s.started_at != probe.started_at)
        {
            // Keep the socket and end watermark even during prolonged lag.
            let delay = [1, 3, 5]
                .get(probe.retries)
                .copied()
                .map(Duration::from_secs)
                .unwrap_or(RETRY_INTERVAL);
            probe.retries = probe.retries.saturating_add(1);
            self.next_check = Some(Instant::now() + delay);
            return Ok(());
        }
        self.probe = None;
        if let StreamState::Live { id, started_at, .. } = &self.stream {
            if current
                .as_ref()
                .is_some_and(|s| s.id == *id && s.started_at == *started_at)
            {
                // Healthy periodic read (or recovery within grace): preserve verified_at
                // and host generation so active minigames continue uninterrupted.
                self.offline_strikes = 0;
                self.pending_end = None;
                self.vetoed = None;
                self.next_check = Some(Instant::now() + LIVE_INTERVAL);
                return Ok(());
            }
            if current.is_none() {
                self.offline_strikes = self.offline_strikes.saturating_add(1);
                if self.offline_strikes < self.offline_grace {
                    tracing::warn!(
                        target: "suit::live",
                        strikes = self.offline_strikes,
                        grace = self.offline_grace,
                        "Helix reports offline during live: grace, gate kept open"
                    );
                    // Transient offline inside grace: keep LiveGate open and re-check in 10 s.
                    self.next_check = Some(Instant::now() + GRACE_CHECK_INTERVAL);
                    return Ok(());
                }
            }
            // Sustained offline (grace exhausted) or a different stream identity:
            // close the old observation now.
            self.offline_strikes = 0;
            if let Some(end) = self.pending_end.take() {
                self.end = Some(end);
            }
            self.last_closed_start = Some(*started_at);
            self.vetoed = None;
            self.publish(StreamState::Offline);
            if let Some(s) = current {
                if self.can_open(&s.id, s.started_at) {
                    self.probe = Some(OnlineProbe {
                        id: s.id,
                        started_at: s.started_at,
                        retries: 0,
                    });
                } else {
                    self.vetoed = Some(VetoedLive {
                        id: s.id,
                        started_at: s.started_at,
                        confirmations: 1,
                    });
                }
                self.next_check = Some(Instant::now() + RETRY_INTERVAL);
            } else {
                self.next_check = Some(Instant::now() + OFFLINE_INTERVAL);
            }
            return Ok(());
        }
        match current {
            None => {
                self.vetoed = None;
                self.publish(StreamState::Offline);
                self.next_check = Some(Instant::now() + OFFLINE_INTERVAL);
            }
            Some(s) => {
                if self.can_open(&s.id, s.started_at) {
                    // Store each verified identity before exposing it to the host.
                    // An unchanged periodic sample takes the early return above.
                    let mut tx =
                        begin_event(self.pool, self.channel, self.helix.environment()).await?;
                    if remember_verified(&mut tx, &s.id, s.started_at).await? {
                        tx.commit().await.map_err(storage)?;
                        self.vetoed = None;
                        if *self.stop.borrow() || self.stop.has_changed().is_err() {
                            return Ok(());
                        }
                        self.publish(StreamState::Live {
                            id: s.id,
                            started_at: s.started_at,
                            verified_at: now_millis(),
                        });
                        self.next_check = Some(Instant::now() + LIVE_INTERVAL);
                        return Ok(());
                    }
                    tx.rollback().await.map_err(storage)?;
                }
                // Vetoed by a prior stream.offline or pending watermark: reject initial
                // stale reads, but if Helix repeatedly confirms the exact same live
                // stream, expire the veto and let Helix win (`SQP-071`).
                let confirmations = match &mut self.vetoed {
                    Some(v) if v.id == s.id && v.started_at == s.started_at => {
                        v.confirmations = v.confirmations.saturating_add(1);
                        v.confirmations
                    }
                    slot => {
                        *slot = Some(VetoedLive {
                            id: s.id.clone(),
                            started_at: s.started_at,
                            confirmations: 1,
                        });
                        1
                    }
                };
                tracing::warn!(
                    target: "suit::live",
                    source = "helix",
                    confirmations,
                    needed = VETO_OVERRIDE_CONFIRMATIONS,
                    "live stream vetoed by an earlier stream.offline (can_open)"
                );
                if confirmations >= VETO_OVERRIDE_CONFIRMATIONS {
                    let mut tx =
                        begin_event(self.pool, self.channel, self.helix.environment()).await?;
                    force_remember_verified(&mut tx, &s.id, s.started_at).await?;
                    tx.commit().await.map_err(storage)?;
                    self.end = None;
                    self.last_closed_start = None;
                    self.vetoed = None;
                    if *self.stop.borrow() || self.stop.has_changed().is_err() {
                        return Ok(());
                    }
                    self.publish(StreamState::Live {
                        id: s.id,
                        started_at: s.started_at,
                        verified_at: now_millis(),
                    });
                    self.next_check = Some(Instant::now() + LIVE_INTERVAL);
                } else {
                    self.publish(StreamState::Offline);
                    self.next_check = Some(Instant::now() + RETRY_INTERVAL);
                }
            }
        }
        Ok(())
    }

    async fn dispatch(&mut self, v: Value, session: &str, ids: &Registry) -> Result<()> {
        if v["metadata"]["message_type"] == "session_keepalive" {
            return Ok(());
        }
        let event = notification(&v, self.channel, session, ids, now_millis())?;
        // A stop takes effect even while SQLite is busy. An old end from
        // before the current stream started cannot close the newer stream.
        let mut end = (matches!(event.payload, Event::StreamOffline)
            && self
                .end
                .as_ref()
                .is_none_or(|end| end.superseded_by(&event)))
        .then(|| StreamEnd::new(&event));
        let closing = end.is_some()
            && self
                .probe
                .as_ref()
                .is_none_or(|p| event.sent_at >= p.started_at)
            && !matches!(&self.stream, StreamState::Live { started_at, .. } if event.sent_at < *started_at);
        let deferred_grace =
            closing && self.offline_grace > 1 && matches!(self.stream, StreamState::Live { .. });
        if closing {
            tracing::info!(
                target: "suit::live",
                source = "eventsub",
                deferred = deferred_grace,
                "stream.offline notice closes the observation"
            );
            self.probe = None;
            if deferred_grace {
                // Transient offline grace: do not cancel active minigames on a single
                // EventSub stream.offline notice; confirm with Helix before closing.
                self.offline_strikes = self.offline_strikes.max(1);
                self.next_check = Some(Instant::now() + GRACE_CHECK_INTERVAL);
            } else {
                self.offline_strikes = 0;
                self.pending_end = None;
                // Reconcile once even if the replacement's online notice was missed.
                self.next_check = Some(Instant::now() + RETRY_INTERVAL);
                self.publish(StreamState::Offline);
            }
        }
        let promotion = match &event.payload {
            Event::StreamOnline { id, started_at }
                if self.can_open(id, *started_at)
                    && self
                        .probe
                        .as_ref()
                        .is_none_or(|p| *started_at > p.started_at)
                    && !matches!(&self.stream, StreamState::Live { id: current, started_at: since, .. }
                        if current == id || since > started_at) =>
            {
                Some((id.clone(), *started_at))
            }
            _ => None,
        };
        let fresh = process(
            self.pool,
            self.channel,
            self.helix.environment(),
            &event,
            self.effects,
            end.as_mut(),
        )
        .await?;
        if fresh && end.is_some() {
            if deferred_grace {
                self.pending_end = end;
            } else {
                self.end = end;
            }
        }
        if fresh && let Some((id, started_at)) = promotion {
            self.probe = Some(OnlineProbe {
                id,
                started_at,
                retries: 0,
            });
            self.refresh().await?;
        }
        Ok(())
    }

    /// Keep processing the old socket until the replacement welcome. Twitch
    /// transfers the subscriptions. Only a fresh connection registers again.
    async fn transfer(
        &mut self,
        old: &mut Session,
        ids: &Registry,
        next: impl Future<Output = Link<Session>>,
    ) -> Link<Option<Session>> {
        tokio::pin!(next);
        let mut alive = true;
        loop {
            let item = tokio::select! {
                _=self.stop.wait_for(|b|*b)=>return Ok(None),
                new=&mut next=>return new.map(Some),
                value=frame(&mut old.socket),if alive=>value,
            };
            match item {
                Err(Fault::Lost) => {
                    self.publish(StreamState::Unknown);
                    alive = false;
                }
                Err(other) => return Err(other),
                Ok(v) => self.dispatch(v, &old.id, ids).await?,
            }
        }
    }

    async fn listen(&mut self, mut session: Session, ids: Registry) -> Link<()> {
        let mut stop = self.stop.clone();
        let mut idle = Instant::now() + session.idle;
        loop {
            let deadline = self.next_check;
            let (helix, channel) = (self.helix, self.channel);
            let check = async {
                tokio::time::sleep_until(deadline.unwrap_or_else(Instant::now)).await;
                helix.stream_status(channel).await
            };
            tokio::pin!(check);
            // Keep reading frames while Helix is in flight. A transition
            // invalidates the old read. HTTP traffic never resets socket idle.
            loop {
                let v = tokio::select! {
                    _ = async { let _ = stop.wait_for(|b| *b).await; } => return Ok(()),
                    _ = tokio::time::sleep_until(idle) => return Err(Fault::Lost),
                    item = frame(&mut session.socket) => item?,
                    result = &mut check, if deadline.is_some() => {
                        self.observe(result).await?;
                        break;
                    }
                };
                if v["metadata"]["message_type"] == "session_reconnect" {
                    let info = &v["payload"]["session"];
                    if info["status"] != "reconnecting" || info["id"] != session.id {
                        return Err(invalid().into());
                    }
                    let url = reconnect_url(info["reconnect_url"].as_str().ok_or_else(invalid)?)?;
                    let Some(next) = self.transfer(&mut session, &ids, open(url)).await? else {
                        return Ok(());
                    };
                    session = next;
                    idle = Instant::now() + session.idle;
                    if self.offline_grace > 1 && matches!(self.stream, StreamState::Live { .. }) {
                        self.check_helix_now().await?;
                    } else {
                        self.refresh().await?;
                    }
                    break;
                }
                idle = Instant::now() + session.idle;
                self.dispatch(v, &session.id, &ids).await?;
                if self.next_check != deadline {
                    break;
                }
            }
        }
    }
}

/// Run until the stop sender closes or sends true. Lost connections retry
/// with 1–60 second backoff. Invalid credentials, setup, revocation, protocol
/// or effect errors return to the host so a missed event is never hidden.
pub async fn run(
    h: &Helix<TwitchAuth>,
    channel: &str,
    pool: &SqlitePool,
    effects: &mut impl Effects,
    stop: watch::Receiver<bool>,
) -> Result<()> {
    supervise(h, channel, pool, effects, stop, URL).await
}

async fn supervise(
    h: &Helix<TwitchAuth>,
    channel: &str,
    pool: &SqlitePool,
    effects: &mut impl Effects,
    stop: watch::Receiver<bool>,
    url: &str,
) -> Result<()> {
    supervise_with_grace(
        h,
        channel,
        pool,
        effects,
        stop,
        url,
        OFFLINE_GRACE_CONFIRMATIONS,
    )
    .await
}

async fn supervise_with_grace(
    h: &Helix<TwitchAuth>,
    channel: &str,
    pool: &SqlitePool,
    effects: &mut impl Effects,
    stop: watch::Receiver<bool>,
    url: &str,
    offline_grace: u8,
) -> Result<()> {
    effects.stream_state(StreamState::Unknown);
    if !valid_id(channel) {
        return Err(Error::new(ErrorCode::InvalidArgument, "Invalid channel"));
    }
    let mut worker = Worker::new(h, channel, pool, effects, stop);
    worker.offline_grace = offline_grace.max(1);
    // A profile database is bound to one broadcaster. Read only after
    // validating that binding, before opening the first subscription.
    let mut delay = 1;
    loop {
        let started = Instant::now();
        let preflight = async {
            h.verified_channel(channel).await?;
            let mut tx = begin_event(pool, channel, h.environment()).await?;
            if worker.end.is_none() {
                worker.end = StreamEnd::load(&mut tx).await?;
            }
            tx.rollback().await.map_err(storage)?;
            Ok::<_, Error>(())
        };
        let preflight_result = tokio::select! {
            _ = worker.stop.wait_for(|b| *b) => return Ok(()),
            r = preflight => r,
        };
        if let Err(e) = preflight_result {
            worker.set_last_error(Some(e.clone()));
            return Err(e);
        }

        let setup = async {
            let session = open(url).await?;
            let (ids, failed_topics) = subscribe(h, channel, &session.id).await?;
            Ok::<_, Fault>((session, ids, failed_topics))
        };
        let attempt = tokio::select! {
            _ = worker.stop.wait_for(|b| *b) => return Ok(()),
            r = setup => r,
        };
        match attempt {
            Ok((session, ids, failed_topics)) => {
                let link = if failed_topics.is_empty() {
                    EventSubLink::Connected
                } else {
                    EventSubLink::Degraded
                };
                worker.set_eventsub_health(link, failed_topics);
                if worker.offline_grace > 1 && matches!(worker.stream, StreamState::Live { .. }) {
                    worker.check_helix_now().await?;
                } else {
                    worker.refresh().await?;
                }
                if *worker.stop.borrow() || worker.stop.has_changed().is_err() {
                    return Ok(());
                }
                worker.effects.connected();
                match worker.listen(session, ids).await {
                    Ok(()) => return Ok(()),
                    Err(Fault::Stop(e)) => {
                        worker.set_last_error(Some(e.clone()));
                        return Err(e);
                    }
                    Err(Fault::Lost) => {
                        if *worker.stop.borrow() || worker.stop.has_changed().is_err() {
                            return Ok(());
                        }
                        worker.probe = None;
                        worker.set_eventsub_health(EventSubLink::Connecting, Vec::new());
                        if started.elapsed() >= Duration::from_secs(60) {
                            delay = 1;
                        }
                        if worker.offline_grace > 1
                            && matches!(worker.stream, StreamState::Live { .. })
                        {
                            // Keep live open across transient WS reconnect while continuing Helix polling.
                            let retry_at = Instant::now() + Duration::from_secs(delay);
                            worker.poll_helix_until(retry_at).await?;
                            if *worker.stop.borrow() || worker.stop.has_changed().is_err() {
                                return Ok(());
                            }
                            delay = (delay * 2).min(60);
                        } else {
                            worker.publish(StreamState::Unknown);
                            tokio::select! {
                                _ = worker.stop.wait_for(|b| *b) => return Ok(()),
                                _ = sleep(Duration::from_secs(delay)) => {
                                    delay = (delay * 2).min(60);
                                }
                            }
                        }
                    }
                }
            }
            Err(Fault::Stop(e)) => {
                worker.set_last_error(Some(e.clone()));
                return Err(e);
            }
            Err(Fault::Lost) => {
                // EventSub WebSocket is unreachable: decouple live detection and
                // poll Helix directly while backing off before the next WS retry.
                worker.probe = None;
                worker.set_eventsub_health(EventSubLink::Unavailable, Vec::new());
                worker.check_helix_now().await?;
                if *worker.stop.borrow() || worker.stop.has_changed().is_err() {
                    return Ok(());
                }
                worker.effects.connected();
                let retry_at = Instant::now() + Duration::from_secs(delay);
                worker.poll_helix_until(retry_at).await?;
                if *worker.stop.borrow() || worker.stop.has_changed().is_err() {
                    return Ok(());
                }
                delay = (delay * 2).min(60);
            }
        }
    }
}

#[cfg(test)]
#[path = "socket_tests.rs"]
mod tests;
