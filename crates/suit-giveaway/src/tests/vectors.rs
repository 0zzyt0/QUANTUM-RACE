//! Independent weighted-v1 fixtures from Gemini's Node.js implementation.
//! https://github.com/0zzyt0/QUANTUM-RACE/pull/109#issuecomment-7740409502
//! The first case was also checked in Python by Claude. Never regenerate
//! these expected values from the Rust implementation under test.

use super::*;

/// Each expected range is (viewer, first roll, exclusive end).
fn check(
    id: &str,
    environment: DataEnvironment,
    mode: Mode,
    entries: impl Fn() -> Vec<Entry>,
    digest: &str,
    ranges: &[(UserId, i64, i64)],
) {
    let total = ranges.last().unwrap().2;
    for &(user, start, end) in ranges {
        for roll in [start, end - 1] {
            let snapshot = Snapshot::new(id.into(), environment, mode, entries()).unwrap();
            assert_eq!(snapshot.entries_sha256(), digest, "{id}");
            assert_eq!(snapshot.participant_count(), ranges.len(), "{id}");
            let draw = snapshot.finish(roll);
            assert_eq!(draw.total_weight, total, "{id}");
            assert_eq!(draw.entries_sha256, digest, "{id}");
            assert_eq!(
                (draw.roll, draw.winner_user_id, draw.winner_weight),
                (roll, user, end - start),
                "{id} roll {roll}",
            );
        }
    }
}

#[test]
fn shared_monthly_fixture() {
    check(
        "v1",
        Demo,
        Monthly,
        monthly,
        "bd68358c9ddf7fc93f9afe0b3088be034510f886b36bd3fc77d7cd811f92f470",
        &[(2, 0, 7), (10, 7, 9), (15, 9, 10)],
    );
}

#[test]
fn public_guests_and_unicode_events() {
    check(
        "gw-pub-demo-2026-12",
        Demo,
        Public,
        || {
            vec![
                row(300, "evt-ñ-01", Free, AllowedAsGuest),
                row(10, "evt-🚀-02", Free, Allowed),
                row(42, "evt-a-03", Free, AllowedAsGuest),
            ]
        },
        "9997fd8890e2bed1c79300ab2ffdaaf4a26100f571bbe04393a1125c09fcc4bd",
        &[(10, 0, 1), (42, 1, 2), (300, 2, 3)],
    );
}

#[test]
fn repeated_users_and_utf8_event_order() {
    check(
        "gw-mon-prod-2026-12",
        Production,
        Monthly,
        || {
            vec![
                row(20, "tkt-z", Tickets(3), Allowed),
                row(7, "tkt-é", Tickets(2), Allowed),
                row(100, "tkt-01", Tickets(1), Allowed),
                row(20, "tkt-a", Tickets(4), Allowed),
                row(7, "tkt-b", Tickets(5), Allowed),
            ]
        },
        "4c0260485f87af9c4465063ef1bb18150329f2b6ccee8c2f2faa6cad73559a88",
        &[(7, 0, 7), (20, 7, 14), (100, 14, 15)],
    );
}

#[test]
fn single_ticket() {
    check(
        "gw-single-01",
        Demo,
        Monthly,
        || vec![row(1, "ev-1", Tickets(1), Allowed)],
        "5bdc6a2aa895675f5f0db7ee3885c555474a806832e1226c4e3407447eab8a5c",
        &[(1, 0, 1)],
    );
}

#[test]
fn largest_exact_total() {
    check(
        "gw-highweight-2026",
        Production,
        Monthly,
        || {
            vec![
                row(502, "hw-2", Tickets(4_503_599_627_370_496), Allowed),
                row(501, "hw-1", Tickets(4_503_599_627_370_495), Allowed),
            ]
        },
        "1d50dd3bcf2c2f7d947d3802aa86c433c15f6be6e7b21f7760963ac76d6d5d57",
        &[
            (501, 0, 4_503_599_627_370_495),
            (502, 4_503_599_627_370_495, 9_007_199_254_740_991),
        ],
    );
}

#[test]
fn numeric_user_order_and_utf8_giveaway_length() {
    check(
        "sorteo-público-ñ-2026",
        Production,
        Public,
        || {
            vec![
                row(9, "ev-9", Free, Allowed),
                row(1000, "ev-1000", Free, AllowedAsGuest),
                row(2, "ev-2", Free, Allowed),
                row(15, "ev-15", Free, Allowed),
            ]
        },
        "f6170907efe388f3e2ad9c12ca58bb28d7f6fc11441471bd9a1bacda64652279",
        &[(2, 0, 1), (9, 1, 2), (15, 2, 3), (1000, 3, 4)],
    );
}
