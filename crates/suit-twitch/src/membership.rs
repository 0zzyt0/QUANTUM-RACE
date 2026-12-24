//! Shared roster representation for Helix snapshots and live notifications.
use crate::helix::valid_id;
use serde::{Deserialize, Serialize};
use sqlx::{Sqlite, SqliteConnection, SqlitePool, Transaction};
use suit_core::{DataEnvironment, Error, ErrorCode, Millis, Result};
use time::{OffsetDateTime, format_description::well_known::Rfc3339};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
pub enum Tier {
    #[serde(rename(deserialize = "1000", serialize = "tier1"))]
    One,
    #[serde(rename(deserialize = "2000", serialize = "tier2"))]
    Two,
    #[serde(rename(deserialize = "3000", serialize = "tier3"))]
    Three,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
pub struct User {
    #[serde(alias = "user_id")]
    pub id: String,
    #[serde(alias = "user_login")]
    pub login: String,
    #[serde(alias = "user_name")]
    pub display_name: String,
}

pub(crate) fn valid_login(s: &str) -> bool {
    (1..=25).contains(&s.len())
        && s.bytes()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'_')
}

impl User {
    pub(crate) fn checked(mut self) -> Result<Self> {
        if !valid_id(&self.id) || self.id.len() > 20 {
            return Err(invalid_reason("user_id"));
        }
        self.login.make_ascii_lowercase();
        if !valid_login(&self.login) {
            return Err(invalid_reason("user_login"));
        }
        if self.display_name.is_empty() {
            self.display_name = self.login.clone();
        }
        if self.display_name.encode_utf16().count() > 64
            || self.display_name.chars().any(char::is_control)
        {
            return Err(invalid_reason("user_display_name"));
        }
        Ok(self)
    }
}

pub(crate) fn invalid() -> Error {
    Error::integrity("Invalid Twitch response")
}

/// Integrity error carrying a static, secret-free diagnostic reason code
/// (`SQP-073`) so UI and diagnostic logs can identify which invariant failed.
pub(crate) fn invalid_reason(reason: &'static str) -> Error {
    Error::integrity("Invalid Twitch response")
        .with_details(serde_json::json!({ "twitch": "INVALID_RESPONSE", "reason": reason }))
}
pub(crate) fn timestamp(s: &str) -> Result<Millis> {
    if !s.ends_with('Z') || s.len() > 30 {
        return Err(invalid());
    }
    let t = OffsetDateTime::parse(s, &Rfc3339)
        .map_err(|_| invalid())?
        .unix_timestamp_nanos();
    if t < 0 {
        return Err(invalid());
    }
    i64::try_from(t / 1_000_000).map_err(|_| invalid())
}

pub(crate) fn storage(error: sqlx::Error) -> Error {
    let safe = Error::internal("Twitch storage operation failed");
    // SQLite extended result codes retain the primary code in the low byte.
    // Never return database messages, paths or query text to the host.
    let primary = error
        .as_database_error()
        .and_then(|db| db.code())
        .and_then(|code| code.parse::<u32>().ok())
        .map(|code| code & 0xff);
    match primary {
        Some(5 | 6) => safe.with_details(serde_json::json!({"storage":"busy"})),
        _ => safe,
    }
}

/// Acquire the write lock before reading any dedup or ordering state.
/// Each profile file belongs to one channel, including across OAuth changes.
pub(crate) async fn begin(
    pool: &SqlitePool,
    channel: &str,
    environment: DataEnvironment,
) -> Result<Transaction<'static, Sqlite>> {
    let mut tx = pool.begin_with("BEGIN IMMEDIATE").await.map_err(storage)?;
    let env: Option<String> =
        sqlx::query_scalar("SELECT value_json FROM application_settings WHERE key='environment'")
            .fetch_optional(&mut *tx)
            .await
            .map_err(storage)?;
    if env.as_deref() != Some(environment.as_json()) {
        return Err(Error::new(ErrorCode::Conflict, "Twitch profile mismatch")
            .with_details(serde_json::json!({"twitch":"PROFILE_MISMATCH"})));
    }
    sqlx::query(
        "INSERT INTO application_settings(key,value_json,updated_at)
      VALUES('suit_twitch_broadcaster',json_quote(?),?) ON CONFLICT(key) DO NOTHING",
    )
    .bind(channel)
    .bind(suit_core::now_millis())
    .execute(&mut *tx)
    .await
    .map_err(storage)?;
    let matches:bool=sqlx::query_scalar("SELECT value_json=json_quote(?) FROM application_settings WHERE key='suit_twitch_broadcaster'")
        .bind(channel).fetch_one(&mut *tx).await.map_err(storage)?;
    if !matches {
        return Err(Error::new(ErrorCode::Conflict, "Twitch channel mismatch"));
    }
    Ok(tx)
}

#[derive(Serialize)]
pub(crate) struct Member {
    #[serde(flatten)]
    pub user: User,
    pub tier: Option<Tier>,
    pub gift: bool,
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) enum Roster {
    Followers,
    Subscribers,
}

impl Roster {
    pub(crate) async fn apply(
        self,
        conn: &mut SqliteConnection,
        members: &[Member],
        at: Millis,
        full: bool,
    ) -> Result<()> {
        let key = match self {
            Self::Followers => "suit_twitch_followers",
            Self::Subscribers => "suit_twitch_subscribers",
        };
        let latest: Option<Millis> =
            sqlx::query_scalar("SELECT updated_at FROM application_settings WHERE key=?")
                .bind(key)
                .fetch_optional(&mut *conn)
                .await
                .map_err(storage)?;
        if latest.is_some_and(|last| last >= at) {
            if full {
                return Err(Error::new(ErrorCode::Conflict, "Outdated Twitch snapshot"));
            }
            return Ok(());
        }
        let rows = serde_json::to_string(members).map_err(|_| invalid())?;
        // Never treat a partial result as evidence of absence. Preserve newer
        // live changes and anonymized records across a slow snapshot.
        if full {
            // Chat also changes users.updated_at. Only a newer follow receipt
            // protects the flag from absence in this snapshot.
            let reset = match self {
                Self::Followers => "UPDATE users SET is_follower=0
                    WHERE is_follower=1 AND anonymized_at IS NULL AND twitch_user_id NOT IN
                    (SELECT twitch_user_id FROM twitch_event_receipts WHERE event_type='channel.follow'
                     AND twitch_user_id IS NOT NULL AND sent_at>=?)",
                Self::Subscribers => "UPDATE subscription_status SET tier=NULL,is_gift=0,updated_at=?1
                    WHERE tier IS NOT NULL AND updated_at<?1 AND user_id IN (SELECT id FROM users WHERE anonymized_at IS NULL)",
            };
            sqlx::query(reset)
                .bind(at)
                .execute(&mut *conn)
                .await
                .map_err(storage)?;
            sqlx::query(
                "INSERT INTO application_settings(key,value_json,updated_at) VALUES(?,'true',?)
                ON CONFLICT(key) DO UPDATE SET updated_at=excluded.updated_at",
            )
            .bind(key)
            .bind(at)
            .execute(&mut *conn)
            .await
            .map_err(storage)?;
        }
        // users_no_replace runs before SQLite's ON CONFLICT handler.
        sqlx::query("UPDATE users AS u SET
            login=CASE WHEN u.updated_at<=?1 THEN j.value->>'login' ELSE u.login END,
            display_name=CASE WHEN u.updated_at<=?1 THEN j.value->>'display_name' ELSE u.display_name END,
            updated_at=MAX(u.updated_at,?1), is_follower=MAX(u.is_follower,?2)
            FROM json_each(?3) AS j WHERE u.twitch_user_id=j.value->>'id' AND u.anonymized_at IS NULL")
            .bind(at).bind(self==Self::Followers).bind(&rows).execute(&mut *conn).await.map_err(storage)?;
        sqlx::query(
            "INSERT INTO users(twitch_user_id,login,display_name,is_follower,created_at,updated_at)
            SELECT value->>'id',value->>'login',value->>'display_name',?,?,? FROM json_each(?) j
            WHERE NOT EXISTS (SELECT 1 FROM users WHERE twitch_user_id=j.value->>'id')",
        )
        .bind(self == Self::Followers)
        .bind(at)
        .bind(at)
        .bind(&rows)
        .execute(&mut *conn)
        .await
        .map_err(storage)?;
        if self == Self::Subscribers {
            sqlx::query("INSERT INTO subscription_status(user_id,tier,is_gift,updated_at)
                SELECT u.id,j.value->>'tier',j.value->>'gift',? FROM json_each(?) j
                JOIN users u ON u.twitch_user_id=j.value->>'id' WHERE u.anonymized_at IS NULL
                ON CONFLICT(user_id) DO UPDATE SET tier=excluded.tier,is_gift=excluded.is_gift,updated_at=excluded.updated_at
                WHERE subscription_status.updated_at<=excluded.updated_at")
                .bind(at).bind(&rows).execute(&mut *conn).await.map_err(storage)?;
        }
        Ok(())
    }
}
