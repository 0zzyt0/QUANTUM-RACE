//! SQP-061: the QC and Tickets earning switches (v1 `setEarningControl`).

use serde_json::Value;
use sqlx::{SqliteConnection, SqlitePool};
use suit_core::{DataEnvironment, ErrorCode};
use suit_db::{OpenOptions, open_database};
use suit_economy::settings::{earning_enabled_at, earning_enabled_now};
use suit_economy::{EarningControls, EarningKind, audit, earning_controls, set_earning_control};

const T0: i64 = 1_765_700_000_000;

async fn pool(environment: DataEnvironment) -> (tempfile::TempDir, SqlitePool) {
    let dir = tempfile::tempdir().unwrap();
    let mut o = OpenOptions::new(dir.path().join("suit.sqlite"), environment);
    o.now = Some(T0);
    let db = open_database(o).await.unwrap();
    (dir, db.pool)
}

async fn changes(c: &mut SqliteConnection) -> Vec<(String, String, String, i64, String)> {
    sqlx::query_as(
        "SELECT actor, target_type, target_id, created_at, payload_json FROM audit_logs \
         WHERE action = 'earning.control_changed' ORDER BY id",
    )
    .fetch_all(&mut *c)
    .await
    .unwrap()
}

async fn stored(c: &mut SqliteConnection) -> Option<Value> {
    let raw: Option<String> = sqlx::query_scalar(
        "SELECT value_json FROM application_settings WHERE key = 'earning_controls'",
    )
    .fetch_optional(&mut *c)
    .await
    .unwrap();
    raw.map(|s| serde_json::from_str(&s).unwrap())
}

const OFF: EarningControls = EarningControls {
    qc: false,
    tickets: false,
};

#[tokio::test]
async fn production_starts_paused_and_the_owner_can_turn_each_switch_on() {
    let (_d, pool) = pool(DataEnvironment::Production).await;
    let mut c = pool.acquire().await.unwrap();
    assert_eq!(earning_controls(&mut c).await.unwrap(), OFF);
    assert_eq!(stored(&mut c).await, None);

    let after = set_earning_control(&mut c, EarningKind::Qc, true, "owner", T0 + 10)
        .await
        .unwrap();
    assert_eq!(
        after,
        EarningControls {
            qc: true,
            tickets: false
        }
    );
    assert_eq!(earning_controls(&mut c).await.unwrap(), after);
    assert_eq!(
        stored(&mut c).await,
        Some(serde_json::json!({ "qp": true, "tickets": false }))
    );

    let rows = changes(&mut c).await;
    assert_eq!(rows.len(), 1);
    let (actor, target_type, target_id, at, payload) = &rows[0];
    assert_eq!(
        (
            actor.as_str(),
            target_type.as_str(),
            target_id.as_str(),
            *at
        ),
        ("owner", "earning_controls", "qp", T0 + 10)
    );
    let payload: Value = serde_json::from_str(payload).unwrap();
    assert_eq!(
        payload,
        serde_json::json!({
            "before": { "qp": false, "tickets": false },
            "after": { "qp": true, "tickets": false },
            "afterDrawCommitment": false,
        })
    );
    assert_eq!(audit::verify_audit_chain(&mut c).await.unwrap(), None);

    set_earning_control(&mut c, EarningKind::Tickets, true, "owner", T0 + 20)
        .await
        .unwrap();
    assert!(
        earning_enabled_now(&mut c, EarningKind::Tickets)
            .await
            .unwrap()
    );
}

#[tokio::test]
async fn demo_starts_on_and_can_be_paused_and_resumed_with_history() {
    let (_d, pool) = pool(DataEnvironment::Demo).await;
    let mut c = pool.acquire().await.unwrap();
    assert_eq!(
        earning_controls(&mut c).await.unwrap(),
        EarningControls {
            qc: true,
            tickets: true
        }
    );
    set_earning_control(&mut c, EarningKind::Qc, false, "owner", T0 + 100)
        .await
        .unwrap();
    set_earning_control(&mut c, EarningKind::Qc, true, "owner", T0 + 200)
        .await
        .unwrap();

    // The history rebuilds the switch at any instant.
    for (t, on) in [(T0 + 50, true), (T0 + 150, false), (T0 + 250, true)] {
        assert_eq!(
            earning_enabled_at(&mut c, EarningKind::Qc, t)
                .await
                .unwrap(),
            on,
            "at {t}"
        );
    }
    // Tickets were never touched.
    assert!(
        earning_enabled_at(&mut c, EarningKind::Tickets, T0 + 150)
            .await
            .unwrap()
    );
    assert_eq!(changes(&mut c).await.len(), 2);
}

#[tokio::test]
async fn setting_the_current_value_writes_nothing() {
    let (_d, pool) = pool(DataEnvironment::Production).await;
    let mut c = pool.acquire().await.unwrap();
    let r = set_earning_control(&mut c, EarningKind::Tickets, false, "owner", T0 + 1)
        .await
        .unwrap();
    assert_eq!(r, OFF);
    assert!(changes(&mut c).await.is_empty());
    assert_eq!(stored(&mut c).await, None);
}

#[tokio::test]
async fn a_change_dated_before_the_latest_one_is_refused_and_changes_nothing() {
    let (_d, pool) = pool(DataEnvironment::Production).await;
    let mut c = pool.acquire().await.unwrap();
    set_earning_control(&mut c, EarningKind::Qc, true, "owner", T0 + 500)
        .await
        .unwrap();
    let e = set_earning_control(&mut c, EarningKind::Qc, false, "owner", T0 + 400)
        .await
        .unwrap_err();
    assert_eq!(e.code, ErrorCode::InvalidArgument);
    assert!(earning_enabled_now(&mut c, EarningKind::Qc).await.unwrap());
    assert_eq!(changes(&mut c).await.len(), 1);
    // The other switch has its own history.
    set_earning_control(&mut c, EarningKind::Tickets, true, "owner", T0 + 400)
        .await
        .unwrap();
}

#[tokio::test]
async fn a_change_while_a_draw_is_committed_is_flagged() {
    let (_d, pool) = pool(DataEnvironment::Production).await;
    let mut c = pool.acquire().await.unwrap();
    sqlx::query(
        "INSERT INTO giveaway_seasons(id,name,state,opens_at,closes_at,draw_at,timezone,created_at,updated_at) \
         VALUES (1,'S','OPEN',1,2,3,'Europe/Madrid',1,1)",
    )
    .execute(&mut *c)
    .await
    .unwrap();
    sqlx::query(
        "INSERT INTO giveaway_commitments VALUES(1,1,'draw','a','b',1,2,'chain','3','{}','hash','production',1,'owner')",
    )
    .execute(&mut *c)
    .await
    .unwrap();
    set_earning_control(&mut c, EarningKind::Qc, true, "owner", T0 + 10)
        .await
        .unwrap();
    let rows = changes(&mut c).await;
    let payload: Value = serde_json::from_str(&rows[0].4).unwrap();
    assert_eq!(payload["afterDrawCommitment"], Value::Bool(true));
}
