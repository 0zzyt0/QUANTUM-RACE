//! Hash-chained audit log, byte-compatible with v1 `writeAudit` and
//! `verifyAuditChain` (`packages/database/src/audit.ts`).

use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use sqlx::SqliteConnection;
use suit_core::{Millis, Result};

use crate::db::db_err;

pub const GENESIS_HASH: &str = "0000000000000000000000000000000000000000000000000000000000000000";

pub struct AuditEntry<'a> {
    pub action: &'a str,
    pub actor: &'a str,
    pub target_type: Option<&'a str>,
    pub target_id: Option<&'a str>,
    pub payload: Value,
    pub at: Millis,
}

/// v1 `canonicalJson`: keys sorted like JavaScript's `<` on strings (UTF-16
/// code units), no whitespace, `JSON.stringify` encoding for scalars.
pub fn canonical_json(value: &Value) -> String {
    match value {
        Value::Object(map) => {
            let mut entries: Vec<_> = map.iter().collect();
            entries.sort_by(|(a, _), (b, _)| a.encode_utf16().cmp(b.encode_utf16()));
            let body: Vec<String> = entries
                .into_iter()
                .map(|(k, v)| {
                    format!(
                        "{}:{}",
                        scalar(&Value::String(k.clone())),
                        canonical_json(v)
                    )
                })
                .collect();
            format!("{{{}}}", body.join(","))
        }
        Value::Array(items) => {
            let body: Vec<String> = items.iter().map(canonical_json).collect();
            format!("[{}]", body.join(","))
        }
        other => scalar(other),
    }
}

fn scalar(v: &Value) -> String {
    // Serializing a `Value` cannot fail.
    serde_json::to_string(v).unwrap_or_default()
}

fn entry_hash(
    prev: &str,
    action: &str,
    actor: &str,
    target_type: Option<&str>,
    target_id: Option<&str>,
    at: Millis,
    payload_json: &str,
) -> String {
    let body = canonical_json(&json!({
        "action": action,
        "actor": actor,
        "at": at,
        "payload": payload_json,
        "prev": prev,
        "targetId": target_id,
        "targetType": target_type,
    }));
    hex::encode(Sha256::digest(body.as_bytes()))
}

/// Appends one entry. Call it inside the transaction of the change it documents.
pub async fn write_audit(conn: &mut SqliteConnection, e: &AuditEntry<'_>) -> Result<String> {
    let prev: Option<String> =
        sqlx::query_scalar("SELECT hash FROM audit_logs ORDER BY id DESC LIMIT 1")
            .fetch_optional(&mut *conn)
            .await
            .map_err(db_err)?;
    let prev = prev.unwrap_or_else(|| GENESIS_HASH.to_owned());
    let payload_json = canonical_json(&e.payload);
    let hash = entry_hash(
        &prev,
        e.action,
        e.actor,
        e.target_type,
        e.target_id,
        e.at,
        &payload_json,
    );
    sqlx::query(
        "INSERT INTO audit_logs (action, actor, target_type, target_id, payload_json, created_at, prev_hash, hash) \
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(e.action)
    .bind(e.actor)
    .bind(e.target_type)
    .bind(e.target_id)
    .bind(&payload_json)
    .bind(e.at)
    .bind(&prev)
    .bind(&hash)
    .execute(&mut *conn)
    .await
    .map_err(db_err)?;
    trace_audit(e);
    Ok(hash)
}

/// Mirrors an audited change into the diagnostic log (SQP-072). Written
/// inside the caller's transaction: a later rollback is logged by the caller
/// as an error. Twitch user ids are hidden; internal viewer rows are kept so a
/// report can be matched against the database.
fn trace_audit(e: &AuditEntry<'_>) {
    fn hide_twitch_ids(v: &mut Value) {
        match v {
            Value::Object(map) => {
                for (k, v) in map.iter_mut() {
                    let key = k.to_ascii_lowercase().replace('_', "");
                    if key.contains("twitch") && key.contains("id") {
                        *v = Value::String("[hidden]".into());
                    } else {
                        hide_twitch_ids(v);
                    }
                }
            }
            Value::Array(items) => items.iter_mut().for_each(hide_twitch_ids),
            _ => {}
        }
    }
    let mut payload = e.payload.clone();
    hide_twitch_ids(&mut payload);
    let target = e.target_id.unwrap_or_default();
    match e.target_type {
        Some("user") => tracing::info!(
            target: "suit::audit",
            action = e.action,
            actor = e.actor,
            viewer_row = target,
            payload = %payload,
            "audited change"
        ),
        Some("viewer_blacklist") => tracing::info!(
            target: "suit::audit",
            action = e.action,
            actor = e.actor,
            twitch_id = target,
            payload = %payload,
            "audited change"
        ),
        other => tracing::info!(
            target: "suit::audit",
            action = e.action,
            actor = e.actor,
            target_type = other.unwrap_or_default(),
            target,
            payload = %payload,
            "audited change"
        ),
    }
}

/// v1 `verifyAuditChain`: `None` when intact, else the first broken row id.
pub async fn verify_audit_chain(conn: &mut SqliteConnection) -> Result<Option<i64>> {
    type Row = (
        i64,
        String,
        String,
        Option<String>,
        Option<String>,
        String,
        i64,
        String,
        String,
    );
    let rows: Vec<Row> = sqlx::query_as(
        "SELECT id, action, actor, target_type, target_id, payload_json, created_at, prev_hash, hash \
         FROM audit_logs ORDER BY id",
    )
    .fetch_all(&mut *conn)
    .await
    .map_err(db_err)?;
    let mut prev = GENESIS_HASH.to_owned();
    for (id, action, actor, tt, tid, payload, at, prev_hash, hash) in rows {
        let expected = entry_hash(
            &prev,
            &action,
            &actor,
            tt.as_deref(),
            tid.as_deref(),
            at,
            &payload,
        );
        if prev_hash != prev || hash != expected {
            return Ok(Some(id));
        }
        prev = hash;
    }
    Ok(None)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn canonical_json_matches_javascript() {
        let v = json!({ "b": 1, "a": [true, null, "x\"y\n"], "B": { "z": -3, "é": "ü" } });
        assert_eq!(
            canonical_json(&v),
            r#"{"B":{"z":-3,"é":"ü"},"a":[true,null,"x\"y\n"],"b":1}"#
        );
    }

    #[test]
    fn sorts_by_utf16_code_units_like_javascript() {
        // U+FF61 sorts before U+1F600 in UTF-8 byte order but after it in UTF-16.
        let v = json!({ "\u{1F600}": 1, "\u{FF61}": 2 });
        assert_eq!(canonical_json(&v), "{\"\u{1F600}\":1,\"\u{FF61}\":2}");
    }
}
