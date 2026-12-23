//! SQP-003 acceptance tests (ADR-0023 §4 and the owner decisions of 2026-12-14).

use sqlx::{SqliteConnection, SqlitePool};
use suit_core::{DataEnvironment, ErrorCode, MAX_EXACT};
use suit_db::{OpenOptions, open_database};
use suit_economy::{
    ADMIN_ADJUSTMENT, Applied, Op, Purpose, Verdict, audit, balances, convert_qc_to_tickets,
    credit_qc, credit_tickets, debit_qc, debit_tickets, eligibility, set_quarantine,
};
use suit_economy::{MINIGAME_REFUND, refund_qc};

const T0: i64 = 1_765_700_000_000;

struct Env {
    _dir: tempfile::TempDir,
    pool: SqlitePool,
}

async fn env(environment: DataEnvironment) -> Env {
    let dir = tempfile::tempdir().unwrap();
    let mut o = OpenOptions::new(dir.path().join("suit.sqlite"), environment);
    o.now = Some(T0);
    let db = open_database(o).await.unwrap();
    Env {
        _dir: dir,
        pool: db.pool,
    }
}

async fn viewer(conn: &mut SqliteConnection, login: &str, follower: bool) -> i64 {
    sqlx::query(
        "INSERT INTO users (twitch_user_id, login, display_name, is_follower, created_at, updated_at) \
         VALUES (?, ?, ?, ?, ?, ?)",
    )
    .bind(format!("id-{login}"))
    .bind(login)
    .bind(login)
    .bind(follower)
    .bind(T0)
    .bind(T0)
    .execute(&mut *conn)
    .await
    .unwrap()
    .last_insert_rowid()
}

fn op<'a>(event_id: &'a str, source: &'a str) -> Op<'a> {
    Op {
        event_id,
        actor: "test",
        source,
        reason: None,
        at: T0,
    }
}

fn admin<'a>(event_id: &'a str) -> Op<'a> {
    Op {
        event_id,
        actor: "owner",
        source: ADMIN_ADJUSTMENT,
        reason: Some("manual correction"),
        at: T0,
    }
}

/// A follower with `giveaway` QC earned in SUIT and `loyalty` QC from v1.
async fn funded(conn: &mut SqliteConnection, login: &str, giveaway: i64, loyalty: i64) -> i64 {
    let id = viewer(conn, login, true).await;
    if giveaway > 0 {
        credit_qc(
            conn,
            id,
            giveaway,
            op(&format!("seed-g-{login}"), "presence"),
        )
        .await
        .unwrap();
    }
    if loyalty > 0 {
        sqlx::query(
            "INSERT INTO quantum_transactions (event_id, user_id, kind, amount, source, rule_version, actor, created_at) \
             VALUES (?, ?, 'loyalty', ?, 'presence', 1, 'v1', ?)",
        )
        .bind(format!("seed-l-{login}"))
        .bind(id)
        .bind(loyalty)
        .bind(T0)
        .execute(&mut *conn)
        .await
        .unwrap();
        sqlx::query("UPDATE quantum_balances SET loyalty_qp = loyalty_qp + ?1, lifetime_loyalty_qp = lifetime_loyalty_qp + ?1 WHERE user_id = ?2")
            .bind(loyalty)
            .bind(id)
            .execute(&mut *conn)
            .await
            .unwrap();
    }
    id
}

#[tokio::test]
async fn canjear_5_takes_5000_qc_and_gives_5_tickets() {
    let e = env(DataEnvironment::Demo).await;
    let mut tx = e.pool.begin().await.unwrap();
    let id = funded(&mut tx, "pilot", 4_000, 2_000).await;

    let r = convert_qc_to_tickets(&mut tx, id, 5, "chat:msg-1", "chat", T0)
        .await
        .unwrap();
    assert_eq!(r.applied, Applied::Applied);
    assert_eq!(
        (r.tickets, r.qc_spent, r.ticket_balance, r.qc_balance),
        (5, 5_000, 5, 1_000)
    );

    // Giveaway bucket first, then loyalty (QR-064), with the v1 ledger keys.
    let w = balances(&mut tx, id).await.unwrap();
    assert_eq!(
        (w.qc, w.giveaway_qc, w.loyalty_qc, w.tickets),
        (1_000, 0, 1_000, 5)
    );
    let rows: Vec<(String, i64, String)> = sqlx::query_as(
        "SELECT event_id, amount, source FROM quantum_transactions WHERE amount < 0 ORDER BY id",
    )
    .fetch_all(&mut *tx)
    .await
    .unwrap();
    assert_eq!(
        rows,
        vec![
            (
                "redeem:chat:msg-1:g".into(),
                -4_000,
                "ticket_redemption".into()
            ),
            (
                "redeem:chat:msg-1:l".into(),
                -1_000,
                "ticket_redemption".into()
            ),
        ]
    );
    let wallet: (String, i64, String, String) = sqlx::query_as(
        "SELECT event_id, amount, source, reference FROM ticket_wallet_transactions",
    )
    .fetch_one(&mut *tx)
    .await
    .unwrap();
    assert_eq!(
        wallet,
        (
            "wallet:redeem:chat:msg-1".into(),
            5,
            "redeem_qp".into(),
            "chat:msg-1".into()
        )
    );
    tx.commit().await.unwrap();
}

#[tokio::test]
async fn conversion_replays_are_idempotent_and_conflicts_refused() {
    let e = env(DataEnvironment::Demo).await;
    let mut c = e.pool.acquire().await.unwrap();
    let id = funded(&mut c, "pilot", 10_000, 0).await;
    convert_qc_to_tickets(&mut c, id, 2, "chat:m", "chat", T0)
        .await
        .unwrap();
    let again = convert_qc_to_tickets(&mut c, id, 2, "chat:m", "chat", T0)
        .await
        .unwrap();
    assert_eq!(again.applied, Applied::Duplicate);
    assert_eq!((again.ticket_balance, again.qc_balance), (2, 8_000));
    let err = convert_qc_to_tickets(&mut c, id, 3, "chat:m", "chat", T0)
        .await
        .unwrap_err();
    assert_eq!(err.code, ErrorCode::Conflict);
    assert_eq!(balances(&mut c, id).await.unwrap().tickets, 2);
}

#[tokio::test]
async fn failed_conversion_writes_nothing() {
    let e = env(DataEnvironment::Demo).await;
    let mut c = e.pool.acquire().await.unwrap();
    let id = funded(&mut c, "pilot", 4_999, 0).await;
    let before: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM audit_logs")
        .fetch_one(&mut *c)
        .await
        .unwrap();
    let mut tx = sqlx::Connection::begin(&mut *c).await.unwrap();
    let err = convert_qc_to_tickets(&mut tx, id, 5, "chat:m", "chat", T0)
        .await
        .unwrap_err();
    assert_eq!(err.code, ErrorCode::InsufficientQp);
    tx.rollback().await.unwrap();
    let w = balances(&mut c, id).await.unwrap();
    assert_eq!((w.qc, w.tickets), (4_999, 0));
    let after: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM audit_logs")
        .fetch_one(&mut *c)
        .await
        .unwrap();
    assert_eq!(before, after);
}

#[tokio::test]
async fn conversion_bounds() {
    let e = env(DataEnvironment::Demo).await;
    let mut c = e.pool.acquire().await.unwrap();
    let id = funded(&mut c, "pilot", 10_000, 0).await;
    for n in [0, -1, 1_001] {
        let err = convert_qc_to_tickets(&mut c, id, n, "chat:m", "chat", T0)
            .await
            .unwrap_err();
        assert_eq!(err.code, ErrorCode::InvalidArgument, "count {n}");
    }
}

#[tokio::test]
async fn only_followers_own_a_wallet() {
    let e = env(DataEnvironment::Demo).await;
    let mut c = e.pool.acquire().await.unwrap();
    let guest = viewer(&mut c, "guest", false).await;
    let err = credit_qc(&mut c, guest, 10, op("p1", "presence"))
        .await
        .unwrap_err();
    assert_eq!(err.code, ErrorCode::NotFollower);
    let err = convert_qc_to_tickets(&mut c, guest, 1, "chat:g", "chat", T0)
        .await
        .unwrap_err();
    assert_eq!(err.code, ErrorCode::NotFollower);
    let err = credit_tickets(&mut c, guest, 1, op("t1", "quiz"))
        .await
        .unwrap_err();
    assert_eq!(err.code, ErrorCode::NotFollower);
}

#[tokio::test]
async fn eligibility_matrix() {
    let e = env(DataEnvironment::Demo).await;
    let mut c = e.pool.acquire().await.unwrap();
    let follower = viewer(&mut c, "follower", true).await;
    let guest = viewer(&mut c, "guest", false).await;
    let jailed = viewer(&mut c, "jailed", true).await;
    let jailed_guest = viewer(&mut c, "jailedguest", false).await;
    let banned = viewer(&mut c, "banned", true).await;
    for (u, ev) in [(jailed, "q1"), (jailed_guest, "q2")] {
        set_quarantine(&mut c, u, true, ev, "suspicious bot", "owner", T0)
            .await
            .unwrap();
    }
    sqlx::query("INSERT INTO application_settings (key, value_json, updated_at) VALUES ('earning_blacklist_v1', ?, ?)")
        .bind(r#"[{"login":"banned","twitchUserId":"id-banned","at":1}]"#)
        .bind(T0)
        .execute(&mut *c)
        .await
        .unwrap();

    use Purpose::*;
    use Verdict::*;
    let public = Giveaway { public: true };
    let private = Giveaway { public: false };
    let cases = [
        (follower, public, Allowed),
        (follower, private, Allowed),
        (follower, Minigame, Allowed),
        (guest, public, AllowedAsGuest),
        (guest, private, NotFollower),
        (guest, Minigame, NotFollower),
        (guest, WalletQuery, NotFollower),
        // Quarantine blocks QC, Tickets and every giveaway, public ones too.
        (jailed, public, Quarantined),
        (jailed, private, Quarantined),
        (jailed, Earn, Quarantined),
        (jailed, Spend, Quarantined),
        (jailed, Minigame, Quarantined),
        (jailed, WalletQuery, Allowed),
        (jailed_guest, public, Quarantined),
        (banned, public, Blacklisted),
        (banned, WalletQuery, Blacklisted),
    ];
    for (u, purpose, expected) in cases {
        assert_eq!(
            eligibility(&mut c, u, purpose).await.unwrap(),
            expected,
            "{u} {purpose:?}"
        );
    }
}

#[tokio::test]
async fn quarantined_viewers_cannot_use_qc_or_tickets() {
    let e = env(DataEnvironment::Demo).await;
    let mut c = e.pool.acquire().await.unwrap();
    let id = funded(&mut c, "pilot", 5_000, 0).await;
    credit_tickets(&mut c, id, 3, op("quiz-1", "quiz"))
        .await
        .unwrap();
    set_quarantine(&mut c, id, true, "q1", "suspicious bot", "owner", T0)
        .await
        .unwrap();

    for err in [
        credit_qc(&mut c, id, 10, op("p", "presence"))
            .await
            .unwrap_err(),
        debit_qc(&mut c, id, 10, op("fee", "minigame_fee"))
            .await
            .unwrap_err(),
        convert_qc_to_tickets(&mut c, id, 1, "chat:x", "chat", T0)
            .await
            .unwrap_err(),
        credit_tickets(&mut c, id, 1, op("quiz-2", "quiz"))
            .await
            .unwrap_err(),
        debit_tickets(&mut c, id, 1, op("spend", "minigame_fee"))
            .await
            .unwrap_err(),
    ] {
        assert_eq!(err.code, ErrorCode::Quarantined);
    }
    let w = balances(&mut c, id).await.unwrap();
    assert_eq!((w.qc, w.tickets), (5_000, 3));

    set_quarantine(&mut c, id, false, "q2", "verified viewer", "owner", T0 + 1)
        .await
        .unwrap();
    convert_qc_to_tickets(&mut c, id, 1, "chat:y", "chat", T0 + 1)
        .await
        .unwrap();
    assert_eq!(balances(&mut c, id).await.unwrap().tickets, 4);
}

#[tokio::test]
async fn quarantine_log_is_append_only_and_audited() {
    let e = env(DataEnvironment::Demo).await;
    let mut c = e.pool.acquire().await.unwrap();
    let id = viewer(&mut c, "pilot", true).await;
    let err = set_quarantine(&mut c, id, true, "q0", "no", "owner", T0)
        .await
        .unwrap_err();
    assert_eq!(err.code, ErrorCode::AuditReasonRequired);
    assert_eq!(
        set_quarantine(&mut c, id, true, "q1", "bot account", "owner", T0)
            .await
            .unwrap(),
        Applied::Applied
    );
    assert_eq!(
        set_quarantine(&mut c, id, true, "q1", "bot account", "owner", T0)
            .await
            .unwrap(),
        Applied::Duplicate
    );
    let err = set_quarantine(&mut c, id, true, "q2", "bot account", "owner", T0)
        .await
        .unwrap_err();
    assert_eq!(err.code, ErrorCode::InvalidStateTransition);
    let err = set_quarantine(&mut c, id, false, "q1", "bot account", "owner", T0)
        .await
        .unwrap_err();
    assert_eq!(err.code, ErrorCode::Conflict);

    // The database refuses rewrites and no-op rows even without the service.
    for sql in [
        "UPDATE suit_viewer_quarantine_events SET action = 'release'",
        "DELETE FROM suit_viewer_quarantine_events",
        "INSERT OR REPLACE INTO suit_viewer_quarantine_events (id, event_id, user_id, action, reason, actor, created_at) \
         SELECT id, event_id, user_id, 'release', reason, actor, created_at FROM suit_viewer_quarantine_events",
    ] {
        assert!(sqlx::query(sql).execute(&mut *c).await.is_err(), "{sql}");
    }
    let dup = sqlx::query(
        "INSERT INTO suit_viewer_quarantine_events (event_id, user_id, action, reason, actor, created_at) \
         VALUES ('raw', ?, 'quarantine', 'again', 'sql', 1)",
    )
    .bind(id)
    .execute(&mut *c)
    .await
    .unwrap_err();
    assert!(dup.to_string().contains("INTEGRITY_ERROR"));

    let actions: Vec<String> = sqlx::query_scalar("SELECT action FROM audit_logs ORDER BY id")
        .fetch_all(&mut *c)
        .await
        .unwrap();
    assert_eq!(actions, vec!["viewer.quarantined"]);
    assert_eq!(audit::verify_audit_chain(&mut c).await.unwrap(), None);
}

#[tokio::test]
async fn admin_adjustments_need_a_reason_and_are_audited() {
    let e = env(DataEnvironment::Demo).await;
    let mut c = e.pool.acquire().await.unwrap();
    let id = funded(&mut c, "pilot", 300, 700).await;
    set_quarantine(&mut c, id, true, "q1", "under review", "owner", T0)
        .await
        .unwrap();

    let mut no_reason = admin("adj-0");
    no_reason.reason = None;
    let err = credit_qc(&mut c, id, 5, no_reason).await.unwrap_err();
    assert_eq!(err.code, ErrorCode::AuditReasonRequired);

    // Manual corrections are not earnings: allowed for quarantined viewers.
    credit_qc(&mut c, id, 100, admin("adj-1")).await.unwrap();
    assert_eq!(
        debit_qc(&mut c, id, 500, admin("adj-2")).await.unwrap(),
        Applied::Applied
    );
    assert_eq!(
        debit_qc(&mut c, id, 500, admin("adj-2")).await.unwrap(),
        Applied::Duplicate
    );
    let w = balances(&mut c, id).await.unwrap();
    assert_eq!((w.giveaway_qc, w.loyalty_qc), (0, 600));
    let audits: Vec<(String, String)> = sqlx::query_as(
        "SELECT action, payload_json FROM audit_logs WHERE action = 'qp.manual_adjustment' ORDER BY id",
    )
    .fetch_all(&mut *c)
    .await
    .unwrap();
    assert_eq!(audits.len(), 3);
    assert!(
        audits[1].1.contains(r#""eventId":"adj-2:g""#),
        "{}",
        audits[1].1
    );
    assert_eq!(audit::verify_audit_chain(&mut c).await.unwrap(), None);
}

#[tokio::test]
async fn production_starts_paused_and_without_wallet() {
    let e = env(DataEnvironment::Production).await;
    let mut c = e.pool.acquire().await.unwrap();
    let id = viewer(&mut c, "pilot", true).await;
    let err = credit_qc(&mut c, id, 10, op("p", "presence"))
        .await
        .unwrap_err();
    assert_eq!(err.code, ErrorCode::EarningPaused);
    credit_qc(&mut c, id, 5_000, admin("adj")).await.unwrap();
    let err = convert_qc_to_tickets(&mut c, id, 1, "chat:x", "chat", T0)
        .await
        .unwrap_err();
    assert_eq!(err.code, ErrorCode::InvalidStateTransition, "{err}");
}

#[tokio::test]
async fn exact_integer_bounds_are_kept() {
    let e = env(DataEnvironment::Demo).await;
    let mut c = e.pool.acquire().await.unwrap();
    let id = funded(&mut c, "pilot", MAX_EXACT, 0).await;
    let err = credit_qc(&mut c, id, 1, op("p", "presence"))
        .await
        .unwrap_err();
    assert_eq!(err.code, ErrorCode::OutOfRange);
    let err = credit_qc(&mut c, id, 0, op("z", "presence"))
        .await
        .unwrap_err();
    assert_eq!(err.code, ErrorCode::InvalidArgument);
    let err = debit_tickets(&mut c, id, 1, op("t", "minigame_fee"))
        .await
        .unwrap_err();
    assert_eq!(err.code, ErrorCode::NegativeBalance);
}

#[tokio::test]
async fn spending_qc_goes_giveaway_first_and_replays_once() {
    let e = env(DataEnvironment::Demo).await;
    let mut c = e.pool.acquire().await.unwrap();
    let id = funded(&mut c, "pilot", 100, 900).await;
    assert_eq!(
        debit_qc(&mut c, id, 250, op("fee-1", "minigame_fee"))
            .await
            .unwrap(),
        Applied::Applied
    );
    assert_eq!(
        debit_qc(&mut c, id, 250, op("fee-1", "minigame_fee"))
            .await
            .unwrap(),
        Applied::Duplicate
    );
    let err = debit_qc(&mut c, id, 300, op("fee-1", "minigame_fee"))
        .await
        .unwrap_err();
    assert_eq!(err.code, ErrorCode::Conflict);
    let w = balances(&mut c, id).await.unwrap();
    assert_eq!(
        (w.qc, w.giveaway_qc, w.loyalty_qc, w.lifetime_qc),
        (750, 0, 750, 1_000)
    );
    let err = debit_qc(&mut c, id, 751, op("fee-2", "minigame_fee"))
        .await
        .unwrap_err();
    assert_eq!(err.code, ErrorCode::InsufficientQp);
}

// Review of PR #85 (ChatGPT, 2026-12-14): five regressions.

async fn qc_rows(conn: &mut SqliteConnection, like: &str) -> i64 {
    sqlx::query_scalar("SELECT COUNT(*) FROM quantum_transactions WHERE event_id LIKE ?")
        .bind(like)
        .fetch_one(&mut *conn)
        .await
        .unwrap()
}

async fn fail_wallet_inserts(conn: &mut SqliteConnection, on: bool) {
    let sql = if on {
        "CREATE TEMP TRIGGER boom BEFORE INSERT ON ticket_wallet_transactions \
         BEGIN SELECT RAISE(ABORT, 'late failure'); END"
    } else {
        "DROP TRIGGER temp.boom"
    };
    sqlx::query(sql).execute(&mut *conn).await.unwrap();
}

#[tokio::test]
async fn a_late_failure_rolls_back_the_whole_operation() {
    let e = env(DataEnvironment::Demo).await;

    // On a plain connection (no caller transaction): nothing is half-written.
    let mut c = e.pool.acquire().await.unwrap();
    let id = funded(&mut c, "plain", 3_000, 0).await;
    fail_wallet_inserts(&mut c, true).await;
    convert_qc_to_tickets(&mut c, id, 1, "late-1", "chat", T0)
        .await
        .unwrap_err();
    let w = balances(&mut c, id).await.unwrap();
    assert_eq!((w.qc, w.tickets), (3_000, 0));
    assert_eq!(qc_rows(&mut c, "redeem:late-1:%").await, 0);
    let err = credit_tickets(&mut c, id, 2, admin("late-2"))
        .await
        .unwrap_err();
    assert_eq!(err.code, ErrorCode::Internal);
    fail_wallet_inserts(&mut c, false).await;
    let r = convert_qc_to_tickets(&mut c, id, 1, "late-1", "chat", T0)
        .await
        .unwrap();
    assert_eq!(
        (r.applied, r.qc_balance, r.ticket_balance),
        (Applied::Applied, 2_000, 1)
    );
    drop(c);

    // Inside a caller transaction: only the failed operation is undone.
    let mut tx = e.pool.begin().await.unwrap();
    let id = funded(&mut tx, "nested", 3_000, 0).await;
    fail_wallet_inserts(&mut tx, true).await;
    convert_qc_to_tickets(&mut tx, id, 1, "late-3", "chat", T0)
        .await
        .unwrap_err();
    fail_wallet_inserts(&mut tx, false).await;
    assert_eq!(balances(&mut tx, id).await.unwrap().qc, 3_000);
    tx.commit().await.unwrap();
    let mut c = e.pool.acquire().await.unwrap();
    assert_eq!(balances(&mut c, id).await.unwrap().qc, 3_000);
}

#[tokio::test]
async fn a_redemption_replay_needs_matching_qc_debits() {
    let e = env(DataEnvironment::Demo).await;
    let mut tx = e.pool.begin().await.unwrap();
    let id = funded(&mut tx, "pilot", 10_000, 0).await;
    let wallet_row = |key: &'static str, reference: &'static str, amount: i64| {
        sqlx::query(
            "INSERT INTO ticket_wallet_transactions (event_id, user_id, amount, source, reference, actor, created_at) \
             VALUES (?, ?, ?, 'redeem_qp', ?, 'chat', ?)",
        )
        .bind(key)
        .bind(id)
        .bind(amount)
        .bind(reference)
        .bind(T0)
    };
    let qc_leg = |key: &'static str, amount: i64| {
        sqlx::query(
            "INSERT INTO quantum_transactions (event_id, user_id, kind, amount, source, rule_version, actor, created_at) \
             VALUES (?, ?, 'giveaway', ?, 'ticket_redemption', 1, 'chat', ?)",
        )
        .bind(key)
        .bind(id)
        .bind(amount)
        .bind(T0)
    };

    // Ticket credit with no QC debit: not a valid duplicate.
    wallet_row("wallet:redeem:first", "first", 2)
        .execute(&mut *tx)
        .await
        .unwrap();
    let err = convert_qc_to_tickets(&mut tx, id, 2, "first", "chat", T0)
        .await
        .unwrap_err();
    assert_eq!(err.code, ErrorCode::IntegrityError);

    // QC debits that do not add up to the recorded price.
    wallet_row("wallet:redeem:cheap", "cheap", 2)
        .execute(&mut *tx)
        .await
        .unwrap();
    qc_leg("redeem:cheap:g", -1_000)
        .execute(&mut *tx)
        .await
        .unwrap();
    let err = convert_qc_to_tickets(&mut tx, id, 2, "cheap", "chat", T0)
        .await
        .unwrap_err();
    assert_eq!(err.code, ErrorCode::IntegrityError);

    // Reference pointing at another request.
    wallet_row("wallet:redeem:moved", "other", 1)
        .execute(&mut *tx)
        .await
        .unwrap();
    qc_leg("redeem:moved:g", -1_000)
        .execute(&mut *tx)
        .await
        .unwrap();
    let err = convert_qc_to_tickets(&mut tx, id, 1, "moved", "chat", T0)
        .await
        .unwrap_err();
    assert_eq!(err.code, ErrorCode::Conflict);

    // QC debits with no Ticket credit: refused, not paid twice.
    qc_leg("redeem:orphan:g", -1_000)
        .execute(&mut *tx)
        .await
        .unwrap();
    let err = convert_qc_to_tickets(&mut tx, id, 1, "orphan", "chat", T0)
        .await
        .unwrap_err();
    assert_eq!(err.code, ErrorCode::Conflict);

    // A debit_qc that took the redemption keys is not a redemption.
    debit_qc(&mut tx, id, 500, op("redeem:taken", "shop"))
        .await
        .unwrap();
    let err = convert_qc_to_tickets(&mut tx, id, 1, "taken", "test", T0)
        .await
        .unwrap_err();
    assert_eq!(err.code, ErrorCode::Conflict);

    // A genuine split redemption still replays as a duplicate.
    let id2 = funded(&mut tx, "split", 1_500, 1_500).await;
    let r = convert_qc_to_tickets(&mut tx, id2, 3, "ok", "chat", T0)
        .await
        .unwrap();
    assert_eq!((r.applied, r.qc_balance), (Applied::Applied, 0));
    let r = convert_qc_to_tickets(&mut tx, id2, 3, "ok", "chat", T0)
        .await
        .unwrap();
    assert_eq!((r.applied, r.ticket_balance), (Applied::Duplicate, 3));
}

#[tokio::test]
async fn a_reused_qc_event_id_with_other_data_conflicts() {
    let e = env(DataEnvironment::Demo).await;
    let mut tx = e.pool.begin().await.unwrap();
    let a = viewer(&mut tx, "alpha", true).await;
    let b = viewer(&mut tx, "beta", true).await;
    assert_eq!(
        credit_qc(&mut tx, a, 100, op("ev", "presence"))
            .await
            .unwrap(),
        Applied::Applied
    );
    assert_eq!(
        credit_qc(&mut tx, a, 100, op("ev", "presence"))
            .await
            .unwrap(),
        Applied::Duplicate
    );
    for (user, amount, source) in [(a, 200, "presence"), (b, 100, "presence"), (a, 100, "bits")] {
        let err = credit_qc(&mut tx, user, amount, op("ev", source))
            .await
            .unwrap_err();
        assert_eq!(err.code, ErrorCode::Conflict, "{user} {amount} {source}");
    }
    let mut other_actor = op("ev", "presence");
    other_actor.actor = "someone";
    let err = credit_qc(&mut tx, a, 100, other_actor).await.unwrap_err();
    assert_eq!(err.code, ErrorCode::Conflict);
    assert_eq!(balances(&mut tx, a).await.unwrap().qc, 100);
    assert_eq!(balances(&mut tx, b).await.unwrap().qc, 0);
}

#[tokio::test]
async fn ticket_amounts_must_be_positive() {
    let e = env(DataEnvironment::Demo).await;
    let mut tx = e.pool.begin().await.unwrap();
    let id = viewer(&mut tx, "pilot", true).await;
    credit_tickets(&mut tx, id, 5, admin("seed")).await.unwrap();
    for n in [0, -1, -5, i64::MIN, MAX_EXACT + 1] {
        for credit in [true, false] {
            let ev = format!("bad-{credit}-{n}");
            let r = if credit {
                credit_tickets(&mut tx, id, n, admin(&ev)).await
            } else {
                debit_tickets(&mut tx, id, n, admin(&ev)).await
            };
            let err = r.unwrap_err();
            assert!(
                matches!(err.code, ErrorCode::InvalidArgument | ErrorCode::OutOfRange),
                "{credit} {n}: {err}"
            );
        }
    }
    assert_eq!(balances(&mut tx, id).await.unwrap().tickets, 5);
}

#[tokio::test]
async fn combined_lifetime_qc_stays_exact() {
    let e = env(DataEnvironment::Demo).await;
    let mut tx = e.pool.begin().await.unwrap();
    let id = viewer(&mut tx, "veteran", true).await;
    sqlx::query(
        "INSERT INTO quantum_balances (user_id, giveaway_qp, loyalty_qp, lifetime_giveaway_qp, lifetime_loyalty_qp, updated_at) \
         VALUES (?, 0, 0, 0, ?, ?)",
    )
    .bind(id)
    .bind(MAX_EXACT)
    .bind(T0)
    .execute(&mut *tx)
    .await
    .unwrap();
    let err = credit_qc(&mut tx, id, 1, op("one-more", "presence"))
        .await
        .unwrap_err();
    assert_eq!(err.code, ErrorCode::OutOfRange);
    assert_eq!(qc_rows(&mut tx, "one-more").await, 0);
    assert_eq!(balances(&mut tx, id).await.unwrap().lifetime_qc, MAX_EXACT);
}

#[tokio::test]
async fn a_manual_debit_replay_with_another_reason_conflicts() {
    let e = env(DataEnvironment::Demo).await;
    let mut tx = e.pool.begin().await.unwrap();
    let id = funded(&mut tx, "pilot", 3_000, 0).await;
    assert_eq!(
        debit_qc(&mut tx, id, 100, admin("fix-1")).await.unwrap(),
        Applied::Applied
    );
    // Surrounding spaces are normalized away, so this is the same request.
    let mut same = admin("fix-1");
    same.reason = Some("  manual correction ");
    assert_eq!(
        debit_qc(&mut tx, id, 100, same).await.unwrap(),
        Applied::Duplicate
    );
    let mut other = admin("fix-1");
    other.reason = Some("different reason");
    let err = debit_qc(&mut tx, id, 100, other).await.unwrap_err();
    assert_eq!(err.code, ErrorCode::Conflict);
    assert_eq!(balances(&mut tx, id).await.unwrap().qc, 2_900);
}

/// Writes a file with every kind of SUIT economy write for the v1 cross-check:
/// `SUIT_V1_CROSSCHECK=<path> cargo test -p suit-economy -- --ignored`, then
/// `pnpm exec tsx tools/suit-schema-fixture/v1-crosscheck.mts <path>`.
#[tokio::test]
#[ignore = "writes a file for the v1 TypeScript cross-check"]
async fn write_v1_crosscheck_file() {
    let path = std::env::var("SUIT_V1_CROSSCHECK").expect("SUIT_V1_CROSSCHECK=<path>");
    let mut o = OpenOptions::new(&path, DataEnvironment::Demo);
    o.now = Some(T0);
    let db = open_database(o).await.unwrap();
    let mut c = db.pool.acquire().await.unwrap();
    let a = funded(&mut c, "alpha", 4_000, 2_000).await;
    let b = funded(&mut c, "beta", 12_345, 0).await;
    convert_qc_to_tickets(&mut c, a, 5, "chat:m1", "chat", T0)
        .await
        .unwrap();
    convert_qc_to_tickets(&mut c, b, 3, "chat:m2", "chat", T0)
        .await
        .unwrap();
    credit_tickets(&mut c, b, 2, op("quiz-1", "quiz"))
        .await
        .unwrap();
    debit_tickets(&mut c, b, 1, op("fee-1", "minigame_fee"))
        .await
        .unwrap();
    debit_qc(&mut c, b, 345, op("fee-2", "minigame_fee"))
        .await
        .unwrap();
    credit_qc(&mut c, a, 50, admin("adj-1")).await.unwrap();
    set_quarantine(&mut c, b, true, "q1", "bot \"check\" ü", "owner", T0)
        .await
        .unwrap();
    drop(c);
    db.pool.close().await;
}

// SQP-032: a cancelled race returns every entry fee exactly once.

#[tokio::test]
async fn a_refund_returns_each_bucket_once_and_is_not_lifetime_qc() {
    let e = env(DataEnvironment::Demo).await;
    let mut c = e.pool.acquire().await.unwrap();
    let id = funded(&mut c, "pilot", 100, 900).await;
    debit_qc(&mut c, id, 250, op("race:r1:fee:1", "minigame_fee"))
        .await
        .unwrap();
    let refund = op("race:r1:refund:1", MINIGAME_REFUND);
    assert_eq!(
        refund_qc(&mut c, id, "race:r1:fee:1", refund)
            .await
            .unwrap(),
        Applied::Applied
    );
    let w = balances(&mut c, id).await.unwrap();
    assert_eq!(
        (w.qc, w.giveaway_qc, w.loyalty_qc, w.lifetime_qc),
        (1_000, 100, 900, 1_000)
    );
    assert_eq!(
        refund_qc(&mut c, id, "race:r1:fee:1", refund)
            .await
            .unwrap(),
        Applied::Duplicate
    );
    let err = refund_qc(
        &mut c,
        id,
        "race:r1:fee:1",
        op("race:r1:refund:again", MINIGAME_REFUND),
    )
    .await
    .unwrap_err();
    assert_eq!(err.code, ErrorCode::Conflict);
    assert_eq!(balances(&mut c, id).await.unwrap().qc, 1_000);
}

#[tokio::test]
async fn a_refund_needs_a_matching_charge_and_the_refund_source() {
    let e = env(DataEnvironment::Demo).await;
    let mut c = e.pool.acquire().await.unwrap();
    let id = funded(&mut c, "pilot", 500, 0).await;
    let other = funded(&mut c, "other", 500, 0).await;
    debit_qc(&mut c, id, 50, op("fee-a", "minigame_fee"))
        .await
        .unwrap();
    let r = op("ref-a", MINIGAME_REFUND);
    assert_eq!(
        refund_qc(&mut c, id, "nope", r).await.unwrap_err().code,
        ErrorCode::NotFound
    );
    assert_eq!(
        refund_qc(&mut c, other, "fee-a", r).await.unwrap_err().code,
        ErrorCode::Conflict
    );
    // A credit, not a charge.
    assert_eq!(
        refund_qc(&mut c, id, "seed-g-pilot", r)
            .await
            .unwrap_err()
            .code,
        ErrorCode::NotFound
    );
    assert_eq!(
        refund_qc(&mut c, id, "fee-a", op("ref-a", "presence"))
            .await
            .unwrap_err()
            .code,
        ErrorCode::InvalidArgument
    );
    // Nobody else may write the refund source.
    for err in [
        credit_qc(&mut c, id, 5, op("x1", MINIGAME_REFUND)).await,
        debit_qc(&mut c, id, 5, op("x2", MINIGAME_REFUND)).await,
    ] {
        assert_eq!(err.unwrap_err().code, ErrorCode::InvalidArgument);
    }
    assert_eq!(balances(&mut c, id).await.unwrap().qc, 450);
}

#[tokio::test]
async fn a_refund_works_while_paused_and_for_a_quarantined_viewer() {
    let e = env(DataEnvironment::Demo).await;
    let mut c = e.pool.acquire().await.unwrap();
    let id = funded(&mut c, "pilot", 300, 0).await;
    debit_qc(&mut c, id, 100, op("fee-q", "minigame_fee"))
        .await
        .unwrap();
    set_quarantine(&mut c, id, true, "q-1", "test quarantine", "owner", T0)
        .await
        .unwrap();
    sqlx::query(
        "INSERT OR REPLACE INTO application_settings (key, value_json, updated_at) \
         VALUES ('earning_controls', '{\"qp\":false,\"tickets\":false}', ?)",
    )
    .bind(T0)
    .execute(&mut *c)
    .await
    .unwrap();
    let other = viewer(&mut c, "earner", true).await;
    assert!(
        credit_qc(&mut c, other, 5, op("paused", "presence"))
            .await
            .is_err(),
        "earning is paused"
    );
    assert_eq!(
        refund_qc(&mut c, id, "fee-q", op("ref-q", MINIGAME_REFUND))
            .await
            .unwrap(),
        Applied::Applied
    );
    assert_eq!(balances(&mut c, id).await.unwrap().qc, 300);
}
