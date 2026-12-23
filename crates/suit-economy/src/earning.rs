//! The QC amounts the streamer chooses in Settings (owner decision,
//! 2026-12-14). They live in the versioned v1 reward rules, so every past
//! credit stays explained by the version in force when it happened.
//!
//! Mapping onto the v1 keys (v1 ignores the extra `suit` key):
//!
//! | Setting | Rules key |
//! |---|---|
//! | QC per minute | `presence.giveawayQpPerMinute` |
//! | Minutes per presence credit | `presence.intervalMinutes` |
//! | QC per bit | `suit.qcPerBit` |
//! | QC per gifted sub | `giftSubscriptions.baseQpPerGift` |
//! | QC per Ticket | `tickets.giveawayQpPerTicket` |
//!
//! Viewers only earn while the stream is online; that gate belongs to the
//! earning host, not to these numbers.

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sqlx::SqliteConnection;
use suit_core::{Error, ErrorCode, Millis, Result};

use crate::audit::{AuditEntry, write_audit};
use crate::db::{db_err, finish, savepoint};
use crate::settings::ensure_rules;

/// Used when a rules version predates `suit.qcPerBit`.
pub const DEFAULT_QC_PER_BIT: i64 = 1;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct EarningSettings {
    /// QC per minute online, before the sub and hype-train multipliers.
    pub qc_per_minute: i64,
    /// Minutes between presence credits.
    pub interval_minutes: i64,
    pub qc_per_bit: i64,
    /// QC for the gifter per gifted sub (anonymous gifts earn nothing).
    pub qc_per_gift_sub: i64,
    /// The price of one Ticket in `!canjear`.
    pub qc_per_ticket: i64,
}

struct Field {
    name: &'static str,
    path: &'static [&'static str],
    min: i64,
    max: i64,
}

const FIELDS: [Field; 5] = [
    Field {
        name: "qcPerMinute",
        path: &["presence", "giveawayQpPerMinute"],
        min: 0,
        max: 100_000,
    },
    Field {
        name: "intervalMinutes",
        path: &["presence", "intervalMinutes"],
        min: 1,
        max: 60,
    },
    Field {
        name: "qcPerBit",
        path: &["suit", "qcPerBit"],
        min: 0,
        max: 1_000,
    },
    Field {
        name: "qcPerGiftSub",
        path: &["giftSubscriptions", "baseQpPerGift"],
        min: 0,
        max: 1_000_000,
    },
    Field {
        name: "qcPerTicket",
        path: &["tickets", "giveawayQpPerTicket"],
        min: 1,
        max: 10_000_000,
    },
];

impl EarningSettings {
    fn values(&self) -> [i64; 5] {
        [
            self.qc_per_minute,
            self.interval_minutes,
            self.qc_per_bit,
            self.qc_per_gift_sub,
            self.qc_per_ticket,
        ]
    }

    fn from_values(v: [i64; 5]) -> Self {
        Self {
            qc_per_minute: v[0],
            interval_minutes: v[1],
            qc_per_bit: v[2],
            qc_per_gift_sub: v[3],
            qc_per_ticket: v[4],
        }
    }

    /// `INVALID_ARGUMENT` with `details.field` naming the first bad value.
    pub fn validate(&self) -> Result<()> {
        self.validate_changes(None)
    }

    /// Editor limits apply to every field, or only to the fields that differ
    /// from `current`: a value imported from v1 above a limit (v1 sets no
    /// upper bound) is kept as it is while other fields are edited.
    fn validate_changes(&self, current: Option<&EarningSettings>) -> Result<()> {
        let before = current.map(EarningSettings::values);
        for (i, (field, value)) in FIELDS.iter().zip(self.values()).enumerate() {
            if before.is_some_and(|b| b[i] == value) {
                continue;
            }
            if !(field.min..=field.max).contains(&value) {
                return Err(Error::new(
                    ErrorCode::InvalidArgument,
                    format!(
                        "{} must be between {} and {}",
                        field.name, field.min, field.max
                    ),
                )
                .with_details(json!({ "field": field.name, "min": field.min, "max": field.max })));
            }
        }
        Ok(())
    }
}

fn get_path<'a>(v: &'a Value, path: &[&str]) -> Option<&'a Value> {
    path.iter().try_fold(v, |v, key| v.get(key))
}

fn set_path(v: &mut Value, path: &[&str], value: i64) -> Result<()> {
    let bad = || Error::integrity("invalid reward rules");
    let (last, parents) = path.split_last().ok_or_else(bad)?;
    let mut node = v;
    for key in parents {
        let obj = node.as_object_mut().ok_or_else(bad)?;
        node = obj.entry(*key).or_insert_with(|| json!({}));
    }
    node.as_object_mut()
        .ok_or_else(bad)?
        .insert((*last).to_owned(), json!(value));
    Ok(())
}

/// Reads the settings from one rules document. A missing `suit.qcPerBit`
/// (rules written by v1) means [`DEFAULT_QC_PER_BIT`]; any other missing or
/// out-of-range value is an integrity error.
pub fn parse_settings(config: &Value) -> Result<EarningSettings> {
    let mut values = [0; 5];
    for (slot, field) in values.iter_mut().zip(&FIELDS) {
        *slot = match get_path(config, field.path) {
            None if field.name == "qcPerBit" => DEFAULT_QC_PER_BIT,
            // Any value v1 accepts reads fine (no upper bound there); the
            // editor limits apply when a value is changed.
            Some(v) => v
                .as_i64()
                .filter(|n| (field.min..=suit_core::MAX_EXACT).contains(n))
                .ok_or_else(|| Error::integrity(format!("invalid reward rules: {}", field.name)))?,
            None => {
                return Err(Error::integrity(format!(
                    "reward rules lack {}",
                    field.name
                )));
            }
        };
    }
    Ok(EarningSettings::from_values(values))
}

async fn latest(conn: &mut SqliteConnection) -> Result<(i64, Value, Millis, String)> {
    let (version, json, created_at, created_by): (i64, String, Millis, String) = sqlx::query_as(
        "SELECT version, config_json, created_at, created_by FROM reward_rules ORDER BY version DESC LIMIT 1",
    )
    .fetch_one(&mut *conn)
    .await
    .map_err(db_err)?;
    let value =
        serde_json::from_str(&json).map_err(|_| Error::integrity("invalid reward rules"))?;
    Ok((version, value, created_at, created_by))
}

/// The settings in force at `at` (v1 `getActiveConfig`: the newest rules
/// saved at or before `at`, else the first version) and that version.
pub async fn earning_settings_at(
    conn: &mut SqliteConnection,
    at: Millis,
) -> Result<(i64, EarningSettings)> {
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
    let value =
        serde_json::from_str(&json).map_err(|_| Error::integrity("invalid reward rules"))?;
    Ok((version, parse_settings(&value)?))
}

/// The settings being edited (the newest version) and that version.
pub async fn earning_settings(
    conn: &mut SqliteConnection,
    at: Millis,
) -> Result<(i64, EarningSettings)> {
    ensure_rules(conn, at).await?;
    let (version, config, _, _) = latest(conn).await?;
    Ok((version, parse_settings(&config)?))
}

/// Saves a new rules version with these amounts and audits the change
/// (`reward_rules.updated`, as v1 does). Every other rule is carried over.
/// Saving the same values writes nothing and returns the current version.
pub async fn save_earning_settings(
    conn: &mut SqliteConnection,
    next: &EarningSettings,
    actor: &str,
    at: Millis,
) -> Result<i64> {
    // Never storable (below the minimum or past exact integers): refused
    // up front. The editor limits are checked against the current version
    // inside the savepoint, for the changed fields only.
    if FIELDS
        .iter()
        .zip(next.values())
        .any(|(f, v)| !(f.min..=suit_core::MAX_EXACT).contains(&v))
    {
        next.validate()?;
    }
    let mut tx = savepoint(conn).await?;
    let result = save_in(&mut tx, next, actor, at).await;
    finish(tx, result).await
}

async fn save_in(
    conn: &mut SqliteConnection,
    next: &EarningSettings,
    actor: &str,
    at: Millis,
) -> Result<i64> {
    ensure_rules(conn, at).await?;
    let (version, mut config, created_at, created_by) = latest(conn).await?;
    let current = parse_settings(&config)?;
    if current == *next {
        return Ok(version);
    }
    next.validate_changes(Some(&current))?;
    // v1 review T3: versions take effect in time order, never at the same
    // millisecond as a decision already saved.
    if created_by != "system" && at <= created_at {
        return Err(Error::new(
            ErrorCode::InvalidArgument,
            "the clock is behind the latest rules version",
        ));
    }
    let mut changes = serde_json::Map::new();
    for ((field, before), after) in FIELDS.iter().zip(current.values()).zip(next.values()) {
        set_path(&mut config, field.path, after)?;
        if before != after {
            changes.insert(
                field.name.into(),
                json!({ "before": before, "after": after }),
            );
        }
    }
    let to = version + 1;
    set_path(&mut config, &["version"], to)?;
    sqlx::query(
        "INSERT INTO reward_rules (version, config_json, created_at, created_by) VALUES (?, ?, ?, ?)",
    )
    .bind(to)
    .bind(config.to_string())
    .bind(at)
    .bind(actor)
    .execute(&mut *conn)
    .await
    .map_err(db_err)?;
    let target = to.to_string();
    write_audit(
        conn,
        &AuditEntry {
            action: "reward_rules.updated",
            actor,
            target_type: Some("reward_rules"),
            target_id: Some(&target),
            payload: json!({
                "fromVersion": version,
                "toVersion": to,
                "paidAdvantageToggles": {},
                "earningChanges": Value::Object(changes),
            }),
            at,
        },
    )
    .await?;
    Ok(to)
}
