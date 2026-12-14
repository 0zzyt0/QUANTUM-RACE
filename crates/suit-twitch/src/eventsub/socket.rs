//! https://dev.twitch.tv/docs/eventsub/handling-websocket-events
use super::{Effects, Event, StreamState, begin_event, process, protocol::*};
use crate::{
    auth::{TokenSource, TwitchAuth},
    helix::{Helix, valid_id},
    membership::{invalid, storage},
};
use futures_util::{SinkExt, StreamExt, future::try_join_all};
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

async fn subscribe(h: &Helix<impl TokenSource>, channel: &str, id: &str) -> Result<Registry> {
    let entries = try_join_all(TOPICS.iter().map(|&(kind, version)| async move {
        let body = subscription(kind, version, channel, id);
        let response = h
            .request(channel, "eventsub/subscriptions", &[], Some(body.clone()))
            .await?;
        let [s] = response["data"].as_array().ok_or_else(invalid)?.as_slice() else {
            return Err(invalid());
        };
        Ok::<_, Error>((check_subscription(s, &body)?, kind))
    }))
    .await?;
    let ids: Registry = entries.into_iter().collect();
    if ids.len() != TOPICS.len() {
        return Err(invalid());
    }
    Ok(ids)
}

/// Helix can briefly lag behind stream.online. Keep servicing the socket
/// between probes so an offline event cancels the outstanding check.
struct OnlineProbe {
    id: String,
    started_at: suit_core::Millis,
    next: Instant,
    retries: usize,
}

struct Worker<'a, E: Effects> {
    channel: &'a str,
    helix: &'a Helix<TwitchAuth>,
    stream: StreamState,
    ended_through: Option<suit_core::Millis>,
    probe: Option<OnlineProbe>,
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

impl<E: Effects> Worker<'_, E> {
    fn publish(&mut self, next: StreamState) {
        if self.stream != next {
            self.stream = next.clone();
            self.effects.stream_state(next);
        }
    }

    /// Subscribe first so transitions during the Helix request are buffered.
    /// A delayed online notice is only a hint. Never reopen on its own.
    async fn refresh(&mut self) -> Result<()> {
        self.publish(StreamState::Unknown);
        let current = tokio::select! {
            biased;
            _ = self.stop.wait_for(|b| *b) => return Ok(()),
            result = self.helix.stream_status(self.channel) => result?,
        };
        if let Some(probe) = &mut self.probe
            && current.as_ref().is_none_or(|stream| stream.id != probe.id)
        {
            let Some(delay) = [1, 3, 5].get(probe.retries) else {
                return Err(Error::internal(
                    "Twitch stream state could not be confirmed",
                ));
            };
            probe.next = Instant::now() + Duration::from_secs(*delay);
            probe.retries += 1;
            return Ok(());
        }
        self.probe = None;
        let state = match current {
            None => StreamState::Offline,
            Some(stream)
                if self
                    .ended_through
                    .is_some_and(|end| stream.started_at <= end) =>
            {
                return Err(invalid());
            }
            Some(stream) => StreamState::Live {
                id: stream.id,
                started_at: stream.started_at,
                verified_at: now_millis(),
            },
        };
        self.publish(state);
        Ok(())
    }

    async fn dispatch(&mut self, v: Value, session: &str, ids: &Registry) -> Result<()> {
        if v["metadata"]["message_type"] == "session_keepalive" {
            return Ok(());
        }
        let event = notification(&v, self.channel, session, ids, now_millis())?;
        // A stop takes effect even while SQLite is busy. An old end from
        // before the current stream started cannot close the newer stream.
        if matches!(event.payload, Event::StreamOffline)
            && self
                .probe
                .as_ref()
                .is_none_or(|p| event.sent_at >= p.started_at)
            && !matches!(&self.stream, StreamState::Live { started_at, .. } if event.sent_at < *started_at)
        {
            self.ended_through = Some(
                self.ended_through
                    .map_or(event.sent_at, |t| t.max(event.sent_at)),
            );
            self.probe = None;
            self.publish(StreamState::Offline);
        }
        let promotion = match &event.payload {
            Event::StreamOnline { id, started_at }
                if self.ended_through.is_none_or(|end| *started_at > end)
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
        )
        .await?;
        if fresh && let Some((id, started_at)) = promotion {
            self.probe = Some(OnlineProbe {
                id,
                started_at,
                next: Instant::now(),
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
        loop {
            let retry = self.probe.as_ref().map(|probe| probe.next);
            let frame = tokio::select! {
                _ = self.stop.wait_for(|b| *b) => return Ok(()),
                item = timeout(session.idle, frame(&mut session.socket)) => Some(item.map_err(|_|Fault::Lost)??),
                _ = tokio::time::sleep_until(retry.unwrap_or_else(Instant::now)), if retry.is_some() => None,
            };
            let Some(v) = frame else {
                self.refresh().await?;
                continue;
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
                self.refresh().await?;
            } else {
                self.dispatch(v, &session.id, &ids).await?;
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
    effects.stream_state(StreamState::Unknown);
    if !valid_id(channel) {
        return Err(Error::new(ErrorCode::InvalidArgument, "Invalid channel"));
    }
    let mut worker = Worker {
        helix: h,
        stream: StreamState::Unknown,
        ended_through: None,
        probe: None,
        channel,
        pool,
        effects,
        stop,
    };
    let mut delay = 1;
    loop {
        let started = Instant::now();
        let setup = async {
            h.verified_channel(channel).await?;
            // Check the database before creating any live subscriptions.
            begin_event(pool, channel, h.environment())
                .await?
                .rollback()
                .await
                .map_err(storage)?;
            let session = open(url).await?;
            let ids = subscribe(h, channel, &session.id).await?;
            Ok::<_, Fault>((session, ids))
        };
        let attempt = tokio::select! {
            _=worker.stop.wait_for(|b|*b)=>return Ok(()),
            r=setup=>r,
        };
        let result = match attempt {
            Ok((session, ids)) => {
                worker.refresh().await?;
                if *worker.stop.borrow() || worker.stop.has_changed().is_err() {
                    return Ok(());
                }
                worker.effects.connected();
                worker.listen(session, ids).await
            }
            Err(e) => Err(e),
        };
        match result {
            Ok(()) => return Ok(()),
            Err(Fault::Stop(e)) => return Err(e),
            Err(Fault::Lost) => {
                worker.probe = None;
                worker.publish(StreamState::Unknown);
                if started.elapsed() >= Duration::from_secs(60) {
                    delay = 1
                }
                tokio::select! {
                    _=worker.stop.wait_for(|b|*b)=>return Ok(()),
                    _=sleep(Duration::from_secs(delay))=>delay=(delay*2).min(60),
                }
            }
        }
    }
}

#[cfg(test)]
#[path = "socket_tests.rs"]
mod tests;
