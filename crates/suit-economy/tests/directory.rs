//! SQP-064: the viewer list and the editable blacklist.

use serde_json::Value;
use sqlx::{SqliteConnection, SqlitePool};
use suit_core::{DataEnvironment, ErrorCode};
use suit_db::{OpenOptions, open_database};
use suit_economy::{
    BalanceKind, Purpose, Verdict, adjust_balance, audit, blocked_viewers, eligibility,
    ensure_rules, list_viewers, set_quarantine, set_viewer_blocked,
};

const T0: i64 = 1_765_700_000_000;

async fn pool() -> (tempfile::TempDir, SqlitePool) {
    let dir = tempfile::tempdir().unwrap();
    let mut o = OpenOptions::new(dir.path().join("suit.sqlite"), DataEnvironment::Demo);
    o.now = Some(T0);
    let db = open_database(o).await.unwrap();
    let mut c = db.pool.acquire().await.unwrap();
    ensure_rules(&mut c, T0).await.unwrap();
    (dir, db.pool)
}

async fn viewer(c: &mut SqliteConnection, id: &str, login: &str, display: &str) -> i64 {
    sqlx::query(
        "INSERT INTO users (twitch_user_id, login, display_name, is_follower, created_at, updated_at) \
         VALUES (?, ?, ?, 1, ?, ?)",
    )
    .bind(id)
    .bind(login)
    .bind(display)
    .bind(T0)
    .bind(T0)
    .execute(&mut *c)
    .await
    .unwrap()
    .last_insert_rowid()
}

async fn give(c: &mut SqliteConnection, user: i64, kind: BalanceKind, n: i64, ev: &str) {
    adjust_balance(c, user, kind, n, "seed", "owner", ev, T0 + 1)
        .await
        .unwrap();
}

#[tokio::test]
async fn the_list_searches_orders_and_pages_with_status_flags() {
    let (_d, pool) = pool().await;
    let mut c = pool.acquire().await.unwrap();
    let a = viewer(&mut c, "11", "alpha_one", "Alpha").await;
    let b = viewer(&mut c, "22", "bravo", "Bravo_Star").await;
    let z = viewer(&mut c, "33", "zulu", "Zulu").await;
    give(&mut c, a, BalanceKind::Qc, 500, "a1").await;
    give(&mut c, b, BalanceKind::Qc, 100, "b1").await;
    give(&mut c, b, BalanceKind::Tickets, 3, "b2").await;
    set_quarantine(&mut c, z, true, "q1", "spam", "owner", T0 + 2)
        .await
        .unwrap();
    set_viewer_blocked(&mut c, "alpha_one", None, true, "owner", T0 + 3)
        .await
        .unwrap();

    let all = list_viewers(&mut c, "", 50, 0).await.unwrap();
    assert_eq!(all.total, 3);
    // Most Tickets first, then most QC.
    let order: Vec<_> = all.rows.iter().map(|r| r.login.as_str()).collect();
    assert_eq!(order, ["bravo", "alpha_one", "zulu"]);
    assert_eq!((all.rows[0].qc, all.rows[0].tickets), (100, 3));
    assert!(all.rows[1].blacklisted && !all.rows[1].quarantined);
    assert!(all.rows[2].quarantined && !all.rows[2].blacklisted);

    // Search by login, display name (any case) or exact Twitch id.
    assert_eq!(
        list_viewers(&mut c, "STAR", 50, 0).await.unwrap().rows[0].login,
        "bravo"
    );
    assert_eq!(
        list_viewers(&mut c, "33", 50, 0).await.unwrap().rows[0].login,
        "zulu"
    );
    // `_` is literal, not a wildcard.
    assert_eq!(list_viewers(&mut c, "a_o", 50, 0).await.unwrap().total, 1);
    assert_eq!(list_viewers(&mut c, "%", 50, 0).await.unwrap().total, 0);

    let page = list_viewers(&mut c, "", 1, 1).await.unwrap();
    assert_eq!((page.total, page.rows.len()), (3, 1));
    assert_eq!(page.rows[0].login, "alpha_one");

    let json = serde_json::to_value(&page.rows[0]).unwrap();
    for k in [
        "userId",
        "twitchUserId",
        "displayName",
        "isFollower",
        "blacklisted",
    ] {
        assert!(json.get(k).is_some(), "{k}");
    }

    for (s, l, o) in [("", 0, 0), ("", 201, 0), ("", 10, -1)] {
        let e = list_viewers(&mut c, s, l, o).await.unwrap_err();
        assert_eq!(e.code, ErrorCode::InvalidArgument);
    }
    let long = "x".repeat(65);
    assert!(list_viewers(&mut c, &long, 10, 0).await.is_err());
}

#[tokio::test]
async fn anonymized_viewers_are_never_listed() {
    let (_d, pool) = pool().await;
    let mut c = pool.acquire().await.unwrap();
    viewer(&mut c, "1", "gone", "Gone").await;
    sqlx::query("UPDATE users SET anonymized_at = ?")
        .bind(T0)
        .execute(&mut *c)
        .await
        .unwrap();
    assert_eq!(list_viewers(&mut c, "", 50, 0).await.unwrap().total, 0);
}

#[tokio::test]
async fn blocking_by_id_follows_renames_and_unblocking_restores_access() {
    let (_d, pool) = pool().await;
    let mut c = pool.acquire().await.unwrap();
    let u = viewer(&mut c, "42", "pilot", "Pilot").await;

    let list = set_viewer_blocked(&mut c, "@Pilot", None, true, "owner", T0 + 1)
        .await
        .unwrap();
    assert_eq!(list.len(), 1);
    assert_eq!(list[0].twitch_user_id.as_deref(), Some("42"));
    assert_eq!(list[0].at, T0 + 1);
    assert_eq!(
        eligibility(&mut c, u, Purpose::Earn).await.unwrap(),
        Verdict::Blacklisted
    );
    // The stored shape is v1's.
    let raw: String = sqlx::query_scalar(
        "SELECT value_json FROM application_settings WHERE key = 'earning_blacklist_v1'",
    )
    .fetch_one(&mut *c)
    .await
    .unwrap();
    let raw: Value = serde_json::from_str(&raw).unwrap();
    assert_eq!(
        raw,
        serde_json::json!([{ "login": "pilot", "twitchUserId": "42", "at": T0 + 1 }])
    );

    // A rename keeps the block (matched by Twitch id).
    sqlx::query("UPDATE users SET login = 'renamed' WHERE id = ?")
        .bind(u)
        .execute(&mut *c)
        .await
        .unwrap();
    assert_eq!(
        eligibility(&mut c, u, Purpose::Earn).await.unwrap(),
        Verdict::Blacklisted
    );

    // Unblocking by the new login finds the entry by id.
    let list = set_viewer_blocked(&mut c, "renamed", None, false, "owner", T0 + 2)
        .await
        .unwrap();
    assert!(list.is_empty());
    assert_eq!(
        eligibility(&mut c, u, Purpose::Earn).await.unwrap(),
        Verdict::Allowed
    );

    let audits: Vec<(String, String)> = sqlx::query_as(
        "SELECT action, target_id FROM audit_logs WHERE target_type = 'viewer_blacklist' ORDER BY id",
    )
    .fetch_all(&mut *c)
    .await
    .unwrap();
    assert_eq!(
        audits,
        [
            ("earning.viewer_blocked".to_owned(), "42".to_owned()),
            ("earning.viewer_unblocked".to_owned(), "42".to_owned())
        ]
    );
    assert_eq!(audit::verify_audit_chain(&mut c).await.unwrap(), None);
}

#[tokio::test]
async fn unknown_logins_are_blocked_by_name_and_repeats_write_nothing() {
    let (_d, pool) = pool().await;
    let mut c = pool.acquire().await.unwrap();
    set_viewer_blocked(&mut c, "stranger", None, true, "owner", T0 + 1)
        .await
        .unwrap();
    set_viewer_blocked(&mut c, "stranger", None, true, "owner", T0 + 2)
        .await
        .unwrap();
    let list = blocked_viewers(&mut c).await.unwrap();
    assert_eq!(list.len(), 1);
    assert_eq!(list[0].twitch_user_id, None);
    // Same entry again: no second audit row.
    let n: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM audit_logs WHERE action = 'earning.viewer_blocked'",
    )
    .fetch_one(&mut *c)
    .await
    .unwrap();
    assert_eq!(n, 1);
    // Once they show up in chat, the name entry still blocks them.
    let u = viewer(&mut c, "7", "stranger", "Stranger").await;
    assert_eq!(
        eligibility(&mut c, u, Purpose::Earn).await.unwrap(),
        Verdict::Blacklisted
    );
}

#[tokio::test]
async fn a_stale_identity_or_bad_input_is_refused() {
    let (_d, pool) = pool().await;
    let mut c = pool.acquire().await.unwrap();
    viewer(&mut c, "42", "pilot", "Pilot").await;
    let e = set_viewer_blocked(&mut c, "pilot", Some("99"), true, "owner", T0)
        .await
        .unwrap_err();
    assert_eq!(e.code, ErrorCode::Conflict);
    for bad in ["", "no spaces", "x".repeat(26).as_str()] {
        let e = set_viewer_blocked(&mut c, bad, None, true, "owner", T0)
            .await
            .unwrap_err();
        assert_eq!(e.code, ErrorCode::InvalidArgument, "{bad}");
    }
    let e = set_viewer_blocked(&mut c, "pilot", Some("abc"), true, "owner", T0)
        .await
        .unwrap_err();
    assert_eq!(e.code, ErrorCode::InvalidArgument);
    assert!(blocked_viewers(&mut c).await.unwrap().is_empty());
}
