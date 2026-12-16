//! SQP-009: presence QC (ADR-0023 §4, v1 `awardPresenceBucket`).

use serde_json::json;
use sqlx::{SqliteConnection, SqlitePool};
use suit_core::DataEnvironment;
use suit_db::{OpenOptions, open_database};
use suit_economy::audit::{AuditEntry, write_audit};
use suit_economy::{
    EarningSettings, PresenceInterval, PresenceOutcome, PresenceViewer, award_presence_interval,
    balances, earning_settings, ensure_rules, save_earning_settings, set_quarantine,
};

const T0: i64 = 1_765_700_000_000;
const FIVE: i64 = 5 * 60_000;
/// The first 5-minute boundary after T0.
const B: i64 = (T0 / FIVE + 1) * FIVE;

async fn pool(environment: DataEnvironment) -> (tempfile::TempDir, SqlitePool) {
    let dir = tempfile::tempdir().unwrap();
    let mut o = OpenOptions::new(dir.path().join("suit.sqlite"), environment);
    o.now = Some(T0);
    let db = open_database(o).await.unwrap();
    let mut c = db.pool.acquire().await.unwrap();
    ensure_rules(&mut c, T0).await.unwrap();
    (dir, db.pool)
}

async fn viewer(c: &mut SqliteConnection, id: &str, follower: bool) -> i64 {
    sqlx::query(
        "INSERT INTO users (twitch_user_id, login, display_name, is_follower, created_at, updated_at) \
         VALUES (?, ?, ?, ?, ?, ?)",
    )
    .bind(id)
    .bind(format!("pilot{id}"))
    .bind(format!("Pilot{id}"))
    .bind(follower)
    .bind(T0)
    .bind(T0)
    .execute(&mut *c)
    .await
    .unwrap()
    .last_insert_rowid()
}

async fn subscribe(c: &mut SqliteConnection, user: i64, tier: &str) {
    sqlx::query(
        "INSERT INTO subscription_status (user_id, tier, is_gift, updated_at) VALUES (?, ?, 0, ?)",
    )
    .bind(user)
    .bind(tier)
    .bind(T0)
    .execute(&mut *c)
    .await
    .unwrap();
}

/// Records a v1 earning switch change at `at` (setting plus audit history).
async fn set_qc_earning(c: &mut SqliteConnection, on: bool, at: i64) {
    sqlx::query(
        "INSERT INTO application_settings (key, value_json, updated_at) VALUES ('earning_controls', ?, ?) \
         ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at",
    )
    .bind(json!({ "qp": on, "tickets": true }).to_string())
    .bind(at)
    .execute(&mut *c)
    .await
    .unwrap();
    write_audit(
        c,
        &AuditEntry {
            action: "earning.control_changed",
            actor: "owner",
            target_type: Some("earning"),
            target_id: Some("qp"),
            payload: json!({ "before": { "qp": !on, "tickets": true }, "after": { "qp": on, "tickets": true } }),
            at,
        },
    )
    .await
    .unwrap();
}

fn seen<'a>(id: &'a str, follower_in_both_samples: bool) -> PresenceViewer<'a> {
    PresenceViewer {
        twitch_user_id: id,
        login: "",
        display_name: "",
        follower_in_both_samples,
    }
}

async fn award(
    c: &mut SqliteConnection,
    start: i64,
    end: i64,
    viewers: &[(&str, bool)],
    hype_train: bool,
) -> PresenceOutcome {
    let logins: Vec<String> = viewers.iter().map(|(id, _)| format!("pilot{id}")).collect();
    let rows: Vec<PresenceViewer> = viewers
        .iter()
        .zip(&logins)
        .map(|((id, f), login)| PresenceViewer {
            login,
            display_name: login,
            ..seen(id, *f)
        })
        .collect();
    award_presence_interval(
        c,
        &PresenceInterval {
            started_at: start,
            ended_at: end,
            viewers: &rows,
            hype_train,
        },
    )
    .await
    .unwrap()
}

async fn qc(c: &mut SqliteConnection, user: i64) -> i64 {
    balances(c, user).await.unwrap().qc
}

#[tokio::test]
async fn a_follower_in_chat_for_one_interval_earns_minutes_times_the_rate() {
    let (_d, pool) = pool(DataEnvironment::Demo).await;
    let mut c = pool.acquire().await.unwrap();
    let u = viewer(&mut c, "101", true).await;
    let out = award(&mut c, B, B + FIVE, &[("101", true)], false).await;
    assert_eq!(
        out,
        PresenceOutcome {
            credited: 1,
            qc: 50,
            ..Default::default()
        }
    );
    assert_eq!(qc(&mut c, u).await, 50, "5 minutes × 10 QC");
    let (kind, source, at): (String, String, i64) = sqlx::query_as(
        "SELECT kind, source, created_at FROM quantum_transactions WHERE event_id = ?",
    )
    .bind(format!("presence:{B}:101:g"))
    .fetch_one(&mut *c)
    .await
    .unwrap();
    assert_eq!(
        (kind.as_str(), source.as_str(), at),
        ("giveaway", "presence", B + FIVE)
    );
}

#[tokio::test]
async fn subscribers_and_hype_trains_multiply_the_base() {
    let (_d, pool) = pool(DataEnvironment::Demo).await;
    let mut c = pool.acquire().await.unwrap();
    let mut ids = Vec::new();
    for (id, tier) in [
        ("1", None),
        ("2", Some("tier1")),
        ("3", Some("tier2")),
        ("4", Some("tier3")),
    ] {
        let u = viewer(&mut c, id, true).await;
        if let Some(t) = tier {
            subscribe(&mut c, u, t).await;
        }
        ids.push(u);
    }
    let all = [("1", true), ("2", true), ("3", true), ("4", true)];
    let out = award(&mut c, B, B + FIVE, &all, false).await;
    assert_eq!((out.credited, out.qc), (4, 50 + 100 + 150 + 200));
    let mut got = Vec::new();
    for u in &ids {
        got.push(qc(&mut c, *u).await);
    }
    assert_eq!(got, [50, 100, 150, 200]);

    let out = award(&mut c, B + FIVE, B + 2 * FIVE, &all, true).await;
    assert_eq!(out.qc, 2 * (50 + 100 + 150 + 200), "hype train doubles");
    let category: String = sqlx::query_scalar(
        "SELECT category FROM presence_intervals WHERE user_id = ? ORDER BY id LIMIT 1",
    )
    .bind(ids[3])
    .fetch_one(&mut *c)
    .await
    .unwrap();
    assert_eq!(category, "tier3");
}

#[tokio::test]
async fn followers_are_checked_at_both_ends_and_quarantine_blocks() {
    let (_d, pool) = pool(DataEnvironment::Demo).await;
    let mut c = pool.acquire().await.unwrap();
    let late = viewer(&mut c, "1", true).await; // followed after the opening sample
    let gone = viewer(&mut c, "2", false).await; // unfollowed before the end
    let held = viewer(&mut c, "3", true).await;
    set_quarantine(&mut c, held, true, "q-1", "spam bot", "owner", T0 + 1)
        .await
        .unwrap();
    let out = award(
        &mut c,
        B,
        B + FIVE,
        &[("1", false), ("2", true), ("3", true), ("4", true)],
        false,
    )
    .await;
    // "4" is unknown, so it is created as a non-follower and earns nothing.
    assert_eq!(
        out,
        PresenceOutcome {
            ineligible: 4,
            ..Default::default()
        }
    );
    for u in [late, gone, held] {
        assert_eq!(qc(&mut c, u).await, 0);
    }
    let rows: i64 = sqlx::query_scalar("SELECT count(*) FROM presence_intervals")
        .fetch_one(&mut *c)
        .await
        .unwrap();
    assert_eq!(rows, 0, "no row, so a later interval is not blocked");
}

#[tokio::test]
async fn an_interval_pays_once_and_never_overlaps() {
    let (_d, pool) = pool(DataEnvironment::Demo).await;
    let mut c = pool.acquire().await.unwrap();
    let u = viewer(&mut c, "7", true).await;
    award(&mut c, B, B + FIVE, &[("7", true)], false).await;
    let again = award(&mut c, B, B + FIVE, &[("7", true), ("7", true)], false).await;
    assert_eq!(
        again,
        PresenceOutcome {
            duplicates: 2,
            ..Default::default()
        }
    );
    assert_eq!(qc(&mut c, u).await, 50);

    // A recorded interval with other boundaries (v1 data, or an older
    // interval length) blocks any overlapping interval for that viewer.
    let other = viewer(&mut c, "8", true).await;
    sqlx::query(
        "INSERT INTO presence_intervals (event_id, user_id, category, started_at, ended_at, minutes, method) \
         VALUES ('v1-presence', ?, 'follower', ?, ?, 5, 'chatters_snapshot')",
    )
    .bind(other)
    .bind(B + FIVE + 60_000)
    .bind(B + 2 * FIVE + 60_000)
    .execute(&mut *c)
    .await
    .unwrap();
    let out = award(
        &mut c,
        B + FIVE,
        B + 2 * FIVE,
        &[("7", true), ("8", true)],
        false,
    )
    .await;
    assert_eq!((out.credited, out.duplicates), (1, 1));
    assert_eq!(qc(&mut c, u).await, 100);
    assert_eq!(qc(&mut c, other).await, 0);
}

#[tokio::test]
async fn a_misaligned_or_wrong_length_interval_pays_nobody() {
    let (_d, pool) = pool(DataEnvironment::Demo).await;
    let mut c = pool.acquire().await.unwrap();
    let u = viewer(&mut c, "9", true).await;
    for (s, e) in [(B + 1, B + 1 + FIVE), (B, B + FIVE - 1), (B, B + 2 * FIVE)] {
        let out = award(&mut c, s, e, &[("9", true)], false).await;
        assert!(out.void, "{s}..{e}");
    }
    assert_eq!(qc(&mut c, u).await, 0);
}

#[tokio::test]
async fn a_rate_change_inside_the_interval_voids_it() {
    let (_d, pool) = pool(DataEnvironment::Demo).await;
    let mut c = pool.acquire().await.unwrap();
    let u = viewer(&mut c, "5", true).await;
    let s = earning_settings(&mut c, B).await.unwrap().1;
    save_earning_settings(
        &mut c,
        &EarningSettings {
            qc_per_minute: 99,
            ..s
        },
        "owner",
        B + 60_000,
    )
    .await
    .unwrap();
    assert!(award(&mut c, B, B + FIVE, &[("5", true)], false).await.void);
    let out = award(&mut c, B + FIVE, B + 2 * FIVE, &[("5", true)], false).await;
    assert_eq!(out.qc, 5 * 99, "the next interval uses the new price");
    assert_eq!(qc(&mut c, u).await, 495);
}

#[tokio::test]
async fn a_pause_inside_the_interval_records_it_without_qc_and_never_catches_up() {
    let (_d, pool) = pool(DataEnvironment::Production).await;
    let mut c = pool.acquire().await.unwrap();
    let u = viewer(&mut c, "11", true).await;
    // Production starts paused.
    let out = award(&mut c, B, B + FIVE, &[("11", true)], false).await;
    assert_eq!(
        out,
        PresenceOutcome {
            paused: 1,
            ..Default::default()
        }
    );
    set_qc_earning(&mut c, true, B + FIVE + 30_000).await;
    // On only from the middle of the next interval: still paused for it.
    let out = award(&mut c, B + FIVE, B + 2 * FIVE, &[("11", true)], false).await;
    assert_eq!(out.paused, 1);
    // A replay of the first interval after earning is back on pays nothing.
    let out = award(&mut c, B, B + FIVE, &[("11", true)], false).await;
    assert_eq!(out.duplicates, 1);
    assert_eq!(qc(&mut c, u).await, 0);
    // A whole interval with earning on pays.
    let out = award(&mut c, B + 2 * FIVE, B + 3 * FIVE, &[("11", true)], false).await;
    assert_eq!(out.qc, 50);
}

#[tokio::test]
async fn an_invalid_chatter_row_is_skipped_without_blocking_the_others() {
    let (_d, pool) = pool(DataEnvironment::Demo).await;
    let mut c = pool.acquire().await.unwrap();
    let u = viewer(&mut c, "12", true).await;
    let rows = [
        PresenceViewer {
            twitch_user_id: "not-a-number",
            login: "bad",
            display_name: "bad",
            follower_in_both_samples: true,
        },
        PresenceViewer {
            twitch_user_id: "12",
            login: "pilot12",
            display_name: "Pilot12",
            follower_in_both_samples: true,
        },
    ];
    let out = award_presence_interval(
        &mut c,
        &PresenceInterval {
            started_at: B,
            ended_at: B + FIVE,
            viewers: &rows,
            hype_train: false,
        },
    )
    .await
    .unwrap();
    assert_eq!((out.ineligible, out.credited), (1, 1));
    assert_eq!(qc(&mut c, u).await, 50);
}
