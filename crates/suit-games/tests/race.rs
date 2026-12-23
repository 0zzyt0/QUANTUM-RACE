//! SQP-032: the money side of Quantum Race (lobby, fees, podium, refunds).

use sqlx::{SqliteConnection, SqlitePool};
use suit_core::{DataEnvironment, ErrorCode};
use suit_db::{OpenOptions, open_database};
use suit_economy::{
    MINIGAME_REFUND, Op, Verdict, balances, credit_qc, ensure_rules, refund_qc, set_quarantine,
};
use suit_games::race::proto::{Phase, PrizeKind, TrackSize};
use suit_games::race::round::{
    JoinOutcome, RaceConfig, RaceEnd, cancel_race, cancel_stale_race, finish_race, join_race,
    mark_running, open_race, race_info, start_countdown,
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

/// A follower holding `qc`.
async fn pilot(c: &mut SqliteConnection, n: i64, qc: i64) -> i64 {
    let id = sqlx::query(
        "INSERT INTO users (twitch_user_id, login, display_name, is_follower, created_at, updated_at) \
         VALUES (?, ?, ?, 1, ?, ?)",
    )
    .bind(format!("{}", 2000 + n))
    .bind(format!("pilot{n}"))
    .bind(format!("Pilot{n}"))
    .bind(T0)
    .bind(T0)
    .execute(&mut *c)
    .await
    .unwrap()
    .last_insert_rowid();
    if qc > 0 {
        let ev = format!("seed-{n}");
        let op = Op {
            event_id: &ev,
            actor: "test",
            source: "presence",
            reason: None,
            at: T0,
        };
        credit_qc(c, id, qc, op).await.unwrap();
    }
    id
}

async fn qc(c: &mut SqliteConnection, u: i64) -> i64 {
    balances(c, u).await.unwrap().qc
}

fn config(kind: PrizeKind, amount: i64, fee: i64) -> RaceConfig {
    RaceConfig {
        system: "stanton".into(),
        variant: 0,
        size: TrackSize::Medium,
        prize_kind: kind,
        prize_amount: amount,
        caja_label: (kind == PrizeKind::Caja).then(|| "Una nave".into()),
        entry_fee_qc: fee,
        lobby_seconds: 60,
        laps: 1,
        music_track: "auto".into(),
    }
}

/// Opens a race and joins `n` pilots with 1000 QC each.
async fn lobby(c: &mut SqliteConnection, cfg: RaceConfig, n: i64) -> (String, Vec<i64>) {
    let race = open_race(c, cfg, T0).await.unwrap();
    let base: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM users")
        .fetch_one(&mut *c)
        .await
        .unwrap();
    let mut users = Vec::new();
    for i in 0..n {
        let u = pilot(c, base + i, 1_000).await;
        if i == 0 {
            sqlx::query(
                "INSERT INTO subscription_status (user_id, tier, updated_at) VALUES (?, 'tier1', ?)",
            )
            .bind(u)
            .bind(T0)
            .execute(&mut *c)
            .await
            .unwrap();
        }
        let out = join_race(c, u, &format!("Pilot{i}"), None, T0 + 1_000)
            .await
            .unwrap();
        assert_eq!(out, JoinOutcome::Joined);
        users.push(u);
    }
    (race.id, users)
}

fn order(n: usize) -> Vec<String> {
    (1..=n).map(|i| format!("p{i}")).collect()
}

#[tokio::test]
async fn the_podium_is_paid_55_30_15_once() {
    let (_d, pool) = pool().await;
    let mut c = pool.acquire().await.unwrap();
    let (id, u) = lobby(&mut c, config(PrizeKind::Qc, 1_000, 100), 4).await;
    for x in &u {
        assert_eq!(qc(&mut c, *x).await, 900, "fee charged on joining");
    }
    let (view, entrants) = start_countdown(&mut c, &id, T0 + 60_000).await.unwrap();
    assert_eq!(view.phase, Phase::Countdown);
    assert_eq!(entrants.len(), 4);
    assert!(entrants[0].subscriber && !entrants[1].subscriber);
    mark_running(&mut c, &id, T0 + 70_000).await.unwrap();
    // Pilot 3 wins, then 1, then 4; pilot 2 is last.
    let finish = vec!["p3".into(), "p1".into(), "p4".into(), "p2".into()];
    let done = finish_race(&mut c, &id, &finish, T0 + 160_000)
        .await
        .unwrap();
    assert_eq!(done.phase, Phase::Finished);
    let paid: Vec<_> = done
        .podium
        .iter()
        .map(|p| (p.rank, p.pilot_id.as_str(), p.amount, p.paid))
        .collect();
    assert_eq!(
        paid,
        [
            (1, "p3", Some(550), true),
            (2, "p1", Some(300), true),
            (3, "p4", Some(150), true)
        ]
    );
    assert_eq!(
        [
            qc(&mut c, u[0]).await,
            qc(&mut c, u[1]).await,
            qc(&mut c, u[2]).await,
            qc(&mut c, u[3]).await
        ],
        [1_200, 900, 1_450, 1_050]
    );
    let again = finish_race(&mut c, &id, &finish, T0 + 170_000)
        .await
        .unwrap();
    assert_eq!(again, done, "finishing twice changes nothing");
    assert_eq!(qc(&mut c, u[2]).await, 1_450);
}

#[tokio::test]
async fn a_stream_drop_refunds_every_fee_exactly_once() {
    let (_d, pool) = pool().await;
    let mut c = pool.acquire().await.unwrap();
    for stage in 0..3 {
        let (id, u) = lobby(&mut c, config(PrizeKind::Qc, 1_000, 250), 3).await;
        if stage >= 1 {
            start_countdown(&mut c, &id, T0 + 60_000).await.unwrap();
        }
        if stage >= 2 {
            mark_running(&mut c, &id, T0 + 70_000).await.unwrap();
        }
        let v = cancel_race(&mut c, &id, T0 + 80_000, RaceEnd::Offline)
            .await
            .unwrap();
        assert_eq!(
            (v.phase, v.end_reason, v.refunded, v.podium.len()),
            (Phase::Cancelled, Some(RaceEnd::Offline), 3, 0)
        );
        for x in &u {
            assert_eq!(qc(&mut c, *x).await, 1_000, "stage {stage}");
        }
        let err = cancel_race(&mut c, &id, T0 + 90_000, RaceEnd::Offline)
            .await
            .unwrap_err();
        assert_eq!(err.code, ErrorCode::InvalidArgument);
        let err = finish_race(&mut c, &id, &order(3), T0 + 90_000).await;
        assert_eq!(
            err.unwrap().phase,
            Phase::Cancelled,
            "no podium after a cancel"
        );
        for x in &u {
            assert_eq!(qc(&mut c, *x).await, 1_000);
        }
    }
}

#[tokio::test]
async fn joining_rules() {
    let (_d, pool) = pool().await;
    let mut c = pool.acquire().await.unwrap();
    let u = pilot(&mut c, 1, 1_000).await;
    assert_eq!(
        join_race(&mut c, u, "Pilot1", None, T0).await.unwrap(),
        JoinOutcome::NoLobby
    );
    let race = open_race(&mut c, config(PrizeKind::Qc, 1_000, 600), T0)
        .await
        .unwrap();
    assert_eq!(
        open_race(&mut c, config(PrizeKind::Qc, 10, 0), T0)
            .await
            .unwrap_err()
            .code,
        ErrorCode::GameActive
    );
    assert_eq!(
        join_race(&mut c, u, "Pilot1", Some("nova"), T0 - 1)
            .await
            .unwrap(),
        JoinOutcome::Closed
    );
    assert_eq!(
        join_race(&mut c, u, "Pilot1", Some("nova"), T0 + 1)
            .await
            .unwrap(),
        JoinOutcome::Joined
    );
    assert_eq!(
        join_race(&mut c, u, "Pilot1", None, T0 + 2).await.unwrap(),
        JoinOutcome::AlreadyJoined
    );
    assert_eq!(qc(&mut c, u).await, 400, "charged once");
    let poor = pilot(&mut c, 2, 100).await;
    assert_eq!(
        join_race(&mut c, poor, "Pilot2", None, T0 + 3)
            .await
            .unwrap(),
        JoinOutcome::NotEnoughQc
    );
    assert_eq!(qc(&mut c, poor).await, 100);
    let q = pilot(&mut c, 3, 1_000).await;
    set_quarantine(&mut c, q, true, "q", "test quarantine", "owner", T0)
        .await
        .unwrap();
    assert_eq!(
        join_race(&mut c, q, "Pilot3", None, T0 + 4).await.unwrap(),
        JoinOutcome::NotEligible(Verdict::Quarantined)
    );
    let late = pilot(&mut c, 4, 1_000).await;
    assert_eq!(
        join_race(&mut c, late, "Pilot4", None, T0 + 60_000)
            .await
            .unwrap(),
        JoinOutcome::Closed,
        "the lobby closed"
    );
    // Entries close at the countdown.
    start_countdown(&mut c, &race.id, T0 + 30_000)
        .await
        .unwrap();
    assert_eq!(
        join_race(&mut c, late, "Pilot4", None, T0 + 30_001)
            .await
            .unwrap(),
        JoinOutcome::NoLobby
    );
    let info = race_info(&mut c).await.unwrap().unwrap();
    assert_eq!(info.pilots, ["Pilot1"]);
}

#[tokio::test]
async fn config_bounds() {
    let (_d, pool) = pool().await;
    let mut c = pool.acquire().await.unwrap();
    let bad = [
        config(PrizeKind::Qc, 100, 100),
        config(PrizeKind::Qc, 0, 0),
        config(PrizeKind::Tickets, 1_001, 0),
        RaceConfig {
            caja_label: None,
            ..config(PrizeKind::Caja, 0, 0)
        },
        RaceConfig {
            caja_label: Some("x".into()),
            ..config(PrizeKind::Qc, 100, 0)
        },
        config(PrizeKind::Caja, 5, 0),
        RaceConfig {
            system: "orbit".into(),
            ..config(PrizeKind::Qc, 100, 0)
        },
        // SQP-039: laps only on closed circuits, at most 10; known music.
        RaceConfig {
            laps: 3,
            ..config(PrizeKind::Qc, 100, 0)
        },
        RaceConfig {
            system: "hurston".into(),
            laps: 0,
            ..config(PrizeKind::Qc, 100, 0)
        },
        RaceConfig {
            system: "hurston".into(),
            laps: 11,
            ..config(PrizeKind::Qc, 100, 0)
        },
        RaceConfig {
            music_track: "jazz".into(),
            ..config(PrizeKind::Qc, 100, 0)
        },
        RaceConfig {
            music_track: "custom:0123".into(),
            ..config(PrizeKind::Qc, 100, 0)
        },
        RaceConfig {
            music_track: "custom:0123456789ABCDEF0123456789ABCDEF".into(),
            ..config(PrizeKind::Qc, 100, 0)
        },
        RaceConfig {
            variant: 5,
            ..config(PrizeKind::Qc, 100, 0)
        },
        RaceConfig {
            lobby_seconds: 5,
            ..config(PrizeKind::Qc, 100, 0)
        },
        config(PrizeKind::Tickets, 10, 10_001),
    ];
    for cfg in bad {
        assert_eq!(
            open_race(&mut c, cfg.clone(), T0).await.unwrap_err().code,
            ErrorCode::InvalidArgument,
            "{cfg:?}"
        );
    }
    // A ticket prize may carry a QC fee of any size up to the cap.
    open_race(&mut c, config(PrizeKind::Tickets, 10, 500), T0)
        .await
        .unwrap();
}

#[tokio::test]
async fn a_closed_circuit_opens_with_laps_and_music() {
    let (_d, pool) = pool().await;
    let mut c = pool.acquire().await.unwrap();
    let cfg = RaceConfig {
        system: "microtech".into(),
        laps: 10,
        music_track: "custom:0123456789abcdef0123456789abcdef".into(),
        ..config(PrizeKind::Qc, 100, 0)
    };
    let race = open_race(&mut c, cfg.clone(), T0).await.unwrap();
    assert_eq!(race.config, cfg);
    // Rounds stored before SQP-039 read as one lap with the system's theme.
    let mut old = serde_json::to_value(config(PrizeKind::Qc, 100, 0)).unwrap();
    old.as_object_mut().unwrap().remove("laps");
    old.as_object_mut().unwrap().remove("musicTrack");
    let old: RaceConfig = serde_json::from_value(old).unwrap();
    assert_eq!((old.laps, old.music_track.as_str()), (1, "auto"));
}

#[tokio::test]
async fn la_caja_goes_to_first_only_and_tickets_split_preserving_the_total() {
    let (_d, pool) = pool().await;
    let mut c = pool.acquire().await.unwrap();
    let (id, u) = lobby(&mut c, config(PrizeKind::Caja, 0, 0), 3).await;
    start_countdown(&mut c, &id, T0 + 60_000).await.unwrap();
    mark_running(&mut c, &id, T0 + 70_000).await.unwrap();
    let done = finish_race(&mut c, &id, &order(3), T0 + 160_000)
        .await
        .unwrap();
    assert_eq!(done.podium.len(), 1);
    assert_eq!(done.podium[0].amount, None);
    for x in &u {
        assert_eq!(qc(&mut c, *x).await, 1_000, "free race, no QC moved");
    }
    let claims: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM audit_logs WHERE action = 'race.caja_claim' AND target_id = ?",
    )
    .bind(&id)
    .fetch_one(&mut *c)
    .await
    .unwrap();
    assert_eq!(claims, 1);

    let (id, u) = lobby(&mut c, config(PrizeKind::Tickets, 7, 0), 2).await;
    start_countdown(&mut c, &id, T0 + 60_000).await.unwrap();
    mark_running(&mut c, &id, T0 + 70_000).await.unwrap();
    let done = finish_race(&mut c, &id, &order(2), T0 + 160_000)
        .await
        .unwrap();
    let amounts: Vec<_> = done.podium.iter().map(|p| p.amount).collect();
    assert_eq!(amounts, [Some(5), Some(2)], "7 split for two finishers");
    assert_eq!(balances(&mut c, u[0]).await.unwrap().tickets, 5);
    assert_eq!(balances(&mut c, u[1]).await.unwrap().tickets, 2);
}

#[tokio::test]
async fn a_winner_who_cannot_earn_is_skipped_and_a_pause_cancels() {
    let (_d, pool) = pool().await;
    let mut c = pool.acquire().await.unwrap();
    let (id, u) = lobby(&mut c, config(PrizeKind::Qc, 1_000, 100), 3).await;
    start_countdown(&mut c, &id, T0 + 60_000).await.unwrap();
    mark_running(&mut c, &id, T0 + 70_000).await.unwrap();
    set_quarantine(
        &mut c,
        u[0],
        true,
        "q",
        "test quarantine",
        "owner",
        T0 + 80_000,
    )
    .await
    .unwrap();
    let done = finish_race(&mut c, &id, &order(3), T0 + 160_000)
        .await
        .unwrap();
    assert!(!done.podium[0].paid);
    assert_eq!(qc(&mut c, u[0]).await, 900, "fee kept, no prize");
    assert_eq!(qc(&mut c, u[1]).await, 1_200);

    let (id, u) = lobby(&mut c, config(PrizeKind::Qc, 1_000, 100), 2).await;
    start_countdown(&mut c, &id, T0 + 60_000).await.unwrap();
    mark_running(&mut c, &id, T0 + 70_000).await.unwrap();
    sqlx::query(
        "INSERT OR REPLACE INTO application_settings (key, value_json, updated_at) \
         VALUES ('earning_controls', '{\"qp\":false,\"tickets\":true}', ?)",
    )
    .bind(T0 + 100_000)
    .execute(&mut *c)
    .await
    .unwrap();
    let done = finish_race(&mut c, &id, &order(2), T0 + 160_000)
        .await
        .unwrap();
    assert_eq!(
        (done.phase, done.end_reason),
        (Phase::Cancelled, Some(RaceEnd::Paused))
    );
    for x in &u {
        assert_eq!(qc(&mut c, *x).await, 1_000, "refunded while paused");
    }
}

#[tokio::test]
async fn order_must_list_every_pilot_and_nobody_in_cancels() {
    let (_d, pool) = pool().await;
    let mut c = pool.acquire().await.unwrap();
    let race = open_race(&mut c, config(PrizeKind::Qc, 100, 0), T0)
        .await
        .unwrap();
    let (v, entrants) = start_countdown(&mut c, &race.id, T0 + 60_000)
        .await
        .unwrap();
    assert!(entrants.is_empty());
    assert_eq!(v.end_reason, Some(RaceEnd::NoPilots));

    let (id, _) = lobby(&mut c, config(PrizeKind::Qc, 100, 0), 3).await;
    start_countdown(&mut c, &id, T0 + 60_000).await.unwrap();
    assert!(
        finish_race(&mut c, &id, &order(3), T0 + 61_000)
            .await
            .is_err(),
        "not running"
    );
    mark_running(&mut c, &id, T0 + 70_000).await.unwrap();
    for bad in [
        order(2),
        vec!["p1".into(), "p1".into(), "p2".into()],
        vec!["p1".into(), "p2".into(), "p9".into()],
    ] {
        assert!(finish_race(&mut c, &id, &bad, T0 + 90_000).await.is_err());
    }
}

#[tokio::test]
async fn a_race_left_live_by_a_restart_is_cancelled_and_refunded() {
    let (_d, pool) = pool().await;
    let mut c = pool.acquire().await.unwrap();
    assert!(cancel_stale_race(&mut c, T0).await.unwrap().is_none());
    let (id, u) = lobby(&mut c, config(PrizeKind::Qc, 1_000, 300), 2).await;
    start_countdown(&mut c, &id, T0 + 60_000).await.unwrap();
    mark_running(&mut c, &id, T0 + 70_000).await.unwrap();
    let v = cancel_stale_race(&mut c, T0 + 500_000)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(v.end_reason, Some(RaceEnd::Offline));
    for x in &u {
        assert_eq!(qc(&mut c, *x).await, 1_000);
    }
    assert!(
        cancel_stale_race(&mut c, T0 + 600_000)
            .await
            .unwrap()
            .is_none()
    );
}

/// A prize or refund already written under the round's own event id (a
/// crash between the ledger and the round record) counts as done: the round
/// completes and nobody is paid or refunded twice.
#[tokio::test]
async fn ledger_entries_already_written_count_as_done() {
    let (_d, pool) = pool().await;
    let mut c = pool.acquire().await.unwrap();
    let (id, u) = lobby(&mut c, config(PrizeKind::Qc, 1_000, 100), 3).await;
    start_countdown(&mut c, &id, T0 + 60_000).await.unwrap();
    mark_running(&mut c, &id, T0 + 70_000).await.unwrap();
    let event_id = format!("race:{id}:prize:1");
    let op = Op {
        event_id: &event_id,
        actor: "system",
        source: "community_event",
        reason: None,
        at: T0 + 80_000,
    };
    credit_qc(&mut c, u[0], 550, op).await.unwrap();
    let done = finish_race(&mut c, &id, &order(3), T0 + 80_000)
        .await
        .unwrap();
    assert_eq!(done.phase, Phase::Finished);
    assert_eq!(qc(&mut c, u[0]).await, 900 + 550, "1st paid once");

    let (id, u) = lobby(&mut c, config(PrizeKind::Qc, 1_000, 100), 2).await;
    let event_id = format!("race:{id}:refund:{}", u[0]);
    let op = Op {
        event_id: &event_id,
        actor: "system",
        source: MINIGAME_REFUND,
        reason: None,
        at: T0 + 90_000,
    };
    let charge = format!("race:{id}:fee:{}", u[0]);
    refund_qc(&mut c, u[0], &charge, op).await.unwrap();
    let v = cancel_race(&mut c, &id, T0 + 90_000, RaceEnd::Offline)
        .await
        .unwrap();
    assert_eq!(v.refunded, 2);
    for x in &u {
        assert_eq!(qc(&mut c, *x).await, 1_000, "refunded once");
    }
}
