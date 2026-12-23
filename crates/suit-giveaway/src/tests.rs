use super::*;
use DataEnvironment::{Demo, Production};
use Mode::{Monthly, Public};
use Stake::{Free, Tickets};
use Verdict::{Allowed, AllowedAsGuest, Blacklisted, NotFollower, Quarantined};

fn row(user_id: i64, event_id: &str, stake: Stake, verdict: Verdict) -> Entry {
    Entry {
        event_id: event_id.into(),
        user_id,
        stake,
        verdict,
    }
}

fn snapshot(mode: Mode, entries: Vec<Entry>) -> Snapshot {
    Snapshot::new("draw-1".into(), Demo, mode, entries).unwrap()
}

fn rejects(mode: Mode, entries: Vec<Entry>, code: ErrorCode) {
    let error = Snapshot::new("draw-1".into(), Demo, mode, entries)
        .err()
        .unwrap();
    assert_eq!(error.code, code);
}

fn monthly() -> Vec<Entry> {
    vec![
        row(10, "c", Tickets(2), Allowed),
        row(2, "b", Tickets(4), Allowed),
        row(15, "d", Tickets(1), Allowed),
        row(2, "a", Tickets(3), Allowed),
    ]
}

#[test]
fn monthly_every_ticket_has_one_slot_and_each_viewer_one_range() {
    for roll in 0..10 {
        let s = snapshot(Monthly, monthly());
        assert_eq!((s.participant_count(), s.total_weight()), (3, 10));
        let result = s.finish(roll);
        let expected = match roll {
            0..=6 => (2, 7),
            7..=8 => (10, 2),
            _ => (15, 1),
        };
        assert_eq!((result.winner_user_id, result.winner_weight), expected);
        assert_eq!(result.roll, roll);
    }
}

#[test]
fn public_guests_and_followers_each_have_one_slot() {
    for roll in 0..2 {
        let s = snapshot(
            Public,
            vec![
                row(10, "a", Free, Allowed),
                row(2, "b", Free, AllowedAsGuest),
            ],
        );
        assert_eq!((s.participant_count(), s.total_weight()), (2, 2));
        let result = s.finish(roll);
        assert_eq!(result.winner_user_id, [2, 10][roll as usize]);
        assert_eq!(result.winner_weight, 1);
    }
}

#[test]
fn public_rejects_an_extra_entry_even_with_a_different_event_id() {
    rejects(
        Public,
        vec![
            row(2, "a", Free, AllowedAsGuest),
            row(2, "b", Free, Allowed),
        ],
        ErrorCode::Conflict,
    );
}

#[test]
fn repeated_event_ids_never_add_weight() {
    for other in [2, 9] {
        rejects(
            Monthly,
            vec![
                row(2, "replay", Tickets(1), Allowed),
                row(other, "replay", Tickets(1), Allowed),
            ],
            ErrorCode::DuplicateEvent,
        );
    }
    rejects(
        Public,
        vec![
            row(2, "same", Free, Allowed),
            row(3, "same", Free, AllowedAsGuest),
        ],
        ErrorCode::DuplicateEvent,
    );
}

#[test]
fn blocked_rows_reject_the_whole_snapshot() {
    for (mode, stake) in [(Public, Free), (Monthly, Tickets(2))] {
        for (verdict, code) in [
            (Blacklisted, ErrorCode::Blacklisted),
            (Quarantined, ErrorCode::Quarantined),
            (NotFollower, ErrorCode::NotFollower),
        ] {
            rejects(
                mode,
                vec![
                    row(2, "accepted", stake, Allowed),
                    row(3, "rejected", stake, verdict),
                ],
                code,
            );
        }
    }
    rejects(
        Monthly,
        vec![row(2, "a", Tickets(1), AllowedAsGuest)],
        ErrorCode::NotFollower,
    );
}

#[test]
fn modes_cannot_mix_free_and_paid_entries() {
    rejects(
        Monthly,
        vec![row(1, "a", Free, Allowed)],
        ErrorCode::InvalidArgument,
    );
    for verdict in [Allowed, AllowedAsGuest] {
        rejects(
            Public,
            vec![row(1, "a", Tickets(1), verdict)],
            ErrorCode::InvalidArgument,
        );
    }
}

#[test]
fn no_empty_draw_and_no_invalid_identifiers() {
    rejects(Public, vec![], ErrorCode::InvalidArgument);
    for user in [0, -1] {
        rejects(
            Public,
            vec![row(user, "a", Free, Allowed)],
            ErrorCode::InvalidArgument,
        );
    }
    for id in ["", " ", " padded", "trailing ", "nul\0byte", "new\nline"] {
        rejects(
            Public,
            vec![row(1, id, Free, Allowed)],
            ErrorCode::InvalidArgument,
        );
        assert!(Snapshot::new(id.into(), Demo, Monthly, monthly()).is_err());
    }
}

#[test]
fn weights_are_positive_and_total_stays_exact() {
    for n in [i64::MIN, -1, 0, MAX_EXACT + 1, i64::MAX] {
        rejects(
            Monthly,
            vec![row(1, "a", Tickets(n), Allowed)],
            ErrorCode::InvalidArgument,
        );
    }
    for other in [1, 2] {
        rejects(
            Monthly,
            vec![
                row(1, "a", Tickets(MAX_EXACT), Allowed),
                row(other, "b", Tickets(1), Allowed),
            ],
            ErrorCode::OutOfRange,
        );
    }
    let s = snapshot(
        Monthly,
        vec![
            row(1, "a", Tickets(MAX_EXACT - 1), Allowed),
            row(2, "b", Tickets(1), Allowed),
        ],
    );
    assert_eq!(s.total_weight(), MAX_EXACT);
    assert_eq!(s.finish(MAX_EXACT - 1).winner_user_id, 2);
}

#[test]
fn entry_order_does_not_change_digest_or_selection() {
    let fixed = snapshot(Monthly, monthly()).finish(7);
    for shift in 0..4 {
        let mut rows = monthly();
        rows.reverse();
        rows.rotate_left(shift);
        let draw = snapshot(Monthly, rows).finish(7);
        assert_eq!(draw.entries_sha256, fixed.entries_sha256);
        assert_eq!(draw.winner_user_id, fixed.winner_user_id);
    }
}

#[test]
fn digest_binds_context_and_the_original_rows() {
    let single = || vec![row(2, "é", Tickets(1), Allowed)];
    let base = snapshot(Monthly, single());
    for different in [
        Snapshot::new("draw-2".into(), Demo, Monthly, single()).unwrap(),
        Snapshot::new("draw-1".into(), Production, Monthly, single()).unwrap(),
        snapshot(Public, vec![row(2, "é", Free, Allowed)]),
        snapshot(Monthly, vec![row(3, "é", Tickets(1), Allowed)]),
        snapshot(Monthly, vec![row(2, "e", Tickets(1), Allowed)]),
        snapshot(Monthly, vec![row(2, "é", Tickets(2), Allowed)]),
    ] {
        assert_ne!(base.entries_sha256(), different.entries_sha256());
    }
    let split = snapshot(
        Monthly,
        vec![
            row(2, "a", Tickets(1), Allowed),
            row(2, "b", Tickets(1), Allowed),
        ],
    );
    let joined = snapshot(Monthly, vec![row(2, "a", Tickets(2), Allowed)]);
    assert_eq!(split.total_weight(), joined.total_weight());
    assert_ne!(split.entries_sha256(), joined.entries_sha256());
}

#[test]
fn sample_rejects_the_incomplete_prefix_and_accepts_the_threshold() {
    // 2^64 mod 10 = 6. The rejected words cannot decide a winner.
    let mut words = 0..=6;
    assert_eq!(sample(10, || Ok(words.next().unwrap())).unwrap(), 6);
    assert_eq!(words.next(), None);
    assert_eq!(sample(10, || Ok(u64::MAX)).unwrap(), 5);
    assert_eq!(sample(8, || Ok(0)).unwrap(), 0);
    assert_eq!(sample(1, || Ok(u64::MAX)).unwrap(), 0);
}

#[test]
fn sample_matches_wide_integer_boundaries() {
    for bound in (1..=512).chain([MAX_EXACT as u64]) {
        let threshold = ((1_u128 << 64) % u128::from(bound)) as u64;
        let mut words = [threshold, u64::MAX].into_iter();
        assert_eq!(
            sample(bound, || Ok(words.next().unwrap())).unwrap(),
            threshold
        );
        assert_eq!(words.next(), Some(u64::MAX));
        if threshold > 0 {
            let mut words = [threshold - 1, bound].into_iter();
            assert_eq!(sample(bound, || Ok(words.next().unwrap())).unwrap(), 0);
            assert!(words.next().is_none());
        }
    }
}

#[test]
fn entropy_failure_is_terminal_even_after_rejection() {
    for mut words in [vec![], vec![5]] {
        let result = sample(10, || words.pop().ok_or_else(|| Error::internal("failed")));
        assert_eq!(result.unwrap_err().code, ErrorCode::Internal);
    }
}

#[test]
fn os_draw_returns_consistent_internal_evidence() {
    let s = snapshot(Monthly, monthly());
    let digest = s.entries_sha256().to_owned();
    let d = s.draw().unwrap();
    assert_eq!(d.giveaway_id, "draw-1");
    assert_eq!(d.mode, Monthly);
    assert_eq!(d.environment, Demo);
    assert_eq!(d.total_weight, 10);
    assert!((0..d.total_weight).contains(&d.roll));
    assert_eq!(d.rng, "os");
    assert_eq!(d.algorithm, "weighted-v1");
    assert_eq!(d.entries_sha256, digest);
    assert_eq!(d.entries_sha256.len(), 64);
    assert_eq!(
        snapshot(Monthly, monthly()).finish(d.roll).winner_user_id,
        d.winner_user_id
    );
}

#[test]
fn every_small_three_viewer_distribution_preserves_the_exact_weights() {
    // Enumerate the complete roll domain. No tolerance or random sampling.
    for a in 1..=8 {
        for b in 1..=8 {
            for c in 1..=8 {
                let mut slots = [0; 3];
                for roll in 0..a + b + c {
                    let s = snapshot(
                        Monthly,
                        vec![
                            row(3, "three", Tickets(c), Allowed),
                            row(2, "two", Tickets(b), Allowed),
                            row(1, "one", Tickets(a), Allowed),
                        ],
                    );
                    let winner = s.finish(roll);
                    slots[(winner.winner_user_id - 1) as usize] += 1;
                }
                assert_eq!(slots, [a, b, c]);
            }
        }
    }
}

mod vectors;
