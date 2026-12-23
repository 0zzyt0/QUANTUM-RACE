//! Bot replies, Spanish by default (owner decision) with English available.
//! Mentions use the login only: display names are untrusted.

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum Lang {
    #[default]
    Es,
    En,
}

/// Formats like v1 `toLocaleString`: `es-ES` groups with `.` only from five
/// digits (minimum grouping digits = 2), `en` groups with `,` from four.
pub fn number(n: i64, lang: Lang) -> String {
    let digits = n.unsigned_abs().to_string();
    let (sep, min) = match lang {
        Lang::Es => ('.', 5),
        Lang::En => (',', 4),
    };
    let mut out = String::new();
    if digits.len() >= min {
        for (i, c) in digits.chars().enumerate() {
            if i > 0 && (digits.len() - i).is_multiple_of(3) {
                out.push(sep);
            }
            out.push(c);
        }
    } else {
        out = digits;
    }
    if n < 0 { format!("-{out}") } else { out }
}

/// One bot message. Amounts are exact integers.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Text {
    Wallet {
        qc: i64,
        tickets: i64,
        rate: i64,
        quarantined: bool,
    },
    NotFollower,
    Redeemed {
        count: i64,
        cost: i64,
        qc: i64,
        tickets: i64,
    },
    Insufficient {
        count: i64,
        cost: i64,
        qc: i64,
    },
    BadCount {
        max: i64,
        alias: String,
    },
    Paused,
    /// A redemption while the stream is offline.
    OfflineOnly,
    WalletOff,
    QuarantineNotice,
    Failed,
    QuizJoined,
    QuizInsufficient,
    /// `!unirse` accepted.
    RaceJoined {
        fee: i64,
    },
    /// `!unirse` without enough QC for the fee.
    RaceNoQc {
        fee: i64,
        qc: i64,
    },
    DataHackJoined {
        fee: i64,
    },
    DataHackNoQc {
        fee: i64,
    },
    /// `!unirse` accepted into Minería Loca (SQP-047b).
    MiningJoined {
        fee: i64,
    },
    /// `!unirse` without enough QC for the Mining fee.
    MiningNoQc {
        fee: i64,
        qc: i64,
    },
    /// `!registrar` accepted in a monthly giveaway (SQP-049).
    Registered {
        added: i64,
        total: i64,
    },
    /// `!registrar` accepted in a public giveaway.
    RegisteredPublic,
    /// A second `!registrar` in a public giveaway.
    AlreadyRegistered,
    /// `!registrar N` with fewer than N Tickets.
    RegisterNoTickets {
        count: i64,
        have: i64,
    },
    /// `!registrar` with a bad count (a public giveaway takes none).
    RegisterBadCount {
        max: i64,
        public: bool,
    },
    /// No giveaway takes entries now.
    NoGiveaway,
    /// `!registrar` while the stream is offline.
    RegisterOffline,
}

impl Text {
    pub fn render(&self, login: &str, lang: Lang) -> String {
        let who = format!("@{login}");
        let n = |v: i64| number(v, lang);
        match (self, lang) {
            (
                Text::Wallet {
                    qc,
                    tickets,
                    rate,
                    quarantined: false,
                },
                Lang::Es,
            ) => format!(
                "{who} tienes {} QC y {} Tickets. 1 Ticket = {} QC (!canjear N).",
                n(*qc),
                n(*tickets),
                n(*rate)
            ),
            (
                Text::Wallet {
                    qc,
                    tickets,
                    rate,
                    quarantined: false,
                },
                Lang::En,
            ) => format!(
                "{who} you have {} QC and {} Tickets. 1 Ticket = {} QC (!canjear N).",
                n(*qc),
                n(*tickets),
                n(*rate)
            ),
            (
                Text::Wallet {
                    qc,
                    tickets,
                    quarantined: true,
                    ..
                },
                Lang::Es,
            ) => format!(
                "{who} tienes {} QC y {} Tickets. Tu cuenta está en cuarentena: no puedes usarlos por ahora.",
                n(*qc),
                n(*tickets)
            ),
            (
                Text::Wallet {
                    qc,
                    tickets,
                    quarantined: true,
                    ..
                },
                Lang::En,
            ) => format!(
                "{who} you have {} QC and {} Tickets. Your account is in quarantine: you cannot use them for now.",
                n(*qc),
                n(*tickets)
            ),
            (Text::NotFollower, Lang::Es) => format!(
                "{who} no eres seguidor del canal: síguelo para tener tu cartera de QC y Tickets. Sin seguir solo puedes entrar en los sorteos públicos."
            ),
            (Text::NotFollower, Lang::En) => format!(
                "{who} you do not follow the channel: follow it to get your QC and Tickets wallet. Without following you can only join public giveaways."
            ),
            (
                Text::Redeemed {
                    count,
                    cost,
                    qc,
                    tickets,
                },
                Lang::Es,
            ) => format!(
                "{who} has canjeado {} Tickets por {} QC. Ahora tienes {} Tickets y {} QC.",
                n(*count),
                n(*cost),
                n(*tickets),
                n(*qc)
            ),
            (
                Text::Redeemed {
                    count,
                    cost,
                    qc,
                    tickets,
                },
                Lang::En,
            ) => format!(
                "{who} you redeemed {} Tickets for {} QC. You now have {} Tickets and {} QC.",
                n(*count),
                n(*cost),
                n(*tickets),
                n(*qc)
            ),
            (Text::Insufficient { count, cost, qc }, Lang::Es) => format!(
                "{who} no tienes QC suficientes: {} Tickets cuestan {} QC y tienes {} QC.",
                n(*count),
                n(*cost),
                n(*qc)
            ),
            (Text::Insufficient { count, cost, qc }, Lang::En) => format!(
                "{who} not enough QC: {} Tickets cost {} QC and you have {} QC.",
                n(*count),
                n(*cost),
                n(*qc)
            ),
            (Text::BadCount { max, alias }, Lang::Es) => format!(
                "{who} indica una cantidad del 1 al {}, por ejemplo !{alias} 5.",
                n(*max)
            ),
            (Text::BadCount { max, alias }, Lang::En) => format!(
                "{who} give an amount from 1 to {}, for example !{alias} 5.",
                n(*max)
            ),
            (Text::Paused, Lang::Es) => {
                format!("{who} los canjes de Tickets están pausados ahora mismo.")
            }
            (Text::Paused, Lang::En) => format!("{who} Ticket redemptions are paused right now."),
            (Text::OfflineOnly, Lang::Es) => {
                format!("{who} los canjes solo están disponibles durante el directo.")
            }
            (Text::OfflineOnly, Lang::En) => {
                format!("{who} redemptions are only available during the live stream.")
            }
            (Text::QuizJoined, Lang::Es) => format!("{who} ¡estás en el Quiz!"),
            (Text::QuizJoined, Lang::En) => format!("{who} you joined the Quiz!"),
            (Text::QuizInsufficient, Lang::Es) => {
                format!("{who} saldo insuficiente para entrar al Quiz.")
            }
            (Text::QuizInsufficient, Lang::En) => {
                format!("{who} insufficient balance to join the Quiz.")
            }
            (Text::RaceJoined { fee: 0 }, Lang::Es) => {
                format!("{who} ¡estás en la parrilla de Quantum Race!")
            }
            (Text::RaceJoined { fee: 0 }, Lang::En) => {
                format!("{who} you are on the Quantum Race grid!")
            }
            (Text::RaceJoined { fee }, Lang::Es) => format!(
                "{who} ¡estás en la parrilla de Quantum Race! Entrada: {} QC.",
                n(*fee)
            ),
            (Text::RaceJoined { fee }, Lang::En) => format!(
                "{who} you are on the Quantum Race grid! Entry: {} QC.",
                n(*fee)
            ),
            (Text::DataHackJoined { fee }, Lang::Es) => format!(
                "{who} ¡estás en DataHack! Entrada de {} QC. 2 vidas. !hack <palabra> · !letra X",
                n(*fee)
            ),
            (Text::DataHackJoined { fee }, Lang::En) => format!(
                "{who} you joined DataHack for {} QC. 2 lives. !hack <word> · !letra X",
                n(*fee)
            ),
            (Text::DataHackNoQc { fee }, Lang::Es) => format!(
                "{who} saldo insuficiente para DataHack. Necesitas {} QC.",
                n(*fee)
            ),
            (Text::DataHackNoQc { fee }, Lang::En) => format!(
                "{who} insufficient balance for DataHack. You need {} QC.",
                n(*fee)
            ),
            (Text::MiningJoined { fee: 0 }, Lang::Es) => {
                format!("{who} ¡estás en Minería Loca! Elige asteroide con !1 a !6.")
            }
            (Text::MiningJoined { fee: 0 }, Lang::En) => {
                format!("{who} you joined Minería Loca! Pick an asteroid with !1 to !6.")
            }
            (Text::MiningJoined { fee }, Lang::Es) => format!(
                "{who} ¡estás en Minería Loca! Entrada: {} QC. Elige asteroide con !1 a !6.",
                n(*fee)
            ),
            (Text::MiningJoined { fee }, Lang::En) => format!(
                "{who} you joined Minería Loca! Entry: {} QC. Pick an asteroid with !1 to !6.",
                n(*fee)
            ),
            (Text::Registered { added, total }, Lang::Es) => format!(
                "{who} has metido {} {} en el sorteo. Llevas {} en total.",
                n(*added),
                if *added == 1 { "Ticket" } else { "Tickets" },
                n(*total)
            ),
            (Text::Registered { added, total }, Lang::En) => format!(
                "{who} you entered {} {} into the giveaway. {} in total.",
                n(*added),
                if *added == 1 { "Ticket" } else { "Tickets" },
                n(*total)
            ),
            (Text::RegisteredPublic, Lang::Es) => format!("{who} ¡ya estás en el sorteo!"),
            (Text::RegisteredPublic, Lang::En) => format!("{who} you are in the giveaway!"),
            (Text::AlreadyRegistered, Lang::Es) => {
                format!("{who} ya estabas en el sorteo: en los sorteos públicos se entra una vez.")
            }
            (Text::AlreadyRegistered, Lang::En) => {
                format!("{who} you were already in: public giveaways take one entry each.")
            }
            (Text::RegisterNoTickets { count, have }, Lang::Es) => format!(
                "{who} no tienes Tickets suficientes: pides {} y tienes {}. Consigue más con !canjear.",
                n(*count),
                n(*have)
            ),
            (Text::RegisterNoTickets { count, have }, Lang::En) => format!(
                "{who} not enough Tickets: you asked for {} and have {}. Get more with !canjear.",
                n(*count),
                n(*have)
            ),
            (Text::RegisterBadCount { public: true, .. }, Lang::Es) => {
                format!("{who} en este sorteo basta con !registrar, sin número.")
            }
            (Text::RegisterBadCount { public: true, .. }, Lang::En) => {
                format!("{who} in this giveaway just type !registrar, with no number.")
            }
            (Text::RegisterBadCount { max, .. }, Lang::Es) => {
                format!("{who} usa !registrar N, con N entre 1 y {}.", n(*max))
            }
            (Text::RegisterBadCount { max, .. }, Lang::En) => {
                format!("{who} use !registrar N, with N from 1 to {}.", n(*max))
            }
            (Text::NoGiveaway, Lang::Es) => {
                format!("{who} ahora mismo no hay ningún sorteo abierto.")
            }
            (Text::NoGiveaway, Lang::En) => format!("{who} there is no open giveaway right now."),
            (Text::RegisterOffline, Lang::Es) => {
                format!("{who} !registrar solo funciona durante el directo.")
            }
            (Text::RegisterOffline, Lang::En) => {
                format!("{who} !registrar only works during the live stream.")
            }
            (Text::MiningNoQc { fee, qc }, Lang::Es) => format!(
                "{who} no tienes QC suficientes para Minería Loca: la entrada cuesta {} QC y tienes {} QC.",
                n(*fee),
                n(*qc)
            ),
            (Text::MiningNoQc { fee, qc }, Lang::En) => format!(
                "{who} not enough QC for Minería Loca: the entry costs {} QC and you have {} QC.",
                n(*fee),
                n(*qc)
            ),
            (Text::RaceNoQc { fee, qc }, Lang::Es) => format!(
                "{who} no tienes QC suficientes para la carrera: la entrada cuesta {} QC y tienes {} QC.",
                n(*fee),
                n(*qc)
            ),
            (Text::RaceNoQc { fee, qc }, Lang::En) => format!(
                "{who} not enough QC for the race: the entry costs {} QC and you have {} QC.",
                n(*fee),
                n(*qc)
            ),
            (Text::WalletOff, Lang::Es) => {
                format!("{who} la cartera de Tickets todavía no está activada.")
            }
            (Text::WalletOff, Lang::En) => format!("{who} the Ticket wallet is not active yet."),
            (Text::QuarantineNotice, Lang::Es) => format!(
                "{who} tu cuenta está en cuarentena: no puedes usar QC ni Tickets ni apuntarte a sorteos. Si crees que es un error, habla con el streamer."
            ),
            (Text::QuarantineNotice, Lang::En) => format!(
                "{who} your account is in quarantine: you cannot use QC or Tickets or join giveaways. If you think this is a mistake, talk to the streamer."
            ),
            (Text::Failed, Lang::Es) => {
                format!("{who} no se ha podido hacer el canje. Inténtalo más tarde.")
            }
            (Text::Failed, Lang::En) => {
                format!("{who} the redemption could not be done. Try again later.")
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn numbers_match_javascript_locales() {
        // new Intl.NumberFormat('es-ES').format(n) / ('en').format(n)
        let es = [
            (0, "0"),
            (999, "999"),
            (1000, "1000"),
            (5000, "5000"),
            (10000, "10.000"),
            (1234567, "1.234.567"),
            (-12345, "-12.345"),
        ];
        for (v, s) in es {
            assert_eq!(number(v, Lang::Es), s);
        }
        let en = [(999, "999"), (1000, "1,000"), (1234567, "1,234,567")];
        for (v, s) in en {
            assert_eq!(number(v, Lang::En), s);
        }
        assert_eq!(number(i64::MIN, Lang::En), "-9,223,372,036,854,775,808");
    }

    #[test]
    fn canjear_5_reply() {
        let t = Text::Redeemed {
            count: 5,
            cost: 5000,
            qc: 12_500,
            tickets: 5,
        };
        assert_eq!(
            t.render("pilot", Lang::Es),
            "@pilot has canjeado 5 Tickets por 5000 QC. Ahora tienes 5 Tickets y 12.500 QC."
        );
    }
}
