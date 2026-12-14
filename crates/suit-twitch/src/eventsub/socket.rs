//! https://dev.twitch.tv/docs/eventsub/handling-websocket-events
use super::{Effects, begin_event, process, protocol::*};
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

struct Worker<'a, E> {
    channel: &'a str,
    environment: suit_core::DataEnvironment,
    pool: &'a SqlitePool,
    effects: &'a mut E,
    stop: watch::Receiver<bool>,
}
impl<E: Effects> Worker<'_, E> {
    async fn dispatch(&mut self, v: Value, session: &str, ids: &Registry) -> Result<()> {
        if v["metadata"]["message_type"] == "session_keepalive" {
            return Ok(());
        }
        let event = notification(&v, self.channel, session, ids, now_millis())?;
        process(
            self.pool,
            self.channel,
            self.environment,
            &event,
            self.effects,
        )
        .await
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
                Err(Fault::Lost) => alive = false,
                Err(other) => return Err(other),
                Ok(v) => self.dispatch(v, &old.id, ids).await?,
            }
        }
    }

    async fn listen(&mut self, mut session: Session, ids: Registry) -> Link<()> {
        loop {
            let v = tokio::select! {
                _=self.stop.wait_for(|b|*b)=>return Ok(()),
                item=timeout(session.idle,frame(&mut session.socket))=>item.map_err(|_|Fault::Lost)??,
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
    if !valid_id(channel) {
        return Err(Error::new(ErrorCode::InvalidArgument, "Invalid channel"));
    }
    let mut worker = Worker {
        environment: h.environment(),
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
                worker.effects.connected();
                worker.listen(session, ids).await
            }
            Err(e) => Err(e),
        };
        match result {
            Ok(()) => return Ok(()),
            Err(Fault::Stop(e)) => return Err(e),
            Err(Fault::Lost) => {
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
