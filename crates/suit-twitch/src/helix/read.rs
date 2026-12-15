//! Broadcaster-only Helix reads. No stream status prerequisite for roster sync.
use super::{Helix, TokenSource, limits::Limits, valid_id};
use crate::membership::{
    Member, Roster, Tier, User, begin, invalid, storage, timestamp, valid_login,
};
use reqwest::{StatusCode, header};
use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::SqlitePool;
use std::{collections::HashSet, time::Duration};
use suit_core::{Error, ErrorCode, Ingress, Millis, Result, now_millis};
use tokio::time::{Instant, timeout};

#[derive(Debug, PartialEq, Eq)]
pub struct Stream {
    pub id: String,
    pub started_at: Millis,
    pub viewers: u32,
}

#[derive(Debug, PartialEq, Eq)]
pub struct SyncSummary {
    pub broadcaster_id: String,
    pub total: usize,
}

/// Private presence input. The host must check the profile, channel and
/// uninterrupted live interval before applying any earning policy.
#[derive(Debug, PartialEq, Eq)]
pub struct Chatters {
    pub environment: suit_core::DataEnvironment,
    pub broadcaster_id: String,
    pub users: Vec<User>,
}

#[derive(Clone, Copy)]
enum Listing {
    Roster(Roster),
    Chatters,
}

#[derive(Deserialize)]
struct Page {
    data: Vec<Value>,
    pagination: Pagination,
    total: usize,
}
#[derive(Deserialize)]
struct Pagination {
    cursor: Option<String>,
}

fn argument() -> Error {
    Error::new(ErrorCode::InvalidArgument, "Invalid Twitch query")
}
fn limited(d: Duration) -> Error {
    Error::internal("Twitch rate limit")
        .with_details(json!({"status":429,"retryAfterMs":d.as_millis()}))
}
fn single(mut v: Value) -> Result<Option<Value>> {
    let a = v["data"].as_array_mut().ok_or_else(invalid)?;
    if a.len() > 1 {
        return Err(invalid());
    }
    Ok(a.pop())
}

impl<T: TokenSource> Helix<T> {
    pub(crate) async fn verified_channel(&self, channel: &str) -> Result<crate::auth::SecretToken> {
        let token = self.tokens.broadcaster_token().await?;
        if token.identity().user_id != channel {
            return Err(Error::new(ErrorCode::Conflict, "Wrong Twitch broadcaster"));
        }
        Ok(token)
    }

    /// Only fixed paths from the Twitch backend. Never include a response
    /// body, headers, cursor, or a request URL in a returned error.
    pub(crate) async fn request(
        &self,
        channel: &str,
        path: &'static str,
        query: &[(&str, &str)],
        post: Option<Value>,
    ) -> Result<Value> {
        if !valid_id(channel) {
            return Err(argument());
        }
        if let Some(deadline) = *self.broadcaster_backoff.lock().await
            && deadline > Instant::now()
        {
            return Err(limited(deadline.saturating_duration_since(Instant::now())));
        }
        let token = self.verified_channel(channel).await?;
        #[cfg(not(test))]
        let base = "https://api.twitch.tv/helix";
        #[cfg(test)]
        let base = &self.mock_base;
        let url = format!("{base}/{path}");
        let (req, expected) = match post {
            None => (self.client.get(url).query(query), StatusCode::OK),
            Some(body) => (
                self.client
                    .post(url)
                    .header(header::CONTENT_TYPE, "application/json")
                    .body(body.to_string()),
                StatusCode::ACCEPTED,
            ),
        };
        let network =
            || Error::internal("Twitch request failed").with_details(json!({"helix":"NETWORK"}));
        let mut res = req
            .header("Client-Id", &self.client_id)
            .bearer_auth(token.bearer())
            .send()
            .await
            .map_err(|_| network())?;
        if res.status() != expected {
            match res.status() {
                StatusCode::UNAUTHORIZED => self.tokens.invalidate(token).await?,
                StatusCode::TOO_MANY_REQUESTS => {
                    let now = Instant::now();
                    let delay = Limits::default().backoff(res.headers(), now);
                    let mut gate = self.broadcaster_backoff.lock().await;
                    *gate = (*gate).max(Some(now + delay));
                    return Err(limited(delay));
                }
                _ => (),
            }
            return Err(network().with_details(json!({"status":res.status().as_u16()})));
        }
        let mut bytes = Vec::new();
        while let Some(chunk) = res.chunk().await.map_err(|_| network())? {
            if bytes.len() + chunk.len() > 512 * 1024 {
                return Err(invalid());
            }
            bytes.extend_from_slice(&chunk);
        }
        serde_json::from_slice(&bytes).map_err(|_| invalid())
    }

    pub async fn get_user(&self, channel: &str, id: &str) -> Result<Option<User>> {
        if !valid_id(id) {
            return Err(argument());
        }
        self.lookup(channel, "id", id).await
    }

    pub async fn get_user_by_login(&self, channel: &str, login: &str) -> Result<Option<User>> {
        if !valid_login(login) {
            return Err(argument());
        }
        self.lookup(channel, "login", login).await
    }

    async fn lookup(&self, channel: &str, key: &str, want: &str) -> Result<Option<User>> {
        single(self.request(channel, "users", &[(key, want)], None).await?)?
            .map(|v| {
                if v[key] != want {
                    return Err(invalid());
                }
                serde_json::from_value::<User>(v)
                    .map_err(|_| invalid())?
                    .checked()
            })
            .transpose()
    }

    /// An empty, successful result is offline. Transport failures remain errors.
    pub async fn stream_status(&self, channel: &str) -> Result<Option<Stream>> {
        let query = [("user_id", channel), ("type", "live"), ("first", "1")];
        single(self.request(channel, "streams", &query, None).await?)?
            .map(|v| {
                if v["user_id"] != channel || v["type"] != "live" {
                    return Err(invalid());
                }
                let started_at = timestamp(v["started_at"].as_str().ok_or_else(invalid)?)?;
                if started_at > now_millis() {
                    return Err(invalid());
                }
                Ok(Stream {
                    id: v["id"]
                        .as_str()
                        .filter(|id| valid_id(id))
                        .ok_or_else(invalid)?
                        .into(),
                    viewers: serde_json::from_value(v["viewer_count"].clone())
                        .map_err(|_| invalid())?,
                    started_at,
                })
            })
            .transpose()
    }
}

// Persistent operations require a profile bound to the OAuth vault.
impl Helix<crate::auth::TwitchAuth> {
    pub(crate) fn environment(&self) -> suit_core::DataEnvironment {
        self.tokens.environment()
    }

    /// One complete GET /chat/chatters scan with the broadcaster as moderator.
    /// No partial scan, viewer count estimate or cached data is returned on error.
    pub async fn chatters(&self, channel: &str) -> Result<Ingress<Chatters>> {
        let start = now_millis();
        let rows = self.snapshot(channel, Listing::Chatters).await?;
        Ok(Ingress {
            event_id: uuid::Uuid::new_v4().to_string(),
            kind: "helix.chatters".into(),
            twitch_user_id: None,
            sent_at: start,
            received_at: now_millis(),
            payload: Chatters {
                environment: self.environment(),
                broadcaster_id: channel.into(),
                users: rows.into_iter().map(|m| m.user).collect(),
            },
        })
    }

    pub async fn sync_followers(
        &self,
        channel: &str,
        pool: &SqlitePool,
    ) -> Result<Ingress<SyncSummary>> {
        self.sync(channel, pool, Roster::Followers).await
    }

    pub async fn sync_subscribers(
        &self,
        channel: &str,
        pool: &SqlitePool,
    ) -> Result<Ingress<SyncSummary>> {
        self.sync(channel, pool, Roster::Subscribers).await
    }

    async fn sync(
        &self,
        channel: &str,
        pool: &SqlitePool,
        roster: Roster,
    ) -> Result<Ingress<SyncSummary>> {
        // Reject crossed profiles before fetching private data. Recheck under
        // the write lock after pagination without holding it during network I/O.
        begin(pool, channel, self.environment())
            .await?
            .rollback()
            .await
            .map_err(storage)?;
        let start = now_millis();
        let rows = self.snapshot(channel, Listing::Roster(roster)).await?;
        let mut tx = begin(pool, channel, self.environment()).await?;
        roster.apply(&mut tx, &rows, start, true).await?;
        tx.commit().await.map_err(storage)?;
        Ok(Ingress {
            event_id: uuid::Uuid::new_v4().to_string(),
            kind: match roster {
                Roster::Followers => "helix.followers",
                Roster::Subscribers => "helix.subscribers",
            }
            .into(),
            twitch_user_id: None,
            sent_at: start,
            received_at: now_millis(),
            payload: SyncSummary {
                broadcaster_id: channel.to_owned(),
                total: rows.len(),
            },
        })
    }

    async fn snapshot(&self, channel: &str, listing: Listing) -> Result<Vec<Member>> {
        timeout(Duration::from_secs(60), self.pages(channel, listing))
            .await
            .map_err(|_| Error::internal("Twitch snapshot timed out"))?
    }

    async fn pages(&self, channel: &str, listing: Listing) -> Result<Vec<Member>> {
        let (path, first, limit) = match listing {
            Listing::Roster(Roster::Followers) => ("channels/followers", "100", 100),
            Listing::Roster(Roster::Subscribers) => ("subscriptions", "100", 100),
            Listing::Chatters => ("chat/chatters", "1000", 1000),
        };
        let mut after: Option<String> = None;
        let mut expected = None;
        let mut rows = Vec::new();
        let mut ids = HashSet::new();
        let mut cursors = HashSet::new();
        for _ in 0..100 {
            let mut query = vec![("broadcaster_id", channel), ("first", first)];
            if matches!(listing, Listing::Chatters) {
                query.push(("moderator_id", channel));
            }
            if let Some(ref cursor) = after {
                query.push(("after", cursor))
            }
            let page: Page =
                serde_json::from_value(self.request(channel, path, &query, None).await?)
                    .map_err(|_| invalid())?;
            if *expected.get_or_insert(page.total) != page.total
                || page.total > 10_000
                || page.data.len() > limit
                || rows.len() + page.data.len() > page.total
                || (page.data.is_empty() && page.pagination.cursor.is_some())
            {
                return Err(invalid());
            }
            for v in page.data {
                let (tier, gift) = match listing {
                    Listing::Chatters => (None, false),
                    Listing::Roster(Roster::Followers) => {
                        timestamp(v["followed_at"].as_str().ok_or_else(invalid)?)?;
                        (None, false)
                    }
                    Listing::Roster(Roster::Subscribers) => {
                        if v["broadcaster_id"] != channel {
                            return Err(invalid());
                        }
                        (
                            Some(
                                serde_json::from_value::<Tier>(v["tier"].clone())
                                    .map_err(|_| invalid())?,
                            ),
                            v["is_gift"].as_bool().ok_or_else(invalid)?,
                        )
                    }
                };
                if !v["user_id"].is_string()
                    || !v["user_login"].is_string()
                    || !v["user_name"].is_string()
                {
                    return Err(invalid());
                }
                let user = serde_json::from_value::<User>(v)
                    .map_err(|_| invalid())?
                    .checked()?;
                if !ids.insert(user.id.clone()) {
                    return Err(invalid());
                }
                rows.push(Member { user, tier, gift });
            }
            match page.pagination.cursor {
                None if rows.len() == page.total => return Ok(rows),
                Some(c)
                    if (1..=512).contains(&c.len())
                        && c.bytes().all(|b| b.is_ascii_graphic())
                        && cursors.insert(c.clone()) =>
                {
                    after = Some(c)
                }
                _ => return Err(invalid()),
            }
        }
        Err(invalid())
    }
}
