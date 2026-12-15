//! SQP-008: the QC amounts chosen in Settings (owner decision, 2026-12-14).

use serde_json::Value;
use sqlx::SqlitePool;
use suit_core::{DataEnvironment, ErrorCode};
use suit_db::{OpenOptions, open_database};
use suit_economy::{
    EarningSettings, Op, active_rules, audit, convert_qc_to_tickets, credit_qc, earning_settings,
    save_earning_settings,
};

const T0: i64 = 1_765_700_000_000;

async fn pool() -> (tempfile::TempDir, SqlitePool) {
    let dir = tempfile::tempdir().unwrap();
    let mut o = OpenOptions::new(dir.path().join("suit.sqlite"), DataEnvironment::Demo);
    o.now = Some(T0);
    let db = open_database(o).await.unwrap();
    (dir, db.pool)
}

/// The v1 defaults SUIT seeds, plus 1 QC per bit.
const DEFAULTS: EarningSettings = EarningSettings {
    qc_per_minute: 10,
    interval_minutes: 5,
    qc_per_bit: 1,
    qc_per_gift_sub: 200,
    qc_per_ticket: 1000,
};

#[tokio::test]
async fn defaults_come_from_the_seeded_v1_rules() {
    let (_d, pool) = pool().await;
    let mut c = pool.acquire().await.unwrap();
    assert_eq!(earning_settings(&mut c, T0).await.unwrap(), (1, DEFAULTS));
}

#[tokio::test]
async fn saving_writes_a_new_audited_version_and_keeps_other_rules() {
    let (_d, pool) = pool().await;
    let mut c = pool.acquire().await.unwrap();
    earning_settings(&mut c, T0).await.unwrap();
    let next = EarningSettings {
        qc_per_minute: 25,
        qc_per_bit: 3,
        qc_per_ticket: 2000,
        ..DEFAULTS
    };
    assert_eq!(
        save_earning_settings(&mut c, &next, "owner", T0 + 10)
            .await
            .unwrap(),
        2
    );
    assert_eq!(earning_settings(&mut c, T0 + 10).await.unwrap(), (2, next));

    // The rest of the v1 document is carried over and the version matches.
    let json: String = sqlx::query_scalar("SELECT config_json FROM reward_rules WHERE version = 2")
        .fetch_one(&mut *c)
        .await
        .unwrap();
    let v: Value = serde_json::from_str(&json).unwrap();
    assert_eq!(v["version"], 2);
    assert_eq!(v["presence"]["giveawayQpPerMinute"], 25);
    assert_eq!(v["suit"]["qcPerBit"], 3);
    assert_eq!(v["tickets"]["unifiedQp"], true);
    assert_eq!(v["quiz"]["podiumTickets"]["first"], 6);
    assert_eq!(v["timezone"], "Europe/Madrid");

    let (actor, payload): (String, String) = sqlx::query_as(
        "SELECT actor, payload_json FROM audit_logs WHERE action = 'reward_rules.updated'",
    )
    .fetch_one(&mut *c)
    .await
    .unwrap();
    assert_eq!(actor, "owner");
    let p: Value = serde_json::from_str(&payload).unwrap();
    assert_eq!(
        (p["fromVersion"].clone(), p["toVersion"].clone()),
        (1.into(), 2.into())
    );
    assert_eq!(
        p["earningChanges"],
        serde_json::json!({
            "qcPerMinute": {"before": 10, "after": 25},
            "qcPerBit": {"before": 1, "after": 3},
            "qcPerTicket": {"before": 1000, "after": 2000},
        })
    );
    assert_eq!(audit::verify_audit_chain(&mut c).await.unwrap(), None);

    // Same values again: nothing new.
    assert_eq!(
        save_earning_settings(&mut c, &next, "owner", T0 + 20)
            .await
            .unwrap(),
        2
    );
    let versions: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM reward_rules")
        .fetch_one(&mut *c)
        .await
        .unwrap();
    assert_eq!(versions, 2);
}

#[tokio::test]
async fn out_of_range_values_name_the_field_and_change_nothing() {
    let (_d, pool) = pool().await;
    let mut c = pool.acquire().await.unwrap();
    for (bad, field) in [
        (
            EarningSettings {
                qc_per_minute: -1,
                ..DEFAULTS
            },
            "qcPerMinute",
        ),
        (
            EarningSettings {
                qc_per_minute: 100_001,
                ..DEFAULTS
            },
            "qcPerMinute",
        ),
        (
            EarningSettings {
                interval_minutes: 0,
                ..DEFAULTS
            },
            "intervalMinutes",
        ),
        (
            EarningSettings {
                interval_minutes: 61,
                ..DEFAULTS
            },
            "intervalMinutes",
        ),
        (
            EarningSettings {
                qc_per_bit: 1_001,
                ..DEFAULTS
            },
            "qcPerBit",
        ),
        (
            EarningSettings {
                qc_per_gift_sub: -5,
                ..DEFAULTS
            },
            "qcPerGiftSub",
        ),
        (
            EarningSettings {
                qc_per_ticket: 0,
                ..DEFAULTS
            },
            "qcPerTicket",
        ),
    ] {
        let e = save_earning_settings(&mut c, &bad, "owner", T0 + 10)
            .await
            .unwrap_err();
        assert_eq!(e.code, ErrorCode::InvalidArgument, "{field}");
        assert_eq!(e.details.unwrap()["field"], field);
    }
    assert_eq!(earning_settings(&mut c, T0).await.unwrap(), (1, DEFAULTS));
}

#[tokio::test]
async fn a_clock_behind_the_last_decision_is_refused() {
    let (_d, pool) = pool().await;
    let mut c = pool.acquire().await.unwrap();
    let a = EarningSettings {
        qc_per_minute: 20,
        ..DEFAULTS
    };
    let b = EarningSettings {
        qc_per_minute: 30,
        ..DEFAULTS
    };
    save_earning_settings(&mut c, &a, "owner", T0 + 100)
        .await
        .unwrap();
    for at in [T0 + 100, T0 + 50] {
        let e = save_earning_settings(&mut c, &b, "owner", at)
            .await
            .unwrap_err();
        assert_eq!(e.code, ErrorCode::InvalidArgument);
    }
    assert_eq!(earning_settings(&mut c, T0 + 200).await.unwrap(), (2, a));
}

/// A new Ticket price applies to redemptions after the save, never before.
#[tokio::test]
async fn the_ticket_price_follows_the_version_in_force() {
    let (_d, pool) = pool().await;
    let mut c = pool.acquire().await.unwrap();
    let id = sqlx::query(
        "INSERT INTO users (twitch_user_id, login, display_name, is_follower, created_at, updated_at) \
         VALUES ('1', 'pilot', 'pilot', 1, ?, ?)",
    )
    .bind(T0)
    .bind(T0)
    .execute(&mut *c)
    .await
    .unwrap()
    .last_insert_rowid();
    let op = |event_id| Op {
        event_id,
        actor: "test",
        source: "presence",
        reason: None,
        at: T0,
    };
    credit_qc(&mut c, id, 10_000, op("seed")).await.unwrap();
    let cheaper = EarningSettings {
        qc_per_ticket: 500,
        ..DEFAULTS
    };
    save_earning_settings(&mut c, &cheaper, "owner", T0 + 1_000)
        .await
        .unwrap();

    assert_eq!(
        active_rules(&mut c, T0 + 999).await.unwrap().qc_per_ticket,
        1000
    );
    let before = convert_qc_to_tickets(&mut c, id, 1, "chat:a", "chat", T0 + 999)
        .await
        .unwrap();
    assert_eq!(before.qc_spent, 1000);
    let after = convert_qc_to_tickets(&mut c, id, 1, "chat:b", "chat", T0 + 1_000)
        .await
        .unwrap();
    assert_eq!(after.qc_spent, 500);
}

/// Rules written by v1 have no `suit.qcPerBit`: the default applies.
#[test]
fn v1_rules_without_the_suit_key_read_the_default_bit_rate() {
    let v: Value = serde_json::from_str(suit_economy::settings::DEFAULT_RULES_JSON).unwrap();
    assert!(v.get("suit").is_none());
    assert_eq!(suit_economy::earning::parse_settings(&v).unwrap(), DEFAULTS);
}

/// ChatGPT's #97 review: v1 sets no upper bound on these amounts. A file
/// imported from v1 with a value above an editor limit still reads, and the
/// streamer can edit the other fields without being forced to change it.
#[tokio::test]
async fn v1_values_above_the_editor_limits_still_read_and_stay_editable() {
    let (_dir, pool) = pool().await;
    let mut c = pool.acquire().await.unwrap();
    let (version, _) = earning_settings(&mut c, T0).await.unwrap();
    let json: String = sqlx::query_scalar("SELECT config_json FROM reward_rules WHERE version = ?")
        .bind(version)
        .fetch_one(&mut *c)
        .await
        .unwrap();
    let mut config: serde_json::Value = serde_json::from_str(&json).unwrap();
    config["presence"]["giveawayQpPerMinute"] = serde_json::json!(250_000);
    config["version"] = serde_json::json!(version + 1);
    sqlx::query(
        "INSERT INTO reward_rules (version, config_json, created_at, created_by) VALUES (?, ?, ?, 'v1-import')",
    )
    .bind(version + 1)
    .bind(config.to_string())
    .bind(T0 + 1)
    .execute(&mut *c)
    .await
    .unwrap();

    let (_, current) = earning_settings(&mut c, T0 + 2).await.unwrap();
    assert_eq!(current.qc_per_minute, 250_000);
    // Another field changes; the imported value is kept as it is.
    let next = EarningSettings {
        qc_per_ticket: 2_000,
        ..current
    };
    let saved = save_earning_settings(&mut c, &next, "owner", T0 + 3)
        .await
        .unwrap();
    assert_eq!(
        earning_settings(&mut c, T0 + 4).await.unwrap(),
        (saved, next)
    );
    // Changing it is held to the editor limit.
    let too_much = EarningSettings {
        qc_per_minute: 250_001,
        ..next
    };
    let e = save_earning_settings(&mut c, &too_much, "owner", T0 + 5)
        .await
        .unwrap_err();
    assert_eq!(e.details.unwrap()["field"], "qcPerMinute");
    // A value no v1 file can hold is still refused.
    let negative = EarningSettings {
        qc_per_minute: -1,
        ..next
    };
    assert!(
        save_earning_settings(&mut c, &negative, "owner", T0 + 6)
            .await
            .is_err()
    );
}
