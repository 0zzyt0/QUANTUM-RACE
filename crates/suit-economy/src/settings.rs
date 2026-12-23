//! Settings shared with v1: data environment, the production wallet marker,
//! earning switches and reward rules (`packages/database/src/settings.ts`).

use serde_json::Value;
use sqlx::SqliteConnection;
use suit_core::{DataEnvironment, Error, ErrorCode, MAX_EXACT, Millis, Result};

use crate::audit::{AuditEntry, write_audit};
use crate::db::{db_err, finish, savepoint};

pub const WALLET_ACTIVATION: &str = "wallet.production_activated";

/// The rules SUIT seeds into a file without any: v1 defaults with permanent
/// unified QP, written by `tools/suit-schema-fixture/default-rules.mts`.
pub const DEFAULT_RULES_JSON: &str = include_str!("default_rules.json");

pub(crate) async fn get_setting(conn: &mut SqliteConnection, key: &str) -> Result<Option<Value>> {
    let raw: Option<String> =
        sqlx::query_scalar("SELECT value_json FROM application_settings WHERE key = ?")
            .bind(key)
            .fetch_optional(&mut *conn)
            .await
            .map_err(db_err)?;
    raw.map(|s| {
        serde_json::from_str(&s).map_err(|_| Error::integrity(format!("invalid setting {key}")))
    })
    .transpose()
}

pub async fn environment(conn: &mut SqliteConnection) -> Result<DataEnvironment> {
    let raw: Option<String> =
        sqlx::query_scalar("SELECT value_json FROM application_settings WHERE key = 'environment'")
            .fetch_optional(&mut *conn)
            .await
            .map_err(db_err)?;
    raw.as_deref()
        .and_then(DataEnvironment::from_json)
        .ok_or_else(|| Error::integrity("database environment missing"))
}

fn is_hex(s: &str, len: usize) -> bool {
    s.len() == len
        && s.bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

/// `pre-wallet-<lowercase uuid>.sqlite`
fn is_activation_backup(name: &str) -> bool {
    let Some(uuid) = name
        .strip_prefix("pre-wallet-")
        .and_then(|s| s.strip_suffix(".sqlite"))
    else {
        return false;
    };
    let parts: Vec<&str> = uuid.split('-').collect();
    parts.len() == 5
        && parts
            .iter()
            .zip([8, 4, 4, 4, 12])
            .all(|(p, n)| is_hex(p, n))
}

fn safe_non_negative(v: &Value) -> Option<i64> {
    v.as_i64().filter(|n| (0..=MAX_EXACT).contains(n))
}

/// v1 `productionWalletSince`: when the audited production cutover happened.
pub async fn production_wallet_since(conn: &mut SqliteConnection) -> Result<Option<Millis>> {
    if environment(conn).await? != DataEnvironment::Production {
        return Ok(None);
    }
    type Marker = (String, Option<String>, Option<String>, i64, String);
    let row: Option<Marker> = sqlx::query_as(
        "SELECT actor, target_type, target_id, created_at, payload_json FROM audit_logs WHERE action = ?",
    )
    .bind(WALLET_ACTIVATION)
    .fetch_optional(&mut *conn)
    .await
    .map_err(db_err)?;
    let Some((actor, target_type, target_id, at, payload)) = row else {
        return Ok(None);
    };
    let bad = || Error::integrity("invalid wallet activation");
    let data: Value = serde_json::from_str(&payload).map_err(|_| bad())?;
    let text = |k: &str| data.get(k).and_then(Value::as_str).unwrap_or("");
    let counts: Option<Vec<i64>> = ["tickets", "viewers", "seasons", "rate"]
        .iter()
        .map(|k| data.get(*k).and_then(safe_non_negative))
        .collect();
    let valid = actor == "owner"
        && target_type.as_deref() == Some("wallet")
        && target_id.as_deref() == Some("production")
        && (1..=MAX_EXACT).contains(&at)
        && is_hex(text("digest"), 64)
        && is_hex(text("sha256"), 64)
        && is_activation_backup(text("backup"))
        && counts.is_some_and(|c| c[3] != 0);
    if !valid {
        return Err(bad());
    }
    let rules: Option<String> =
        sqlx::query_scalar("SELECT config_json FROM reward_rules ORDER BY version DESC LIMIT 1")
            .fetch_optional(&mut *conn)
            .await
            .map_err(db_err)?;
    let tickets = rules
        .and_then(|r| serde_json::from_str::<Value>(&r).ok())
        .and_then(|v| v.get("tickets").cloned());
    let unified = tickets.as_ref().and_then(|t| t.get("unifiedQp")) == Some(&Value::Bool(true));
    let bonus_off = tickets
        .as_ref()
        .and_then(|t| t.pointer("/loyaltyBonus/enabled"))
        == Some(&Value::Bool(false));
    if !(unified && bonus_off) {
        return Err(Error::integrity("invalid wallet rules"));
    }
    Ok(Some(at))
}

/// v1 `walletEnabled`: demo files always, production files after the cutover.
pub async fn wallet_enabled(conn: &mut SqliteConnection) -> Result<bool> {
    Ok(environment(conn).await? == DataEnvironment::Demo
        || production_wallet_since(conn).await?.is_some())
}

pub(crate) async fn assert_wallet_enabled(conn: &mut SqliteConnection) -> Result<()> {
    if wallet_enabled(conn).await? {
        Ok(())
    } else {
        Err(Error::new(
            ErrorCode::InvalidStateTransition,
            "wallet not enabled",
        ))
    }
}

/// The two v1 earning switches. QC is v1 "qp".
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum EarningKind {
    Qc,
    Tickets,
}

impl EarningKind {
    fn key(self) -> &'static str {
        match self {
            EarningKind::Qc => "qp",
            EarningKind::Tickets => "tickets",
        }
    }
}

/// v1 `getEarningControls`: production starts OFF, demo starts ON.
pub async fn earning_enabled_now(conn: &mut SqliteConnection, kind: EarningKind) -> Result<bool> {
    let Some(value) = get_setting(conn, "earning_controls").await? else {
        return Ok(environment(conn).await? == DataEnvironment::Demo);
    };
    let flag = |k: &str| value.get(k).and_then(Value::as_bool);
    match (flag("qp"), flag("tickets")) {
        (Some(qp), Some(tickets)) => Ok(match kind {
            EarningKind::Qc => qp,
            EarningKind::Tickets => tickets,
        }),
        _ => Err(Error::integrity("invalid earning controls")),
    }
}

/// Both switches as they are now. `qc` is v1 `qp`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EarningControls {
    pub qc: bool,
    pub tickets: bool,
}

impl EarningControls {
    fn get(self, kind: EarningKind) -> bool {
        match kind {
            EarningKind::Qc => self.qc,
            EarningKind::Tickets => self.tickets,
        }
    }

    fn with(self, kind: EarningKind, enabled: bool) -> Self {
        match kind {
            EarningKind::Qc => Self {
                qc: enabled,
                ..self
            },
            EarningKind::Tickets => Self {
                tickets: enabled,
                ..self
            },
        }
    }

    /// The v1 stored shape, `{ "qp": …, "tickets": … }`.
    fn to_v1(self) -> Value {
        serde_json::json!({ "qp": self.qc, "tickets": self.tickets })
    }
}

/// v1 `getEarningControls`, both switches at once.
pub async fn earning_controls(conn: &mut SqliteConnection) -> Result<EarningControls> {
    Ok(EarningControls {
        qc: earning_enabled_now(conn, EarningKind::Qc).await?,
        tickets: earning_enabled_now(conn, EarningKind::Tickets).await?,
    })
}

/// v1 `setEarningControl`: turns one earning on or off, with an
/// `earning.control_changed` audit entry in the same transaction. The
/// history that [`earning_enabled_at`] rebuilds from depends on that entry.
///
/// Setting a switch to its current value writes nothing. Owner decision
/// 2026-12-07 (v1): a switch may change at any time, also while a real draw is
/// precommitted; such a change is flagged `afterDrawCommitment` in the audit.
///
/// SUIT adds one guard v1 lacks: a change dated before the latest change of
/// the same switch is refused, so the rebuilt history stays in time order.
pub async fn set_earning_control(
    conn: &mut SqliteConnection,
    kind: EarningKind,
    enabled: bool,
    actor: &str,
    at: Millis,
) -> Result<EarningControls> {
    let mut tx = savepoint(conn).await?;
    let result = set_earning_control_in(&mut tx, kind, enabled, actor, at).await;
    finish(tx, result).await
}

async fn set_earning_control_in(
    conn: &mut SqliteConnection,
    kind: EarningKind,
    enabled: bool,
    actor: &str,
    at: Millis,
) -> Result<EarningControls> {
    let before = earning_controls(conn).await?;
    if before.get(kind) == enabled {
        return Ok(before);
    }
    let last: Option<i64> = sqlx::query_scalar(
        "SELECT MAX(created_at) FROM audit_logs WHERE action = 'earning.control_changed' \
         AND target_id = ?",
    )
    .bind(kind.key())
    .fetch_one(&mut *conn)
    .await
    .map_err(db_err)?;
    if last.is_some_and(|last| at < last) {
        return Err(Error::new(
            ErrorCode::InvalidArgument,
            "the clock is behind the latest earning switch change",
        ));
    }
    let committed = environment(conn).await? == DataEnvironment::Production
        && sqlx::query_scalar::<_, i64>(
            "SELECT c.id FROM giveaway_commitments c \
             JOIN giveaway_seasons s ON s.id = c.season_id WHERE s.state = 'OPEN' LIMIT 1",
        )
        .fetch_optional(&mut *conn)
        .await
        .map_err(db_err)?
        .is_some();
    let after = before.with(kind, enabled);
    sqlx::query(
        "INSERT INTO application_settings (key, value_json, updated_at) VALUES ('earning_controls', ?, ?) \
         ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at",
    )
    .bind(after.to_v1().to_string())
    .bind(at)
    .execute(&mut *conn)
    .await
    .map_err(db_err)?;
    write_audit(
        conn,
        &AuditEntry {
            action: "earning.control_changed",
            actor,
            target_type: Some("earning_controls"),
            target_id: Some(kind.key()),
            payload: serde_json::json!({
                "before": before.to_v1(),
                "after": after.to_v1(),
                "afterDrawCommitment": committed,
            }),
            at,
        },
    )
    .await?;
    Ok(after)
}

/// v1 `earningEnabledAt`: the switch as it was at `at`, rebuilt from the audit
/// history, so delayed events are judged by when they happened.
pub async fn earning_enabled_at(
    conn: &mut SqliteConnection,
    kind: EarningKind,
    at: Millis,
) -> Result<bool> {
    let next: Option<String> = sqlx::query_scalar(
        "SELECT payload_json FROM audit_logs WHERE action = 'earning.control_changed' \
         AND target_id = ? AND created_at > ? ORDER BY created_at, id LIMIT 1",
    )
    .bind(kind.key())
    .bind(at)
    .fetch_optional(&mut *conn)
    .await
    .map_err(db_err)?;
    let Some(payload) = next else {
        return earning_enabled_now(conn, kind).await;
    };
    serde_json::from_str::<Value>(&payload)
        .ok()
        .and_then(|v| v.get("before")?.get(kind.key())?.as_bool())
        .ok_or_else(|| Error::integrity("invalid earning history"))
}

/// v1 `earningEnabledThroughout`: ON at `from` and unchanged until `to`.
pub async fn earning_enabled_throughout(
    conn: &mut SqliteConnection,
    kind: EarningKind,
    from: Millis,
    to: Millis,
) -> Result<bool> {
    if !earning_enabled_at(conn, kind, from).await? {
        return Ok(false);
    }
    let changed: Option<i64> = sqlx::query_scalar(
        "SELECT id FROM audit_logs WHERE action = 'earning.control_changed' \
         AND target_id = ? AND created_at > ? AND created_at <= ? LIMIT 1",
    )
    .bind(kind.key())
    .bind(from)
    .bind(to)
    .fetch_optional(&mut *conn)
    .await
    .map_err(db_err)?;
    Ok(changed.is_none())
}

pub(crate) async fn assert_earning_enabled(
    conn: &mut SqliteConnection,
    kind: EarningKind,
    at: Millis,
) -> Result<()> {
    if earning_enabled_at(conn, kind, at).await? {
        Ok(())
    } else {
        Err(Error::new(
            ErrorCode::EarningPaused,
            format!("{} earnings are paused", kind.key()),
        )
        .with_details(serde_json::json!({ "kind": kind.key() })))
    }
}

/// The parts of the v1 reward rules the wallet needs.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Rules {
    pub version: i64,
    /// Price of one Ticket in QC (v1 `tickets.giveawayQpPerTicket`).
    pub qc_per_ticket: i64,
    /// v1 `tickets.unifiedQp`: both QP buckets are one QC balance.
    pub unified: bool,
}

fn parse_rules(version: i64, json: &str) -> Result<Rules> {
    let bad = || Error::integrity("invalid reward rules");
    let v: Value = serde_json::from_str(json).map_err(|_| bad())?;
    if v.get("version").and_then(Value::as_i64) != Some(version) || version < 1 {
        return Err(bad());
    }
    let qc_per_ticket = v
        .pointer("/tickets/giveawayQpPerTicket")
        .and_then(Value::as_i64)
        .filter(|n| (1..=MAX_EXACT).contains(n))
        .ok_or_else(bad)?;
    let unified = match v.pointer("/tickets/unifiedQp") {
        None => false,
        Some(Value::Bool(b)) => *b,
        Some(_) => return Err(bad()),
    };
    Ok(Rules {
        version,
        qc_per_ticket,
        unified,
    })
}

/// Seeds [`DEFAULT_RULES_JSON`] as version 1 when the file has no rules yet.
pub async fn ensure_rules(conn: &mut SqliteConnection, at: Millis) -> Result<bool> {
    let any: Option<i64> = sqlx::query_scalar("SELECT version FROM reward_rules LIMIT 1")
        .fetch_optional(&mut *conn)
        .await
        .map_err(db_err)?;
    if any.is_some() {
        return Ok(false);
    }
    sqlx::query(
        "INSERT INTO reward_rules (version, config_json, created_at, created_by) VALUES (1, ?, ?, 'system')",
    )
    .bind(DEFAULT_RULES_JSON.trim_end())
    .bind(at)
    .execute(&mut *conn)
    .await
    .map_err(db_err)?;
    Ok(true)
}

/// v1 `getActiveConfig`: the newest rules saved at or before `at`, else the
/// first version. Seeds the SUIT defaults on first use.
pub async fn active_rules(conn: &mut SqliteConnection, at: Millis) -> Result<Rules> {
    ensure_rules(conn, at).await?;
    let row: Option<(i64, String)> = sqlx::query_as(
        "SELECT version, config_json FROM reward_rules WHERE created_at <= ? ORDER BY version DESC LIMIT 1",
    )
    .bind(at)
    .fetch_optional(&mut *conn)
    .await
    .map_err(db_err)?;
    let (version, json) = match row {
        Some(r) => r,
        None => sqlx::query_as(
            "SELECT version, config_json FROM reward_rules ORDER BY version ASC LIMIT 1",
        )
        .fetch_one(&mut *conn)
        .await
        .map_err(db_err)?,
    };
    parse_rules(version, &json)
}

/// The rules saved as `version`, used to check a recorded redemption.
pub(crate) async fn rules_at_version(conn: &mut SqliteConnection, version: i64) -> Result<Rules> {
    let json: Option<String> =
        sqlx::query_scalar("SELECT config_json FROM reward_rules WHERE version = ?")
            .bind(version)
            .fetch_optional(&mut *conn)
            .await
            .map_err(db_err)?;
    let json = json.ok_or_else(|| Error::integrity("unknown reward rules version"))?;
    parse_rules(version, &json)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn default_rules_are_unified_at_1000_qc_per_ticket() {
        let r = parse_rules(1, DEFAULT_RULES_JSON).unwrap();
        assert_eq!(
            r,
            Rules {
                version: 1,
                qc_per_ticket: 1000,
                unified: true
            }
        );
    }

    #[test]
    fn earning_controls_ipc_and_v1_shapes() {
        let c = EarningControls {
            qc: true,
            tickets: false,
        };
        assert_eq!(
            serde_json::to_value(c).unwrap(),
            serde_json::json!({ "qc": true, "tickets": false })
        );
        assert_eq!(
            c.to_v1(),
            serde_json::json!({ "qp": true, "tickets": false })
        );
    }

    #[test]
    fn activation_backup_name() {
        assert!(is_activation_backup(
            "pre-wallet-0123abcd-0123-4567-89ab-0123456789ab.sqlite"
        ));
        assert!(!is_activation_backup(
            "pre-wallet-0123ABCD-0123-4567-89ab-0123456789ab.sqlite"
        ));
        assert!(!is_activation_backup("pre-wallet-x.sqlite"));
    }
}
