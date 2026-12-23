//! End-to-end tests for SQP-063: bits, gift subs and own subscriptions pay real
//! QC using versioned settings (`qcPerBit`, `qcPerGiftSub`) and eligibility gates.

use suit_core::DataEnvironment;
use suit_db::{OpenOptions, open_database};
use suit_economy::{
    CheerEvent, EarningSettings, EventRewardOutcome, GiftSubEvent, SubTier, SubscriptionEvent,
    ViewerInput, award_cheer, award_gift_sub, award_subscription, balances, save_earning_settings,
    set_quarantine, upsert_viewer,
};

async fn open_demo() -> (tempfile::TempDir, suit_db::Database) {
    let dir = tempfile::tempdir().unwrap();
    let db = open_database(OpenOptions::new(
        dir.path().join("suit.demo.sqlite"),
        DataEnvironment::Demo,
    ))
    .await
    .unwrap();
    (dir, db)
}

async fn open_prod() -> (tempfile::TempDir, suit_db::Database) {
    let dir = tempfile::tempdir().unwrap();
    let db = open_database(OpenOptions::new(
        dir.path().join("suit.sqlite"),
        DataEnvironment::Production,
    ))
    .await
    .unwrap();
    (dir, db)
}

async fn seed_follower(conn: &mut sqlx::SqliteConnection, id: &str, login: &str) -> i64 {
    upsert_viewer(
        conn,
        &ViewerInput {
            twitch_user_id: id,
            login,
            display_name: login,
            is_follower: Some(true),
        },
        1_000,
    )
    .await
    .unwrap()
}

#[tokio::test]
async fn cheer_uses_versioned_qc_per_bit_is_idempotent_and_ignores_anonymous() {
    let (_dir, db) = open_demo().await;
    let mut conn = db.pool.acquire().await.unwrap();
    let uid = seed_follower(&mut conn, "1001", "pilot_alpha").await;

    // Default qc_per_bit = 1 -> 250 bits = 250 QC
    let cheer = CheerEvent {
        event_id: "msg-cheer-1",
        sender: Some(ViewerInput {
            twitch_user_id: "1001",
            login: "pilot_alpha",
            display_name: "pilot_alpha",
            is_follower: None,
        }),
        bits: 250,
        at: 2_000,
    };
    assert_eq!(
        award_cheer(&mut conn, &cheer).await.unwrap(),
        EventRewardOutcome::Credited { qc: 250 }
    );
    // Exact replay is idempotent (no double credit)
    assert_eq!(
        award_cheer(&mut conn, &cheer).await.unwrap(),
        EventRewardOutcome::Duplicate
    );
    assert_eq!(balances(&mut conn, uid).await.unwrap().qc, 250);

    // Update Settings -> qc_per_bit = 4 at t = 5_000
    save_earning_settings(
        &mut conn,
        &EarningSettings {
            qc_per_minute: 10,
            interval_minutes: 5,
            qc_per_bit: 4,
            qc_per_gift_sub: 200,
            qc_per_ticket: 1_000,
        },
        "owner",
        5_000,
    )
    .await
    .unwrap();

    // Cheer after rules update uses new qc_per_bit = 4 -> 100 bits = 400 QC
    let cheer2 = CheerEvent {
        event_id: "msg-cheer-2",
        sender: cheer.sender.clone(),
        bits: 100,
        at: 6_000,
    };
    assert_eq!(
        award_cheer(&mut conn, &cheer2).await.unwrap(),
        EventRewardOutcome::Credited { qc: 400 }
    );
    assert_eq!(balances(&mut conn, uid).await.unwrap().qc, 650);

    // Anonymous cheer earns 0 QC
    let anon = CheerEvent {
        event_id: "msg-cheer-anon",
        sender: None,
        bits: 500,
        at: 7_000,
    };
    assert_eq!(
        award_cheer(&mut conn, &anon).await.unwrap(),
        EventRewardOutcome::Ignored
    );
}

#[tokio::test]
async fn gift_sub_uses_qc_per_gift_sub_and_package_tiers_and_records_event_once() {
    let (_dir, db) = open_demo().await;
    let mut conn = db.pool.acquire().await.unwrap();
    let uid = seed_follower(&mut conn, "2001", "gifter_ace").await;

    // Default baseQpPerGift = 200; 5 gifts -> tier size 5 (12000 bp = 1.2x) -> 5 * 200 * 1.2 = 1200 QC
    let gift = GiftSubEvent {
        event_id: "msg-gift-1",
        gifter: Some(ViewerInput {
            twitch_user_id: "2001",
            login: "gifter_ace",
            display_name: "gifter_ace",
            is_follower: None,
        }),
        tier: SubTier::Tier1,
        quantity: 5,
        at: 2_000,
    };
    assert_eq!(
        award_gift_sub(&mut conn, &gift).await.unwrap(),
        EventRewardOutcome::Credited { qc: 1_200 }
    );
    assert_eq!(
        award_gift_sub(&mut conn, &gift).await.unwrap(),
        EventRewardOutcome::Duplicate
    );
    assert_eq!(balances(&mut conn, uid).await.unwrap().qc, 1_200);

    // Update Settings -> qc_per_gift_sub = 300 at t = 4_000; 1 gift (1.0x) -> 300 QC
    save_earning_settings(
        &mut conn,
        &EarningSettings {
            qc_per_minute: 10,
            interval_minutes: 5,
            qc_per_bit: 1,
            qc_per_gift_sub: 300,
            qc_per_ticket: 1_000,
        },
        "owner",
        4_000,
    )
    .await
    .unwrap();
    let gift2 = GiftSubEvent {
        event_id: "msg-gift-2",
        gifter: gift.gifter.clone(),
        tier: SubTier::Tier2,
        quantity: 1,
        at: 5_000,
    };
    assert_eq!(
        award_gift_sub(&mut conn, &gift2).await.unwrap(),
        EventRewardOutcome::Credited { qc: 300 }
    );
    assert_eq!(balances(&mut conn, uid).await.unwrap().qc, 1_500);

    // Anonymous gift is recorded in gift_subscription_events with 0 QC
    let anon = GiftSubEvent {
        event_id: "msg-gift-anon",
        gifter: None,
        tier: SubTier::Tier1,
        quantity: 3,
        at: 6_000,
    };
    assert_eq!(
        award_gift_sub(&mut conn, &anon).await.unwrap(),
        EventRewardOutcome::Ignored
    );
    let recorded: (i64, i64) = sqlx::query_as(
        "SELECT is_anonymous, loyalty_qp_awarded FROM gift_subscription_events WHERE event_id = 'msg-gift-anon'",
    )
    .fetch_one(&mut *conn)
    .await
    .unwrap();
    assert_eq!(recorded, (1, 0));
}

#[tokio::test]
async fn own_sub_and_resub_pay_bonus_but_gifted_recipient_gets_zero() {
    let (_dir, db) = open_demo().await;
    let mut conn = db.pool.acquire().await.unwrap();
    let uid = seed_follower(&mut conn, "3001", "sub_pilot").await;
    let viewer = ViewerInput {
        twitch_user_id: "3001",
        login: "sub_pilot",
        display_name: "sub_pilot",
        is_follower: None,
    };

    // Gifted recipient: 0 QC
    let gifted = SubscriptionEvent {
        event_id: "msg-sub-gift",
        viewer: viewer.clone(),
        tier: SubTier::Tier1,
        is_gift: true,
        is_resub: false,
        at: 2_000,
    };
    assert_eq!(
        award_subscription(&mut conn, &gifted).await.unwrap(),
        EventRewardOutcome::Ignored
    );
    assert_eq!(balances(&mut conn, uid).await.unwrap().qc, 0);

    // Own Tier 2 sub: 1000 QC
    let own = SubscriptionEvent {
        event_id: "msg-sub-own",
        viewer: viewer.clone(),
        tier: SubTier::Tier2,
        is_gift: false,
        is_resub: false,
        at: 3_000,
    };
    assert_eq!(
        award_subscription(&mut conn, &own).await.unwrap(),
        EventRewardOutcome::Credited { qc: 1_000 }
    );

    // Resub Tier 1: 500 QC
    let resub = SubscriptionEvent {
        event_id: "msg-resub-1",
        viewer,
        tier: SubTier::Tier1,
        is_gift: false,
        is_resub: true,
        at: 4_000,
    };
    assert_eq!(
        award_subscription(&mut conn, &resub).await.unwrap(),
        EventRewardOutcome::Credited { qc: 500 }
    );
    assert_eq!(balances(&mut conn, uid).await.unwrap().qc, 1_500);
}

#[tokio::test]
async fn paused_earning_and_ineligible_viewers_never_receive_qc() {
    // Production starts with QC earning OFF -> returns Paused, 0 QC
    let (_dir_p, prod) = open_prod().await;
    let mut pconn = prod.pool.acquire().await.unwrap();
    let puid = seed_follower(&mut pconn, "4001", "prod_viewer").await;
    assert_eq!(
        award_cheer(
            &mut pconn,
            &CheerEvent {
                event_id: "prod-paused-1",
                sender: Some(ViewerInput {
                    twitch_user_id: "4001",
                    login: "prod_viewer",
                    display_name: "prod_viewer",
                    is_follower: None,
                }),
                bits: 100,
                at: 2_000,
            }
        )
        .await
        .unwrap(),
        EventRewardOutcome::Paused
    );
    assert_eq!(balances(&mut pconn, puid).await.unwrap().qc, 0);

    // Demo: non-follower and quarantined viewer return Ineligible, 0 QC
    let (_dir_d, demo) = open_demo().await;
    let mut dconn = demo.pool.acquire().await.unwrap();
    let non_follower = ViewerInput {
        twitch_user_id: "4002",
        login: "outsider",
        display_name: "outsider",
        is_follower: Some(false),
    };
    let nf_id = upsert_viewer(&mut dconn, &non_follower, 1_000)
        .await
        .unwrap();
    assert_eq!(
        award_cheer(
            &mut dconn,
            &CheerEvent {
                event_id: "nf-cheer-1",
                sender: Some(non_follower),
                bits: 200,
                at: 2_000,
            }
        )
        .await
        .unwrap(),
        EventRewardOutcome::Ineligible
    );
    assert_eq!(balances(&mut dconn, nf_id).await.unwrap().qc, 0);

    let q_id = seed_follower(&mut dconn, "4003", "quarantined_pilot").await;
    set_quarantine(&mut dconn, q_id, true, "q-1", "test reason", "owner", 1_500)
        .await
        .unwrap();
    assert_eq!(
        award_cheer(
            &mut dconn,
            &CheerEvent {
                event_id: "q-cheer-1",
                sender: Some(ViewerInput {
                    twitch_user_id: "4003",
                    login: "quarantined_pilot",
                    display_name: "quarantined_pilot",
                    is_follower: None,
                }),
                bits: 200,
                at: 2_000,
            }
        )
        .await
        .unwrap(),
        EventRewardOutcome::Ineligible
    );
    assert_eq!(balances(&mut dconn, q_id).await.unwrap().qc, 0);
}
