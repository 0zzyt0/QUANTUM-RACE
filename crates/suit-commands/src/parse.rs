//! Chat text is untrusted input: only `!alias` and `!alias <n>` are understood,
//! everything else is ignored (port of v1 `parseCommand`, QR-012).

use std::collections::HashMap;

/// Commands handled by SUIT so far.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Command {
    /// `!cartera` / `!monedero`: own QC and Tickets.
    Wallet,
    /// `!canjear [n]` / `!reclamar [n]`: QC → Tickets.
    Redeem,
    /// `!cara`: a heads vote in the open Cara o Cruz round.
    Heads,
    /// `!cruz`: a tails vote in the open Cara o Cruz round.
    Tails,
    /// `!unirse`: join the active game lobby (pays the entry fee).
    Join,
    /// `!turbo`: one of the 3 boosts of a running race.
    Turbo,
    /// `!registrar [n]` / `!participar [n]`: enter the open giveaway
    /// (n Tickets in a monthly one; one free entry in a public one).
    Register,
}

pub const COMMANDS: [Command; 7] = [
    Command::Wallet,
    Command::Redeem,
    Command::Heads,
    Command::Tails,
    Command::Join,
    Command::Turbo,
    Command::Register,
];

impl Command {
    /// Default aliases, Spanish first. Lower case ASCII, without `!`.
    pub fn default_aliases(self) -> &'static [&'static str] {
        match self {
            Command::Wallet => &["cartera", "monedero"],
            Command::Redeem => &["canjear", "reclamar"],
            Command::Heads => &["cara"],
            Command::Tails => &["cruz"],
            Command::Join => &["unirse", "join"],
            Command::Turbo => &["turbo"],
            Command::Register => &["registrar", "participar"],
        }
    }
}

/// What followed the alias.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Arg {
    None,
    /// A plain non-negative integer of up to 7 digits; the range is NOT checked here.
    Count(u32),
    /// Anything else: «-5», «1.5», «abc», two numbers…
    Invalid,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Parsed {
    pub command: Command,
    pub alias: String,
    pub arg: Arg,
}

const MAX_TEXT: usize = 500;

fn is_alias(s: &str) -> bool {
    (1..=25).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_')
}

/// Alias → command, refusing invalid or duplicated aliases.
#[derive(Debug, Clone)]
pub struct Aliases(HashMap<String, Command>);

impl Aliases {
    pub fn new<'a>(
        pairs: impl IntoIterator<Item = (Command, &'a [&'a str])>,
    ) -> Result<Self, String> {
        let mut map = HashMap::new();
        for (command, list) in pairs {
            for raw in list {
                let alias = raw.to_ascii_lowercase();
                if !is_alias(&alias) {
                    return Err(format!("invalid alias «{raw}»"));
                }
                if map.insert(alias.clone(), command).is_some() {
                    return Err(format!("alias «{alias}» used twice"));
                }
            }
        }
        Ok(Self(map))
    }

    pub fn parse(&self, text: &str) -> Option<Parsed> {
        if text.is_empty() || text.len() > MAX_TEXT {
            return None;
        }
        let rest = text.trim_start().strip_prefix('!')?;
        let end = rest
            .find(|c: char| !(c.is_ascii_alphanumeric() || c == '_'))
            .unwrap_or(rest.len());
        let (word, tail) = rest.split_at(end);
        // The alias must be followed by whitespace or the end of the message.
        if !is_alias(word) || !(tail.is_empty() || tail.starts_with(char::is_whitespace)) {
            return None;
        }
        let alias = word.to_ascii_lowercase();
        let command = *self.0.get(&alias)?;
        let words: Vec<&str> = tail.split_whitespace().collect();
        let arg = match words.split_first() {
            None => Arg::None,
            Some((first, more)) => {
                let plain =
                    (1..=7).contains(&first.len()) && first.bytes().all(|b| b.is_ascii_digit());
                if !plain || more.iter().any(|w| w.bytes().any(|b| b.is_ascii_digit())) {
                    Arg::Invalid
                } else {
                    first.parse().map_or(Arg::Invalid, Arg::Count)
                }
            }
        };
        Some(Parsed {
            command,
            alias,
            arg,
        })
    }
}

impl Default for Aliases {
    fn default() -> Self {
        Self::new(COMMANDS.iter().map(|c| (*c, c.default_aliases())))
            .expect("default aliases are valid")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn p(text: &str) -> Option<(Command, Arg)> {
        Aliases::default().parse(text).map(|x| (x.command, x.arg))
    }

    #[test]
    fn parses_like_v1() {
        assert_eq!(p("!cartera"), Some((Command::Wallet, Arg::None)));
        assert_eq!(p("  !MONEDERO  "), Some((Command::Wallet, Arg::None)));
        assert_eq!(p("!canjear 5"), Some((Command::Redeem, Arg::Count(5))));
        assert_eq!(
            p("!canjear 5 Kappa"),
            Some((Command::Redeem, Arg::Count(5)))
        );
        assert_eq!(p("!reclamar\t007"), Some((Command::Redeem, Arg::Count(7))));
        for bad in [
            "!canjear -5",
            "!canjear 1.5",
            "!canjear abc",
            "!canjear 5 6",
            "!canjear 12345678",
        ] {
            assert_eq!(p(bad), Some((Command::Redeem, Arg::Invalid)), "{bad}");
        }
        for ignored in [
            "cartera",
            "hola !cartera",
            "!carteras",
            "!cartera!",
            "!",
            "!desconocido",
            "! cartera",
        ] {
            assert_eq!(p(ignored), None, "{ignored}");
        }
        assert_eq!(p(&format!("!cartera {}", "x".repeat(500))), None);
        assert_eq!(p("!cara"), Some((Command::Heads, Arg::None)));
        assert_eq!(p("!unirse"), Some((Command::Join, Arg::None)));
        assert_eq!(p("!TURBO"), Some((Command::Turbo, Arg::None)));
        assert_eq!(p("!CRUZ gg"), Some((Command::Tails, Arg::Invalid)));
    }

    #[test]
    fn refuses_bad_alias_tables() {
        assert!(Aliases::new([(Command::Wallet, &["a b"][..])]).is_err());
        assert!(
            Aliases::new([(Command::Wallet, &["x"][..]), (Command::Redeem, &["X"][..])]).is_err()
        );
    }
}
