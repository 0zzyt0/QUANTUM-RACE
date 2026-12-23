use suit_games::{
    RewardKind,
    datahack::{Action, DURATION_MS, Outcome, Round, Rules},
};

const START: i64 = 1000;
const QC: Rules = Rules {
    entry_cost_qc: 50,
    prize_kind: RewardKind::Qc,
    prize_amount: 1500,
};
const TICKETS: Rules = Rules {
    prize_kind: RewardKind::Tickets,
    prize_amount: 2,
    ..QC
};

fn round(rules: Rules) -> Round {
    Round::start(rules, "Carrack", &[11, 22], START).unwrap()
}

#[test]
fn first_correct_player_gets_the_configured_amount_once() {
    for rules in [QC, TICKETS] {
        let mut r = round(rules);
        assert_eq!(
            r.play(11, "!hack Aurora", START),
            Action::Miss { remaining: 1 }
        );
        assert_eq!(r.play(11, "!HACK cArRaCk", START + 1), Action::Solved);
        assert_eq!(r.play(22, "!hack Carrack", START + 2), Action::Ignored);
        r.expire(r.deadline());
        assert_eq!(
            r.outcome(),
            Some(Outcome::Solved {
                user: 11,
                kind: rules.prize_kind,
                amount: rules.prize_amount
            })
        );
        assert_eq!(r.view(START + 2).revealed_word, Some("CARRACK"));
    }
}

#[test]
fn two_lives_per_player_and_no_reward_for_exhaustion() {
    let mut r = round(QC);
    for id in [11, 22] {
        assert_eq!(r.lives(id), Some(2));
        assert_eq!(
            r.play(id, "!hack atlas", START),
            Action::Miss { remaining: 1 }
        );
        assert_eq!(
            r.play(id, "!hack terrapin", START + 1),
            Action::Miss { remaining: 0 }
        );
        assert_eq!(r.play(id, "!hack carrack", START + 2), Action::Ignored);
        assert_eq!(r.lives(id), Some(0));
        if id == 11 {
            assert_eq!(r.outcome(), None);
        }
    }
    assert_eq!(r.outcome(), Some(Outcome::NoWinner));
}

#[test]
fn input_and_window_guards_preserve_lives() {
    let mut r = round(TICKETS);
    for text in [
        "carrack",
        "hack carrack",
        "!hack",
        "!letra",
        "!letra XX",
        "!hack uno dos",
        "!hack 💬",
        "!hackx carrack",
    ] {
        assert_eq!(r.play(11, text, START + 90000), Action::Ignored);
    }
    assert_eq!(r.play(33, "!hack carrack", START), Action::Ignored);
    assert_eq!(r.play(11, "!hack carrack", START - 1), Action::Ignored);
    assert_eq!(
        r.play(11, "!hack carrack", START + DURATION_MS),
        Action::Ignored
    );
    assert_eq!(r.lives(11), Some(2));
    r.expire(START + 299999);
    assert_eq!(r.outcome(), None);
    r.expire(START + 300000);
    assert_eq!(r.outcome(), Some(Outcome::NoWinner));
    assert_eq!(r.view(START + 300000).revealed_word, Some("CARRACK"));
}

#[test]
fn three_global_hints_are_timed_and_reveal_all_positions() {
    let mut r = round(QC);
    assert_eq!(r.play(11, "!letra c", START + 89999), Action::Ignored);
    assert_eq!(r.play(11, "!letra c", START + 90000), Action::LetterUsed);
    assert_eq!(r.view(START + 90000).masked_pattern, "C____C_");
    assert_eq!(r.view(START + 90000).wildcard_cooldown_remaining_ms, 90000);
    assert_eq!(r.play(22, "!letra A", START + 179999), Action::Ignored);
    assert_eq!(r.play(22, "!letra C", START + 180000), Action::Ignored);
    assert_eq!(r.play(22, "!letra A", START + 180000), Action::LetterUsed);
    assert_eq!(r.play(11, "!letra R", START + 270000), Action::LetterUsed);
    assert_eq!(r.play(22, "!letra K", START + 270001), Action::Ignored);
    let public = serde_json::to_value(r.view(START + 270001)).unwrap();
    assert_eq!(public["maskedPattern"], "CARRAC_");
    assert_eq!(public["wildcardsUsed"], 3);
    assert!(public.get("revealedWord").is_none());
    assert!(!public.to_string().contains("CARRACK"));
    assert_eq!(r.lives(11), Some(2));
    assert_eq!(r.lives(22), Some(2));
}

#[test]
fn cancellation_never_reveals_the_word() {
    let mut r = round(QC);
    r.cancel();
    r.expire(r.deadline());
    assert_eq!(r.play(11, "!hack carrack", START), Action::Ignored);
    assert_eq!(r.outcome(), Some(Outcome::Cancelled));
    assert_eq!(r.view(r.deadline()).revealed_word, None);
}

#[test]
fn invalid_lobbies_are_rejected_before_play() {
    for bad in [
        Rules {
            entry_cost_qc: 0,
            ..QC
        },
        Rules {
            entry_cost_qc: 1500,
            ..QC
        },
        Rules {
            prize_amount: 0,
            ..TICKETS
        },
    ] {
        assert!(Round::start(bad, "Carrack", &[11], START).is_err());
    }
    for bad in ["", "AAAA", "CARR AC", "HACK!"] {
        assert!(Round::start(QC, bad, &[11], START).is_err());
    }
    assert!(Round::start(QC, "Carrack", &[11, 11], START).is_err());
    assert!(Round::start(QC, "Carrack", &[], START).is_err());
}

#[test]
fn spanish_accents_are_optional_and_enye_is_distinct() {
    let mut r = Round::start(QC, "Cañón", &[11], START).unwrap();
    assert_eq!(
        r.play(11, "!hack canon", START),
        Action::Miss { remaining: 1 }
    );
    assert_eq!(r.play(11, "!hack cañon", START + 1), Action::Solved);
}
