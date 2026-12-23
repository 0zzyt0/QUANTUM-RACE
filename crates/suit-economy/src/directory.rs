//! The streamer's view of the audience (SQP-064): the paged viewer list
//! (v1 `listViewers`) and the editable earning blacklist (v1
//! `listBlockedViewers` / `setViewerBlocked`, key `earning_blacklist_v1`).

use serde::{Deserialize, Serialize};
use serde_json::json;
use sqlx::SqliteConnection;
use suit_core::{Error, ErrorCode, Millis, Result};

use crate::UserId;
use crate::audit::{AuditEntry, write_audit};
use crate::db::{db_err, finish, savepoint};
use crate::eligibility::normalize_login;
use crate::settings::get_setting;

const BLACKLIST_KEY: &str = "earning_blacklist_v1";
/// v1 caps the blacklist at 10 000 entries.
pub const MAX_BLOCKED: usize = 10_000;
/// Longest page of [`list_viewers`].
pub const MAX_PAGE: i64 = 200;
/// Longest search text, as v1.
pub const MAX_SEARCH_CHARS: usize = 64;

/// One blacklist entry, in the v1 stored shape. Without a Twitch id the
/// entry matches by login.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BlockedViewer {
    pub login: String,
    pub twitch_user_id: Option<String>,
    /// When it was added (v1 always writes it; 0 if an old entry lacks it).
    #[serde(default)]
    pub at: Millis,
}

/// v1 `listBlockedViewers`.
pub async fn blocked_viewers(conn: &mut SqliteConnection) -> Result<Vec<BlockedViewer>> {
    match get_setting(conn, BLACKLIST_KEY).await? {
        None => Ok(Vec::new()),
        Some(value) => {
            serde_json::from_value(value).map_err(|_| Error::integrity("invalid earning blacklist"))
        }
    }
}

fn valid_twitch_id(id: &str) -> bool {
    (1..=20).contains(&id.len()) && id.bytes().all(|b| b.is_ascii_digit())
}

/// v1 `setViewerBlocked`: adds or removes one viewer, audited as
/// `earning.viewer_blocked` / `earning.viewer_unblocked`.
///
/// The entry carries the Twitch id of the known viewer with that login, so
/// a later rename stays blocked; an unknown login is blocked by name.
/// `twitch_user_id`, when given, must still be that viewer's id
/// (`CONFLICT` otherwise), so a stale screen never blocks someone else.
/// Blocking keeps every balance; the viewer is silently ignored instead.
pub async fn set_viewer_blocked(
    conn: &mut SqliteConnection,
    login: &str,
    twitch_user_id: Option<&str>,
    blocked: bool,
    actor: &str,
    at: Millis,
) -> Result<Vec<BlockedViewer>> {
    let name = normalize_login(login)?;
    if twitch_user_id.is_some_and(|id| !valid_twitch_id(id)) {
        return Err(Error::new(ErrorCode::InvalidArgument, "invalid Twitch id"));
    }
    let mut tx = savepoint(conn).await?;
    let result = set_in(&mut tx, &name, twitch_user_id, blocked, actor, at).await;
    finish(tx, result).await
}

async fn set_in(
    conn: &mut SqliteConnection,
    name: &str,
    twitch_user_id: Option<&str>,
    blocked: bool,
    actor: &str,
    at: Millis,
) -> Result<Vec<BlockedViewer>> {
    let rows = blocked_viewers(conn).await?;
    let known: Option<String> = sqlx::query_scalar(
        "SELECT twitch_user_id FROM users WHERE login = ? AND anonymized_at IS NULL \
         ORDER BY updated_at DESC, id DESC LIMIT 1",
    )
    .bind(name)
    .fetch_optional(&mut *conn)
    .await
    .map_err(db_err)?;
    if blocked && twitch_user_id.is_some() && known.as_deref() != twitch_user_id {
        return Err(Error::new(ErrorCode::Conflict, "viewer identity changed"));
    }
    let id = twitch_user_id.map(str::to_owned).or(known);
    let matches = |r: &BlockedViewer| {
        (id.is_some() && r.twitch_user_id == id)
            || (r.login == name && (!blocked || r.twitch_user_id.is_none()))
    };
    // Nothing to change: no write, no audit.
    let already = rows
        .iter()
        .any(|r| r.login == name && r.twitch_user_id == id);
    let removed = rows.iter().filter(|r| matches(r)).count();
    if (blocked && already && removed == 1) || (!blocked && removed == 0) {
        return Ok(rows);
    }
    let mut next: Vec<BlockedViewer> = rows.iter().filter(|r| !matches(r)).cloned().collect();
    if blocked {
        next.push(BlockedViewer {
            login: name.to_owned(),
            twitch_user_id: id.clone(),
            at,
        });
    }
    if next.len() > MAX_BLOCKED {
        return Err(Error::new(ErrorCode::OutOfRange, "blacklist full"));
    }
    let value = serde_json::to_string(&next).map_err(|e| Error::internal(e.to_string()))?;
    sqlx::query(
        "INSERT INTO application_settings (key, value_json, updated_at) VALUES (?, ?, ?) \
         ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at",
    )
    .bind(BLACKLIST_KEY)
    .bind(value)
    .bind(at)
    .execute(&mut *conn)
    .await
    .map_err(db_err)?;
    let target = id.clone().unwrap_or_else(|| name.to_owned());
    write_audit(
        conn,
        &AuditEntry {
            action: if blocked {
                "earning.viewer_blocked"
            } else {
                "earning.viewer_unblocked"
            },
            actor,
            target_type: Some("viewer_blacklist"),
            target_id: Some(&target),
            payload: json!({ "login": name, "twitchUserId": id }),
            at,
        },
    )
    .await?;
    Ok(next)
}

/// One row of the viewer list.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ViewerRow {
    pub user_id: UserId,
    pub twitch_user_id: String,
    pub login: String,
    pub display_name: String,
    pub is_follower: bool,
    pub is_subscriber: bool,
    pub sub_tier: Option<String>,
    pub quarantined: bool,
    pub blacklisted: bool,
    /// Unified QC (giveaway + loyalty buckets).
    pub qc: i64,
    /// Wallet Tickets.
    pub tickets: i64,
}

/// One page of viewers and how many match in all.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ViewerPage {
    pub rows: Vec<ViewerRow>,
    pub total: i64,
}

/// Bound parameters: `?1` the LIKE pattern, `?2` the exact Twitch id.
macro_rules! viewer_filter {
    () => {
        "WHERE u.anonymized_at IS NULL AND (lower(u.login) LIKE ?1 ESCAPE '\\' \
         OR lower(u.display_name) LIKE ?1 ESCAPE '\\' OR u.twitch_user_id = ?2)"
    };
}

type Row = (
    UserId,
    String,
    String,
    String,
    bool,
    Option<String>,
    i64,
    i64,
    bool,
);

/// v1 `listViewers`: viewers whose login or display name contains `search`
/// (case-insensitive) or whose Twitch id is `search`, most Tickets first,
/// then most QC. Anonymized viewers are never listed.
pub async fn list_viewers(
    conn: &mut SqliteConnection,
    search: &str,
    limit: i64,
    offset: i64,
) -> Result<ViewerPage> {
    let search = search.trim();
    if search.chars().count() > MAX_SEARCH_CHARS || !(1..=MAX_PAGE).contains(&limit) || offset < 0 {
        return Err(Error::new(
            ErrorCode::InvalidArgument,
            "invalid viewer page",
        ));
    }
    let escaped: String = search
        .to_lowercase()
        .chars()
        .flat_map(|c| match c {
            '%' | '_' | '\\' => vec!['\\', c],
            c => vec![c],
        })
        .collect();
    let like = format!("%{escaped}%");
    let total: i64 = sqlx::query_scalar(concat!("SELECT COUNT(*) FROM users u ", viewer_filter!()))
        .bind(&like)
        .bind(search)
        .fetch_one(&mut *conn)
        .await
        .map_err(db_err)?;
    let rows: Vec<Row> = sqlx::query_as(concat!(
        "SELECT u.id, u.twitch_user_id, u.login, u.display_name, u.is_follower, \
           s.tier AS sub_tier, \
           COALESCE(b.giveaway_qp, 0) + COALESCE(b.loyalty_qp, 0) AS qc, \
           COALESCE((SELECT SUM(w.amount) FROM ticket_wallet_transactions w WHERE w.user_id = u.id), 0) AS tickets, \
           COALESCE((SELECT q.action FROM suit_viewer_quarantine_events q WHERE q.user_id = u.id \
             ORDER BY q.id DESC LIMIT 1), '') = 'quarantine' AS quarantined \
         FROM users u \
         LEFT JOIN quantum_balances b ON b.user_id = u.id \
         LEFT JOIN subscription_status s ON s.user_id = u.id ",
        viewer_filter!(),
        " ORDER BY tickets DESC, qc DESC, u.id LIMIT ?3 OFFSET ?4"
    ))
    .bind(&like)
    .bind(search)
    .bind(limit)
    .bind(offset)
    .fetch_all(&mut *conn)
    .await
    .map_err(db_err)?;
    let blocked = blocked_viewers(conn).await?;
    let rows = rows
        .into_iter()
        .map(
            |(
                user_id,
                twitch_user_id,
                login,
                display_name,
                is_follower,
                sub_tier,
                qc,
                tickets,
                quarantined,
            )| {
                let blacklisted = blocked.iter().any(|r| match &r.twitch_user_id {
                    None => r.login == login.to_lowercase(),
                    Some(id) => *id == twitch_user_id,
                });
                let is_subscriber = sub_tier.as_deref().is_some_and(|t| !t.is_empty());
                ViewerRow {
                    user_id,
                    twitch_user_id,
                    login,
                    display_name,
                    is_follower,
                    is_subscriber,
                    sub_tier: is_subscriber.then_some(sub_tier).flatten(),
                    quarantined,
                    blacklisted,
                    qc,
                    tickets,
                }
            },
        )
        .collect();
    Ok(ViewerPage { rows, total })
}
