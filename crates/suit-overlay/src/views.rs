//! Views (OBS pages) and the key scopes that may read them.

use serde::{Deserialize, Serialize};

/// An OBS page. The names match `SUIT_OVERLAY_VIEWS` in
/// `apps/suit-overlay/src/protocol.ts`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum View {
    Balance,
    Ranking,
    Giveaway,
    Alerts,
    Banner,
    Hangar,
    Coin,
    Quiz,
    Race,
    Mining,
    Datahack,
}

impl View {
    pub const ALL: [View; 11] = [
        View::Balance,
        View::Ranking,
        View::Giveaway,
        View::Alerts,
        View::Banner,
        View::Hangar,
        View::Coin,
        View::Quiz,
        View::Race,
        View::Mining,
        View::Datahack,
    ];

    pub fn as_str(self) -> &'static str {
        match self {
            View::Balance => "balance",
            View::Ranking => "ranking",
            View::Giveaway => "giveaway",
            View::Alerts => "alerts",
            View::Banner => "banner",
            View::Hangar => "hangar",
            View::Coin => "coin",
            View::Quiz => "quiz",
            View::Race => "race",
            View::Mining => "mining",
            View::Datahack => "datahack",
        }
    }

    pub fn parse(name: &str) -> Option<View> {
        View::ALL.into_iter().find(|v| v.as_str() == name)
    }

    /// v1 page names that have a SUIT page under another name. Old OBS
    /// sources are redirected, keeping their query string.
    pub fn from_v1_alias(name: &str) -> Option<View> {
        match name {
            "leaderboard" => Some(View::Ranking),
            "subalerts" => Some(View::Alerts),
            _ => None,
        }
    }

    /// The key scope that may read this view.
    pub fn scope(self) -> Scope {
        match self {
            View::Race | View::Hangar => Scope::Race,
            View::Balance | View::Giveaway => Scope::Hud,
            View::Coin => Scope::Coin,
            View::Banner => Scope::Banner,
            View::Quiz => Scope::Quiz,
            View::Ranking => Scope::Leaderboard,
            View::Alerts => Scope::Subalerts,
            View::Mining => Scope::Mining,
            View::Datahack => Scope::Datahack,
        }
    }

    pub(crate) fn index(self) -> usize {
        self as usize
    }
}

/// A key scope. The first seven are the v1 scopes, so v1 keys can be
/// imported one to one.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Scope {
    Race,
    Hud,
    Coin,
    Banner,
    Quiz,
    Leaderboard,
    Subalerts,
    Mining,
    Datahack,
}

impl Scope {
    pub const ALL: [Scope; 9] = [
        Scope::Race,
        Scope::Hud,
        Scope::Coin,
        Scope::Banner,
        Scope::Quiz,
        Scope::Leaderboard,
        Scope::Subalerts,
        Scope::Mining,
        Scope::Datahack,
    ];

    pub fn as_str(self) -> &'static str {
        match self {
            Scope::Race => "race",
            Scope::Hud => "hud",
            Scope::Coin => "coin",
            Scope::Banner => "banner",
            Scope::Quiz => "quiz",
            Scope::Leaderboard => "leaderboard",
            Scope::Subalerts => "subalerts",
            Scope::Mining => "mining",
            Scope::Datahack => "datahack",
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_view_round_trips_and_has_a_scope() {
        for v in View::ALL {
            assert_eq!(View::parse(v.as_str()), Some(v));
            assert_eq!(View::ALL[v.index()], v);
            assert!(Scope::ALL.contains(&v.scope()));
        }
        assert_eq!(View::parse("standings"), None);
        assert_eq!(View::from_v1_alias("leaderboard"), Some(View::Ranking));
        assert_eq!(View::from_v1_alias("subalerts"), Some(View::Alerts));
    }
}
