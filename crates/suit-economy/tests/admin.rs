//! SQP-062: balance administration (manual adjustments and resets).

use serde_json::Value;
use sqlx::{SqliteConnection, SqlitePool};
use suit_core::{DataEnvironment, ErrorCode};
use suit_db::{OpenOptions, open_database};
use suit_economy::{
    Applied, BalanceKind, ResetRequest, ResetSummary, adjust_balance, audit, balances,
    ensure_rules, reset_balances,
};

const T0: i64 = 1_765_700_000_000;

async fn pool(environment: DataEnvironment) -> (tempfile::TempDir, SqlitePool) {
    let dir = tempfile::tempdir().unwrap();
    let mut o = OpenOptions::new(dir.path().join("suit.sqlite"), environment);
    o.now = Some(T0);
    let db = open_database(o).await.unwrap();
    let mut c = db.pool.acquire().await.unwrap();
    ensure_rules(&mut c, T0).await.unwrap();
    (dir, db.pool)
}

async fn viewer(c: &mut SqliteConnection, id: &str) -> i64 {
    sqlx::query(
        "INSERT INTO users (twitch_user_id, login, display_name, is_follower, created_at, updated_at) \
         VALUES (?, ?, ?, 1, ?, ?)",
    )
    .bind(id)
    .bind(format!("pilot{id}"))
    .bind(format!("Pilot{id}"))
    .bind(T0)
    .bind(T0)
    .execute(&mut *c)
    .await
    .unwrap()
    .last_insert_rowid()
}

async fn adjust(
    c: &mut SqliteConnection,
    user: i64,
    kind: BalanceKind,
    delta: i64,
    event: &str,
) -> suit_core::Result<Applied> {
    adjust_balance(c, user, kind, delta, "corrección", "owner", event, T0 + 1).await
}

async fn audits(c: &mut SqliteConnection, action: &str) -> Vec<Value> {
    let rows: Vec<String> =
        sqlx::query_scalar("SELECT payload_json FROM audit_logs WHERE action = ? ORDER BY id")
            .bind(action)
            .fetch_all(&mut *c)
            .await
            .unwrap();
    rows.iter()
        .map(|r| serde_json::from_str(r).unwrap())
        .collect()
}

#[tokio::test]
async fn adjustments_add_and_remove_qc_and_tickets_with_audit() {
    let (_d, pool) = pool(DataEnvironment::Demo).await;
    let mut c = pool.acquire().await.unwrap();
    let u = viewer(&mut c, "1").await;

    assert_eq!(
        adjust(&mut c, u, BalanceKind::Qc, 500, "e1").await.unwrap(),
        Applied::Applied
    );
    adjust(&mut c, u, BalanceKind::Qc, -200, "e2")
        .await
        .unwrap();
    adjust(&mut c, u, BalanceKind::Tickets, 7, "e3")
        .await
        .unwrap();
    adjust(&mut c, u, BalanceKind::Tickets, -2, "e4")
        .await
        .unwrap();
    let w = balances(&mut c, u).await.unwrap();
    assert_eq!((w.qc, w.tickets), (300, 5));

    // A retry with the same event id changes nothing.
    assert_eq!(
        adjust(&mut c, u, BalanceKind::Qc, 500, "e1").await.unwrap(),
        Applied::Duplicate
    );
    assert_eq!(balances(&mut c, u).await.unwrap().qc, 300);

    let qc = audits(&mut c, "qp.manual_adjustment").await;
    assert_eq!(qc.len(), 2);
    assert_eq!(qc[0]["amount"], 500);
    assert_eq!(qc[1]["amount"], -200);
    assert_eq!(qc[0]["reason"], "corrección");
    let wallet = audits(&mut c, "wallet.movement").await;
    assert_eq!(wallet.len(), 2);
    assert!(wallet.iter().all(|w| w["source"] == "admin_adjustment"));
    assert_eq!(audit::verify_audit_chain(&mut c).await.unwrap(), None);
}

#[tokio::test]
async fn adjustments_never_go_below_zero_and_need_a_reason() {
    let (_d, pool) = pool(DataEnvironment::Demo).await;
    let mut c = pool.acquire().await.unwrap();
    let u = viewer(&mut c, "1").await;
    adjust(&mut c, u, BalanceKind::Qc, 100, "e1").await.unwrap();

    let e = adjust(&mut c, u, BalanceKind::Qc, -101, "e2")
        .await
        .unwrap_err();
    assert_eq!(e.code, ErrorCode::InsufficientQp);
    let e = adjust(&mut c, u, BalanceKind::Tickets, -1, "e3")
        .await
        .unwrap_err();
    assert_eq!(e.code, ErrorCode::NegativeBalance);
    let e = adjust(&mut c, u, BalanceKind::Qc, 0, "e4")
        .await
        .unwrap_err();
    assert_eq!(e.code, ErrorCode::InvalidArgument);
    let e = adjust_balance(&mut c, u, BalanceKind::Qc, 5, " x ", "owner", "e5", T0)
        .await
        .unwrap_err();
    assert_eq!(e.code, ErrorCode::AuditReasonRequired);
    let long = "x".repeat(501);
    let e = adjust_balance(&mut c, u, BalanceKind::Qc, 5, &long, "owner", "e6", T0)
        .await
        .unwrap_err();
    assert_eq!(e.code, ErrorCode::InvalidArgument);
    let e = adjust(&mut c, 9999, BalanceKind::Qc, 5, "e7")
        .await
        .unwrap_err();
    assert_eq!(e.code, ErrorCode::NotFound);
    assert_eq!(balances(&mut c, u).await.unwrap().qc, 100);
}

#[tokio::test]
async fn adjustments_work_while_earnings_are_paused_in_production() {
    // Production starts with both switches OFF: corrections still apply.
    let (_d, pool) = pool(DataEnvironment::Production).await;
    let mut c = pool.acquire().await.unwrap();
    let u = viewer(&mut c, "1").await;
    adjust(&mut c, u, BalanceKind::Qc, 50, "e1").await.unwrap();
    assert_eq!(balances(&mut c, u).await.unwrap().qc, 50);
}

fn req<'a>(user: Option<i64>, qc: bool, tickets: bool, op: &'a str) -> ResetRequest<'a> {
    ResetRequest {
        user,
        qc,
        tickets,
        reason: "nueva temporada",
        actor: "owner",
        operation: op,
        at: T0 + 10,
    }
}

#[tokio::test]
async fn reset_one_viewer_or_everyone_through_audited_debits() {
    let (_d, pool) = pool(DataEnvironment::Demo).await;
    let mut c = pool.acquire().await.unwrap();
    let a = viewer(&mut c, "1").await;
    let b = viewer(&mut c, "2").await;
    let z = viewer(&mut c, "3").await;
    for u in [a, b] {
        adjust(&mut c, u, BalanceKind::Qc, 100, &format!("q{u}"))
            .await
            .unwrap();
        adjust(&mut c, u, BalanceKind::Tickets, 3, &format!("t{u}"))
            .await
            .unwrap();
    }

    let one = reset_balances(&mut c, req(Some(a), true, false, "op1"))
        .await
        .unwrap();
    assert_eq!(
        one,
        ResetSummary {
            users: 1,
            changed: 1
        }
    );
    let w = balances(&mut c, a).await.unwrap();
    assert_eq!((w.qc, w.tickets, w.lifetime_qc), (0, 3, 100));
    assert_eq!(balances(&mut c, b).await.unwrap().qc, 100);

    let all = reset_balances(&mut c, req(None, true, true, "op2"))
        .await
        .unwrap();
    // a: tickets; b: qc + tickets; z: nothing.
    assert_eq!(
        all,
        ResetSummary {
            users: 3,
            changed: 3
        }
    );
    for u in [a, b, z] {
        let w = balances(&mut c, u).await.unwrap();
        assert_eq!((w.qc, w.tickets), (0, 0));
    }

    let resets = audits(&mut c, "balances.reset").await;
    assert_eq!(resets.len(), 2);
    assert_eq!(resets[1]["operation"], "op2");
    assert_eq!(resets[1]["qp"], true);
    assert_eq!(resets[1]["wallet"], true);
    assert_eq!(resets[1]["users"], 3);
    assert_eq!(resets[1]["changed"], 3);
    // History stays: the credits are still in the ledger.
    let rows: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM quantum_transactions")
        .fetch_one(&mut *c)
        .await
        .unwrap();
    assert!(rows >= 4);
    assert_eq!(audit::verify_audit_chain(&mut c).await.unwrap(), None);
}

#[tokio::test]
async fn ticket_reset_is_demo_only_and_a_failed_reset_changes_nothing() {
    let (_d, pool) = pool(DataEnvironment::Production).await;
    let mut c = pool.acquire().await.unwrap();
    let u = viewer(&mut c, "1").await;
    adjust(&mut c, u, BalanceKind::Qc, 100, "q").await.unwrap();

    let e = reset_balances(&mut c, req(None, true, true, "op1"))
        .await
        .unwrap_err();
    assert_eq!(e.code, ErrorCode::InvalidStateTransition);
    assert_eq!(balances(&mut c, u).await.unwrap().qc, 100);
    assert!(audits(&mut c, "balances.reset").await.is_empty());

    // QC alone is allowed in production.
    let r = reset_balances(&mut c, req(None, true, false, "op2"))
        .await
        .unwrap();
    assert_eq!(
        r,
        ResetSummary {
            users: 1,
            changed: 1
        }
    );

    let e = reset_balances(&mut c, req(None, false, false, "op3"))
        .await
        .unwrap_err();
    assert_eq!(e.code, ErrorCode::InvalidArgument);
    let e = reset_balances(&mut c, req(Some(9999), true, false, "op4"))
        .await
        .unwrap_err();
    assert_eq!(e.code, ErrorCode::NotFound);
}

#[tokio::test]
async fn bank_set_and_bulk_credit_seize_and_zero_are_atomic_and_audited() {
    use suit_economy::{
        BulkBankAction, BulkBankRequest, BulkBankSummary, SetBalancesRequest, bulk_bank_action,
        set_viewer_balances,
    };

    let (_d, pool) = pool(DataEnvironment::Production).await;
    let mut c = pool.acquire().await.unwrap();
    let a = viewer(&mut c, "101").await;
    let b = viewer(&mut c, "102").await;

    // Set exact QC and Tickets on viewer A
    let w = set_viewer_balances(
        &mut c,
        SetBalancesRequest {
            user: a,
            target_qc: Some(500),
            target_tickets: Some(4),
            reason: "Ajuste inicial del banco",
            actor: "owner",
            operation: "set-1",
            at: T0 + 10,
        },
    )
    .await
    .unwrap();
    assert_eq!((w.qc, w.tickets), (500, 4));

    // Bulk credit ONLY live viewer "102" (+250 QC)
    let live_ids = vec!["102".to_owned()];
    let credited = bulk_bank_action(
        &mut c,
        BulkBankRequest {
            action: BulkBankAction::Credit {
                kind: BalanceKind::Qc,
                amount: 250,
            },
            only_twitch_ids: Some(&live_ids),
            reason: "Drop para usuarios activos en directo",
            actor: "owner",
            operation: "bulk-credit-1",
            at: T0 + 20,
        },
    )
    .await
    .unwrap();
    assert_eq!(
        credited,
        BulkBankSummary {
            users: 1,
            changed: 1,
            total_moved: 250,
        }
    );
    assert_eq!(balances(&mut c, a).await.unwrap().qc, 500);
    assert_eq!(balances(&mut c, b).await.unwrap().qc, 250);

    // Bulk seize 300 QC from ALL viewers: A loses 300 (->200), B clamps at 250 (->0)
    let seized = bulk_bank_action(
        &mut c,
        BulkBankRequest {
            action: BulkBankAction::Seize {
                kind: BalanceKind::Qc,
                amount: 300,
            },
            only_twitch_ids: None,
            reason: "Requisa global de prueba",
            actor: "owner",
            operation: "bulk-seize-1",
            at: T0 + 30,
        },
    )
    .await
    .unwrap();
    assert_eq!(
        seized,
        BulkBankSummary {
            users: 2,
            changed: 2,
            total_moved: 550,
        }
    );
    assert_eq!(balances(&mut c, a).await.unwrap().qc, 200);
    assert_eq!(balances(&mut c, b).await.unwrap().qc, 0);

    // Bulk zero all (QC + Tickets)
    let zeroed = bulk_bank_action(
        &mut c,
        BulkBankRequest {
            action: BulkBankAction::ZeroAll {
                qc: true,
                tickets: true,
            },
            only_twitch_ids: None,
            reason: "Reinicio de temporada",
            actor: "owner",
            operation: "bulk-zero-1",
            at: T0 + 40,
        },
    )
    .await
    .unwrap();
    assert_eq!(zeroed.users, 2);
    assert_eq!(zeroed.changed, 1);
    assert_eq!(balances(&mut c, a).await.unwrap().qc, 0);
    assert_eq!(balances(&mut c, a).await.unwrap().tickets, 0);
    assert_eq!(audit::verify_audit_chain(&mut c).await.unwrap(), None);
}
