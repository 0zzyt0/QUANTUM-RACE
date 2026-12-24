//! Broadcaster-only Helix reads. No stream status prerequisite for roster sync.
use super::{Helix, TokenSource, limits::Limits, valid_id};
use crate::membership::{
    Member, Roster, Tier, User, begin, invalid, invalid_reason, storage, timestamp, valid_login,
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
/// Maximum allowed drift between Twitch's cached `total` counter and the
/// actual paginated roster records (`channels/followers` / `subscriptions`).
/// Tiny rosters (<= 3) require an exact match so half-truncated responses
/// (`total: 2, data: [1]`) still fail; larger real channels tolerate up to 25 %
/// cached drift from banned/deleted accounts or live churn (`SQP-073`).
fn roster_drift_tolerance(total: usize) -> usize {
    if total <= 3 { 0 } else { (total / 4).max(1) }
}

fn roster_total_within_tolerance(rows_len: usize, reported_total: usize) -> bool {
    if reported_total == 0 {
        return rows_len == 0;
    }
    if rows_len == 0 {
        return false;
    }
    let tol = roster_drift_tolerance(reported_total);
    rows_len >= reported_total.saturating_sub(tol)
        && rows_len <= reported_total.saturating_add(tol.max(5))
}

/// Twitch documents `pagination.cursor` as an opaque value to echo back in
/// `after`, with no promise on length or alphabet. `reqwest` percent-encodes
/// it, so its shape is never a safety question: only a runaway size is
/// refused (the response body itself is capped at 512 KiB). SQP-078 replaced
/// the old printable-ASCII/2048-byte filter that rejected live cursors.
const MAX_CURSOR_BYTES: usize = 64 * 1024;

/// Counts only, never the cursor itself: enough for the diagnostic log to
/// say why a cursor was refused or what live cursors look like.
#[derive(Clone, Copy, Default, Debug, PartialEq, Eq)]
struct CursorShape {
    bytes: usize,
    chars: usize,
    whitespace: usize,
    control: usize,
    non_ascii: usize,
}

impl CursorShape {
    fn of(c: &str) -> Self {
        let mut s = Self {
            bytes: c.len(),
            ..Self::default()
        };
        for ch in c.chars() {
            s.chars += 1;
            if ch.is_whitespace() {
                s.whitespace += 1;
            }
            if ch.is_control() {
                s.control += 1;
            }
            if !ch.is_ascii() {
                s.non_ascii += 1;
            }
        }
        s
    }

    fn usable(&self) -> bool {
        self.bytes <= MAX_CURSOR_BYTES
    }

    /// Characters outside printable ASCII: harmless, but worth a log field.
    fn unusual(&self) -> usize {
        self.whitespace.max(self.control).max(self.non_ascii)
    }

    fn widest(self, other: Self) -> Self {
        if other.bytes > self.bytes {
            other
        } else {
            self
        }
    }

    fn details(&self) -> Value {
        json!({
            "cursorBytes": self.bytes,
            "cursorChars": self.chars,
            "cursorWhitespace": self.whitespace,
            "cursorControl": self.control,
            "cursorNonAscii": self.non_ascii,
            "cursorMaxBytes": MAX_CURSOR_BYTES,
        })
    }
}

/// A stalled roster cursor with counts only: no cursor, ids or logins, so the
/// live log can tell a Twitch quirk from a short roster (SQP-076).
fn roster_cursor_rejected(reason: &'static str, pages: usize, rows: usize, total: usize) -> Error {
    with_details(
        invalid_reason(reason),
        json!({"pages": pages, "rows": rows, "total": total}),
    )
}

/// Merges count-only fields into an `invalid_reason` error's details.
fn with_details(mut e: Error, extra: Value) -> Error {
    if let (Some(d), Value::Object(extra)) =
        (e.details.as_mut().and_then(Value::as_object_mut), extra)
    {
        d.extend(extra);
    }
    e
}

/// Rosters sync every few minutes, so their completion is kept in the
/// diagnostic log (INFO) with the cursor shape; frequent chatters polls stay
/// at DEBUG. `trailing` is `Some(repeated)` when a leftover cursor was ignored.
fn snapshot_completed(
    is_roster: bool,
    path: &'static str,
    pages: usize,
    rows: usize,
    total: usize,
    trailing: Option<bool>,
    cursor: CursorShape,
) {
    if !is_roster {
        tracing::debug!(target: "suit::live", path, pages, rows, total, "Helix paginated snapshot completed");
        return;
    }
    tracing::info!(
        target: "suit::live",
        path,
        pages,
        rows,
        total,
        trailing_cursor_ignored = trailing.is_some(),
        trailing_cursor_repeated = trailing.unwrap_or(false),
        cursor_max_bytes = cursor.bytes,
        cursor_unusual_chars = cursor.unusual(),
        "Helix paginated snapshot completed"
    );
}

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
        let (path, first, limit, max_pages, max_total) = match listing {
            Listing::Roster(Roster::Followers) => ("channels/followers", "100", 100, 1000, 100_000),
            Listing::Roster(Roster::Subscribers) => ("subscriptions", "100", 100, 1000, 100_000),
            Listing::Chatters => ("chat/chatters", "1000", 1000, 100, 10_000),
        };
        let is_roster = matches!(listing, Listing::Roster(_));
        let mut after: Option<String> = None;
        let mut initial_total = None;
        let mut rows = Vec::new();
        let mut ids = HashSet::new();
        let mut cursors = HashSet::new();
        let mut widest = CursorShape::default();
        for page_num in 0..max_pages {
            let mut query = vec![("broadcaster_id", channel), ("first", first)];
            if matches!(listing, Listing::Chatters) {
                query.push(("moderator_id", channel));
            }
            if let Some(ref cursor) = after {
                query.push(("after", cursor))
            }
            let page: Page =
                serde_json::from_value(self.request(channel, path, &query, None).await?)
                    .map_err(|_| invalid_reason("roster_page_shape"))?;
            let cursor = page.pagination.cursor.filter(|c| !c.is_empty());
            if let Some(ref c) = cursor {
                widest = widest.widest(CursorShape::of(c));
            }
            let base_total = *initial_total.get_or_insert(page.total);
            if page.total > max_total {
                return Err(invalid_reason("roster_total_limit"));
            }
            if page.data.len() > limit {
                return Err(invalid_reason("roster_page_size"));
            }
            // Rosters tolerate an empty page with a trailing cursor (see the
            // stall handling below); chatters stay strict.
            if !is_roster && page.data.is_empty() && cursor.is_some() {
                return Err(invalid_reason("chatters_empty_page_with_cursor"));
            }
            if is_roster {
                let drift = roster_drift_tolerance(base_total).max(5);
                if page.total.abs_diff(base_total) > drift {
                    return Err(invalid_reason("roster_total_drift"));
                }
                if rows.len() + page.data.len() > page.total.saturating_add(drift) {
                    return Err(invalid_reason("roster_row_overflow"));
                }
            } else if base_total != page.total || rows.len() + page.data.len() > page.total {
                return Err(invalid_reason("chatters_total_mismatch"));
            }
            let rows_before_page = rows.len();
            let mut page_ids = HashSet::with_capacity(page.data.len());
            for v in page.data {
                let (tier, gift) = match listing {
                    Listing::Chatters => (None, false),
                    Listing::Roster(Roster::Followers) => {
                        let followed_at = v["followed_at"]
                            .as_str()
                            .ok_or_else(|| invalid_reason("roster_followed_at"))?;
                        timestamp(followed_at).map_err(|_| invalid_reason("roster_followed_at"))?;
                        (None, false)
                    }
                    Listing::Roster(Roster::Subscribers) => {
                        if v["broadcaster_id"] != channel {
                            return Err(invalid_reason("roster_sub_broadcaster"));
                        }
                        (
                            Some(
                                serde_json::from_value::<Tier>(v["tier"].clone())
                                    .map_err(|_| invalid_reason("roster_sub_tier"))?,
                            ),
                            v["is_gift"]
                                .as_bool()
                                .ok_or_else(|| invalid_reason("roster_sub_gift"))?,
                        )
                    }
                };
                if !v["user_id"].is_string()
                    || !v["user_login"].is_string()
                    || !v["user_name"].is_string()
                {
                    return Err(invalid_reason("roster_user_fields"));
                }
                let user = serde_json::from_value::<User>(v)
                    .map_err(|_| invalid_reason("roster_user_shape"))?
                    .checked()?;
                if !page_ids.insert(user.id.clone()) {
                    return Err(invalid_reason("roster_duplicate_in_page"));
                }
                if !ids.insert(user.id.clone()) {
                    if is_roster {
                        // Live follow/unfollow shifted a record across page boundaries.
                        continue;
                    }
                    return Err(invalid_reason("chatters_duplicate"));
                }
                rows.push(Member { user, tier, gift });
            }
            match cursor {
                None => {
                    let count_ok = if is_roster {
                        roster_total_within_tolerance(rows.len(), page.total)
                    } else {
                        rows.len() == page.total
                    };
                    if count_ok {
                        snapshot_completed(
                            is_roster,
                            path,
                            page_num + 1,
                            rows.len(),
                            page.total,
                            None,
                            widest,
                        );
                        return Ok(rows);
                    }
                    return Err(invalid_reason(if is_roster {
                        "roster_truncated"
                    } else {
                        "chatters_truncated"
                    }));
                }
                Some(c) if !CursorShape::of(&c).usable() => {
                    let e = with_details(
                        invalid_reason(if is_roster {
                            "roster_cursor_format"
                        } else {
                            "chatters_pagination_cursor"
                        }),
                        CursorShape::of(&c).details(),
                    );
                    return Err(with_details(
                        e,
                        json!({"pages": page_num + 1, "rows": rows.len(), "total": page.total}),
                    ));
                }
                // `GET /subscriptions` keeps handing out a cursor after the last
                // record (repeated cursor, or pages with nothing new). A cursor
                // that no longer advances ends the roster only when the rows
                // already match `total` within the SQP-073 tolerance; otherwise
                // the snapshot is rejected and nothing stored is replaced
                // (SQP-076).
                Some(c)
                    if is_roster && (rows.len() == rows_before_page || cursors.contains(&c)) =>
                {
                    let repeated = cursors.contains(&c);
                    if roster_total_within_tolerance(rows.len(), page.total) {
                        snapshot_completed(
                            is_roster,
                            path,
                            page_num + 1,
                            rows.len(),
                            page.total,
                            Some(repeated),
                            widest,
                        );
                        return Ok(rows);
                    }
                    return Err(roster_cursor_rejected(
                        if repeated {
                            "roster_cursor_repeated"
                        } else {
                            "roster_cursor_stalled"
                        },
                        page_num + 1,
                        rows.len(),
                        page.total,
                    ));
                }
                Some(c) if cursors.insert(c.clone()) => after = Some(c),
                Some(_) => return Err(invalid_reason("chatters_pagination_cursor")),
            }
        }
        Err(invalid_reason("roster_page_limit"))
    }
}

#[cfg(test)]
mod cursor_shape_tests {
    use super::CursorShape;

    #[test]
    fn counts_classes_without_judging_them() {
        let s = CursorShape::of("ab =\u{7}é");
        assert_eq!(
            s,
            CursorShape {
                bytes: 7,
                chars: 6,
                whitespace: 1,
                control: 1,
                non_ascii: 1
            }
        );
        assert!(s.usable());
        assert_eq!(s.unusual(), 1);
        assert!(CursorShape::of(&"x".repeat(64 * 1024)).usable());
        assert!(!CursorShape::of(&"x".repeat(64 * 1024 + 1)).usable());
    }
}
