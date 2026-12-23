//! SQP-049: giveaways with `!registrar` — entries, closing, the draw,
//! exclusions, cancellation refunds and the schema guards.

use sqlx::{SqliteConnection, SqlitePool};
use suit_core::{DataEnvironment, ErrorCode};
use suit_db::{OpenOptions, open_database};
use suit_economy::{Op, Verdict, balances, credit_tickets, ensure_rules, set_quarantine};
use suit_giveaway::store::{self, NewGiveaway, Register, State};

const T0: i64 = 1_765_700_000_000;
const HOUR: i64 = 3_600_000;

async fn pool() -> (tempfile::TempDir, SqlitePool) {
    let dir = tempfile::tempdir().unwrap();
    let mut o = OpenOptions::new(dir.path().join("suit.sqlite"), DataEnvironment::Demo);
    o.now = Some(T0);
    let db = open_database(o).await.unwrap();
    let mut c = db.pool.acquire().await.unwrap();
    ensure_rules(&mut c, T0).await.unwrap();
    (dir, db.pool)
}

/// A viewer holding `tickets`.
async fn viewer(c: &mut SqliteConnection, n: i64, follower: bool, tickets: i64) -> i64 {
    let id = sqlx::query(
        "INSERT INTO users (twitch_user_id, login, display_name, is_follower, created_at, updated_at) \
         VALUES (?, ?, ?, ?, ?, ?)",
    )
    .bind(format!("{}", 7000 + n))
    .bind(format!("viewer{n}"))
    .bind(format!("Viewer{n}"))
    .bind(i64::from(follower))
    .bind(T0)
    .bind(T0)
    .execute(&mut *c)
    .await
    .unwrap()
    .last_insert_rowid();
    if tickets > 0 {
        let ev = format!("seed-{n}");
        let op = Op {
            event_id: &ev,
            actor: "test",
            source: "community_event",
            reason: None,
            at: T0 - 1,
        };
        credit_tickets(c, id, tickets, op).await.unwrap();
    }
    id
}

async fn tickets(c: &mut SqliteConnection, u: i64) -> i64 {
    balances(c, u).await.unwrap().tickets
}

fn monthly() -> NewGiveaway {
    NewGiveaway {
        name: "Sorteo de diciembre".into(),
        is_public: false,
        prize_label: "Teclado mecánico".into(),
        closes_at: T0 + 24 * HOUR,
    }
}

async fn quarantine(c: &mut SqliteConnection, u: i64, ev: &str) {
    set_quarantine(c, u, true, ev, "test reason", "test", T0 + 1)
        .await
        .unwrap();
}

#[tokio::test]
async fn monthly_entries_spend_tickets_add_up_and_are_never_taken_back() {
    let (_d, pool) = pool().await;
    let mut c = pool.acquire().await.unwrap();
    let a = viewer(&mut c, 1, true, 10).await;
    let guest = viewer(&mut c, 2, false, 0).await;
    let g = store::open(&mut c, &monthly(), "streamer", T0)
        .await
        .unwrap();
    assert_eq!(g.state, State::Open);

    let r = store::register(&mut c, a, Some(4), "m1", T0 + 10)
        .await
        .unwrap();
    assert_eq!(r, Register::Entered { added: 4, total: 4 });
    // A bare `!registrar` enters one more.
    let r = store::register(&mut c, a, None, "m2", T0 + 20)
        .await
        .unwrap();
    assert_eq!(r, Register::Entered { added: 1, total: 5 });
    assert_eq!(tickets(&mut c, a).await, 5);
    // The same chat message applies once.
    let r = store::register(&mut c, a, Some(4), "m1", T0 + 30)
        .await
        .unwrap();
    assert_eq!(r, Register::Duplicate);
    assert_eq!(tickets(&mut c, a).await, 5);

    let r = store::register(&mut c, a, Some(6), "m3", T0 + 40)
        .await
        .unwrap();
    assert_eq!(r, Register::NotEnoughTickets { have: 5 });
    let r = store::register(&mut c, a, Some(0), "m4", T0 + 40)
        .await
        .unwrap();
    assert_eq!(r, Register::BadCount);
    let r = store::register(&mut c, guest, Some(1), "m5", T0 + 40)
        .await
        .unwrap();
    assert_eq!(r, Register::NotEligible(Verdict::NotFollower));

    // A second giveaway cannot open while this one is active.
    let e = store::open(&mut c, &monthly(), "streamer", T0 + 50)
        .await
        .unwrap_err();
    assert_eq!(e.code, ErrorCode::GameActive);

    let v = store::view(&mut c).await.unwrap().unwrap();
    assert_eq!((v.participant_count, v.total_weight), (1, 5));
    assert_eq!(v.entry_command, "!registrar");
    assert!(v.winner_display_name.is_none());
}

#[tokio::test]
async fn public_entries_are_free_once_and_open_to_non_followers() {
    let (_d, pool) = pool().await;
    let mut c = pool.acquire().await.unwrap();
    let a = viewer(&mut c, 1, true, 3).await;
    let guest = viewer(&mut c, 2, false, 0).await;
    let q = viewer(&mut c, 3, false, 0).await;
    quarantine(&mut c, q, "q-3").await;
    let mut input = monthly();
    input.is_public = true;
    store::open(&mut c, &input, "streamer", T0).await.unwrap();

    let r = store::register(&mut c, guest, None, "p1", T0 + 10)
        .await
        .unwrap();
    assert_eq!(r, Register::Entered { added: 1, total: 1 });
    let r = store::register(&mut c, guest, None, "p2", T0 + 11)
        .await
        .unwrap();
    assert_eq!(r, Register::AlreadyIn);
    // No count in a public giveaway, and no Tickets move.
    let r = store::register(&mut c, a, Some(2), "p3", T0 + 12)
        .await
        .unwrap();
    assert_eq!(r, Register::BadCount);
    let r = store::register(&mut c, a, None, "p4", T0 + 13)
        .await
        .unwrap();
    assert_eq!(r, Register::Entered { added: 1, total: 1 });
    assert_eq!(tickets(&mut c, a).await, 3);
    // Quarantine excludes even from public giveaways.
    let r = store::register(&mut c, q, None, "p5", T0 + 14)
        .await
        .unwrap();
    assert_eq!(r, Register::NotEligible(Verdict::Quarantined));
}

#[tokio::test]
async fn entries_close_on_time_then_the_streamer_draws_once() {
    let (_d, pool) = pool().await;
    let mut c = pool.acquire().await.unwrap();
    let a = viewer(&mut c, 1, true, 10).await;
    let g = store::open(&mut c, &monthly(), "streamer", T0)
        .await
        .unwrap();
    store::register(&mut c, a, Some(3), "m1", T0 + 10)
        .await
        .unwrap();

    // Not drawn while open, and not closed before the time.
    let e = store::draw(&mut c, &g.id, "streamer", T0 + 20)
        .await
        .unwrap_err();
    assert_eq!(e.code, ErrorCode::InvalidStateTransition);
    assert!(!store::close_due(&mut c, g.closes_at - 1).await.unwrap());
    // After the closing time `!registrar` changes nothing, even before the host closes it.
    let r = store::register(&mut c, a, Some(1), "m2", g.closes_at)
        .await
        .unwrap();
    assert_eq!(r, Register::NoGiveaway);
    assert!(store::close_due(&mut c, g.closes_at).await.unwrap());
    assert_eq!(
        store::get(&mut c, &g.id).await.unwrap().state,
        State::Closed
    );

    let out = store::draw(&mut c, &g.id, "streamer", g.closes_at + 5)
        .await
        .unwrap();
    assert_eq!(out.state, State::Drawn);
    assert_eq!(out.winner_user_id, Some(a));
    assert_eq!(out.winner_display_name.as_deref(), Some("Viewer1"));
    assert_eq!((out.participant_count, out.total_weight), (1, 3));
    // Drawn once; it cannot be cancelled or drawn again.
    assert!(
        store::draw(&mut c, &g.id, "streamer", g.closes_at + 6)
            .await
            .is_err()
    );
    assert!(
        store::cancel(&mut c, &g.id, "late cancel", "streamer", g.closes_at + 7)
            .await
            .is_err()
    );
    assert_eq!(tickets(&mut c, a).await, 7);
    let v = store::view(&mut c).await.unwrap().unwrap();
    assert_eq!(v.winner_display_name.as_deref(), Some("Viewer1"));
    assert_eq!(v.winner_weight, Some(3));
    // A new giveaway may open now.
    let mut next = monthly();
    next.closes_at = g.closes_at + 24 * HOUR;
    store::open(&mut c, &next, "streamer", g.closes_at + 8)
        .await
        .unwrap();
}

#[tokio::test]
async fn ineligible_entrants_are_excluded_and_forfeit_their_tickets() {
    let (_d, pool) = pool().await;
    let mut c = pool.acquire().await.unwrap();
    let a = viewer(&mut c, 1, true, 10).await;
    let b = viewer(&mut c, 2, true, 10).await;
    let g = store::open(&mut c, &monthly(), "streamer", T0)
        .await
        .unwrap();
    store::register(&mut c, a, Some(5), "m1", T0 + 10)
        .await
        .unwrap();
    store::register(&mut c, b, Some(9), "m2", T0 + 11)
        .await
        .unwrap();
    quarantine(&mut c, b, "q-b").await;
    store::close_now(&mut c, &g.id, "streamer", T0 + 100)
        .await
        .unwrap();

    let out = store::draw(&mut c, &g.id, "streamer", T0 + 200)
        .await
        .unwrap();
    assert_eq!(out.winner_user_id, Some(a));
    assert_eq!(
        (out.participant_count, out.total_weight, out.excluded_count),
        (1, 5, 1)
    );
    // Forfeited: no refund to the excluded entrant.
    assert_eq!(tickets(&mut c, b).await, 1);
    let audits: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM audit_logs WHERE action = 'giveaway.excluded' AND target_id = ?",
    )
    .bind(&g.id)
    .fetch_one(&mut *c)
    .await
    .unwrap();
    assert_eq!(audits, 1);
}

#[tokio::test]
async fn no_eligible_entry_means_no_winner_and_the_tickets_stay_spent() {
    let (_d, pool) = pool().await;
    let mut c = pool.acquire().await.unwrap();
    let a = viewer(&mut c, 1, true, 10).await;
    let g = store::open(&mut c, &monthly(), "streamer", T0)
        .await
        .unwrap();
    store::register(&mut c, a, Some(2), "m1", T0 + 10)
        .await
        .unwrap();
    sqlx::query("UPDATE users SET is_follower = 0 WHERE id = ?")
        .bind(a)
        .execute(&mut *c)
        .await
        .unwrap();
    store::close_now(&mut c, &g.id, "streamer", T0 + 100)
        .await
        .unwrap();
    let out = store::draw(&mut c, &g.id, "streamer", T0 + 200)
        .await
        .unwrap();
    assert_eq!(out.state, State::NoWinner);
    assert_eq!(out.excluded_count, 1);
    assert_eq!(tickets(&mut c, a).await, 8);

    // An empty giveaway also ends without a winner.
    let g2 = store::open(&mut c, &monthly(), "streamer", T0 + 300)
        .await
        .unwrap();
    store::close_now(&mut c, &g2.id, "streamer", T0 + 400)
        .await
        .unwrap();
    let out = store::draw(&mut c, &g2.id, "streamer", T0 + 500)
        .await
        .unwrap();
    assert_eq!((out.state, out.excluded_count), (State::NoWinner, 0));
}

#[tokio::test]
async fn cancelling_refunds_every_ticket_entry_once() {
    let (_d, pool) = pool().await;
    let mut c = pool.acquire().await.unwrap();
    let a = viewer(&mut c, 1, true, 10).await;
    let b = viewer(&mut c, 2, true, 10).await;
    let g = store::open(&mut c, &monthly(), "streamer", T0)
        .await
        .unwrap();
    store::register(&mut c, a, Some(4), "m1", T0 + 10)
        .await
        .unwrap();
    store::register(&mut c, a, Some(2), "m2", T0 + 11)
        .await
        .unwrap();
    store::register(&mut c, b, Some(7), "m3", T0 + 12)
        .await
        .unwrap();
    // A quarantined entrant is still refunded on cancellation.
    quarantine(&mut c, b, "q-b").await;
    store::close_now(&mut c, &g.id, "streamer", T0 + 100)
        .await
        .unwrap();

    let out = store::cancel(&mut c, &g.id, "Premio no disponible", "streamer", T0 + 200)
        .await
        .unwrap();
    assert_eq!(out.state, State::Cancelled);
    assert_eq!(out.cancel_reason.as_deref(), Some("Premio no disponible"));
    assert_eq!(tickets(&mut c, a).await, 10);
    assert_eq!(tickets(&mut c, b).await, 10);
    assert!(
        store::cancel(&mut c, &g.id, "again", "streamer", T0 + 300)
            .await
            .is_err()
    );
    assert!(
        store::draw(&mut c, &g.id, "streamer", T0 + 300)
            .await
            .is_err()
    );
    assert_eq!(tickets(&mut c, a).await, 10);
}

#[tokio::test]
async fn the_schema_refuses_shortcuts() {
    let (_d, pool) = pool().await;
    let mut c = pool.acquire().await.unwrap();
    let a = viewer(&mut c, 1, true, 10).await;
    let g = store::open(&mut c, &monthly(), "streamer", T0)
        .await
        .unwrap();
    store::register(&mut c, a, Some(3), "m1", T0 + 10)
        .await
        .unwrap();

    // A ticket entry without its debit.
    let bad = sqlx::query(
        "INSERT INTO suit_giveaway_entries (event_id, giveaway_id, user_id, kind, weight, ticket_event_id, created_at) \
         VALUES ('x1', ?, ?, 'tickets', 5, 'nope', ?)",
    )
    .bind(&g.id)
    .bind(a)
    .bind(T0 + 20)
    .execute(&mut *c)
    .await;
    assert!(bad.is_err());
    // Entries are append-only.
    assert!(
        sqlx::query("DELETE FROM suit_giveaway_entries")
            .execute(&mut *c)
            .await
            .is_err()
    );
    assert!(
        sqlx::query("UPDATE suit_giveaway_entries SET weight = 99")
            .execute(&mut *c)
            .await
            .is_err()
    );
    // Drawn without a result, cancelled without the refunds, reopened, or renamed.
    for sql in [
        "UPDATE suit_giveaways SET state = 'drawn'",
        "UPDATE suit_giveaways SET state = 'closed', closes_at = closes_at + 1",
        "UPDATE suit_giveaways SET prize_label = 'otra cosa'",
    ] {
        assert!(sqlx::query(sql).execute(&mut *c).await.is_err(), "{sql}");
    }
    let cancel =
        sqlx::query("UPDATE suit_giveaways SET state = 'cancelled', cancel_reason = 'trampa'")
            .execute(&mut *c)
            .await;
    assert!(cancel.is_err());
    store::close_now(&mut c, &g.id, "streamer", T0 + 100)
        .await
        .unwrap();
    assert!(
        sqlx::query("UPDATE suit_giveaways SET state = 'open'")
            .execute(&mut *c)
            .await
            .is_err()
    );
    // A result for a giveaway that is not closed is refused.
    store::draw(&mut c, &g.id, "streamer", T0 + 200)
        .await
        .unwrap();
    assert!(
        sqlx::query("DELETE FROM suit_giveaway_results")
            .execute(&mut *c)
            .await
            .is_err()
    );
}

/// The console and the OBS page read this JSON (tests/unit/suit-desktop-
/// giveaway-ipc.test.ts). Regenerate with `UPDATE_GIVEAWAY_FIXTURE=1`.
#[tokio::test]
async fn the_views_match_the_shared_fixture() {
    let (_d, pool) = pool().await;
    let mut c = pool.acquire().await.unwrap();
    let a = viewer(&mut c, 1, true, 30).await;
    let b = viewer(&mut c, 2, true, 30).await;
    let g = store::open(&mut c, &monthly(), "streamer", T0)
        .await
        .unwrap();
    store::register(&mut c, a, Some(25), "m1", T0 + 10)
        .await
        .unwrap();
    store::register(&mut c, b, Some(5), "m2", T0 + 11)
        .await
        .unwrap();
    let open = store::view(&mut c).await.unwrap().unwrap();
    store::close_now(&mut c, &g.id, "streamer", T0 + 100)
        .await
        .unwrap();
    store::draw(&mut c, &g.id, "streamer", T0 + 200)
        .await
        .unwrap();
    let mut drawn = store::view(&mut c).await.unwrap().unwrap();
    // The CSPRNG picks either; pin the shape with the first entrant.
    drawn.winner_display_name = Some("Viewer1".into());
    drawn.winner_weight = Some(25);
    let mut fixture =
        serde_json::json!({ "open": { "giveaway": open }, "drawn": { "giveaway": drawn } });
    for k in ["open", "drawn"] {
        fixture[k]["giveaway"]["id"] = "00000000-0000-4000-8000-000000000000".into();
    }
    let path = concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../tests/fixtures/suit-giveaway-ipc.json"
    );
    if std::env::var_os("UPDATE_GIVEAWAY_FIXTURE").is_some() {
        std::fs::write(path, serde_json::to_string_pretty(&fixture).unwrap() + "\n").unwrap();
    }
    let stored: serde_json::Value =
        serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
    assert_eq!(fixture, stored);
}

#[tokio::test]
async fn the_roulette_lists_only_the_entrants_the_draw_counted() {
    let (_d, pool) = pool().await;
    let mut c = pool.acquire().await.unwrap();
    let a = viewer(&mut c, 1, true, 10).await;
    let b = viewer(&mut c, 2, true, 10).await;
    let x = viewer(&mut c, 3, true, 10).await;
    let g = store::open(&mut c, &monthly(), "streamer", T0)
        .await
        .unwrap();
    store::register(&mut c, a, Some(2), "m1", T0 + 10)
        .await
        .unwrap();
    store::register(&mut c, b, Some(4), "m2", T0 + 11)
        .await
        .unwrap();
    store::register(&mut c, a, Some(3), "m3", T0 + 12)
        .await
        .unwrap();
    store::register(&mut c, x, Some(9), "m4", T0 + 13)
        .await
        .unwrap();
    // Nothing is listed before the draw.
    assert!(
        store::drawn_entrants(&mut c, &g.id)
            .await
            .unwrap()
            .is_empty()
    );
    quarantine(&mut c, x, "q-x").await;
    store::close_now(&mut c, &g.id, "streamer", T0 + 100)
        .await
        .unwrap();
    assert!(
        store::drawn_entrants(&mut c, &g.id)
            .await
            .unwrap()
            .is_empty()
    );
    store::draw(&mut c, &g.id, "streamer", T0 + 200)
        .await
        .unwrap();

    // Largest first, summed per viewer, without the excluded entrant.
    let listed = store::drawn_entrants(&mut c, &g.id).await.unwrap();
    let got: Vec<(&str, i64)> = listed
        .iter()
        .map(|e| (e.display_name.as_str(), e.weight))
        .collect();
    assert_eq!(got, [("Viewer1", 5), ("Viewer2", 4)]);
    let json = serde_json::to_value(&listed).unwrap();
    assert_eq!(
        json[0],
        serde_json::json!({"displayName": "Viewer1", "weight": 5})
    );
}
