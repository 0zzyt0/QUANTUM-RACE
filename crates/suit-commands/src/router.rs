//! Routes chat commands to the economy and decides the bot's answer
//! (port of the wallet part of v1 `apps/desktop/src/main/chat.ts`).
//!
//! * Every economic command runs at most once per chat message: a receipt
//!   (`twitch_event_receipts`, key `chat:<message id>`) is written in the same
//!   transaction as its effect, with the outcome `applied`, `paused` or `ignored`.
//! * Blacklisted viewers get no answer at all.
//! * Quarantined viewers get one notice per 10 minutes, as a whisper that falls
//!   back to a chat reply. `!cartera` still answers them.

use std::collections::HashMap;

use sqlx::{Acquire, SqliteConnection, SqlitePool};
use suit_core::{Error, ErrorCode, MAX_EXACT, Millis, Result};
use suit_economy::{
    EarningKind, Purpose, UserId, Verdict, ViewerInput, active_rules, balances,
    convert_qc_to_tickets, eligibility, is_quarantined, settings::earning_enabled_throughout,
    upsert_viewer,
};

use crate::limits::{Cooldowns, Delivery, QUARANTINE_NOTICE_EVERY};
use crate::live::LiveWindow;
use crate::parse::{Aliases, Arg, Command, Parsed};
use crate::text::{Lang, Text};

/// Largest believable delay between sending and receiving a chat message.
pub const MAX_CHAT_DELAY: Millis = 30_000;
/// Largest tolerated local PC clock lag behind Twitch's IRC `tmi-sent-ts`
/// (`SQP-077`: prevents small NTP skew from silently dropping `!unirse`/`!cara`).
pub const MAX_CLOCK_SKEW: Millis = 10_000;
/// Most Tickets one `!canjear` may ask for (v1 `MAX_REDEEM`).
pub const MAX_REDEEM: i64 = 100;
/// One `!cartera` answer per viewer every 10 s.
pub const WALLET_COOLDOWN: Millis = 10_000;

/// One chat message as received from Twitch. Every field is untrusted.
#[derive(Debug, Clone)]
pub struct ChatMessage {
    /// Twitch message id (IRC `id` tag): the idempotency key.
    pub message_id: String,
    pub twitch_user_id: String,
    pub login: String,
    pub display_name: String,
    pub text: String,
    /// When Twitch says it was sent (IRC `tmi-sent-ts`).
    pub sent_at: Millis,
    /// When it reached this PC.
    pub received_at: Millis,
}

/// What the bot should send.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Response {
    pub text: String,
    pub delivery: Delivery,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Outcome {
    Applied,
    Paused,
    Ignored,
}

impl Outcome {
    fn as_str(self) -> &'static str {
        match self {
            Outcome::Applied => "applied",
            Outcome::Paused => "paused",
            Outcome::Ignored => "ignored",
        }
    }
}

/// A `!turbo` the router accepted: the sender is an eligible pilot of the
/// running race, inside the live observation. The race host applies it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TurboRequest {
    pub race_id: String,
    pub pilot_id: String,
}

enum Answer {
    None,
    Chat(Text),
    QuarantineNotice,
}

pub struct Router {
    aliases: Aliases,
    cooldowns: Cooldowns,
    notices: HashMap<String, Millis>,
    pub lang: Lang,
    /// The live gate for redemptions (see [`crate::live`]). Closed by default.
    live: tokio::sync::watch::Receiver<LiveWindow>,
    /// Where accepted `!turbo` go; none without a race host.
    turbo: Option<tokio::sync::mpsc::UnboundedSender<TurboRequest>>,
}

impl Default for Router {
    fn default() -> Self {
        Self::new(Aliases::default(), Lang::Es)
    }
}

fn db_err(e: sqlx::Error) -> Error {
    Error::internal(format!("database error: {e}"))
}

fn receipt_key(message_id: &str) -> String {
    format!("chat:{message_id}")
}

impl Router {
    pub fn new(aliases: Aliases, lang: Lang) -> Self {
        Self {
            aliases,
            cooldowns: Cooldowns::new(WALLET_COOLDOWN),
            notices: HashMap::new(),
            lang,
            // No host: closed for good, the safe default.
            live: tokio::sync::watch::channel(LiveWindow::Closed).1,
            turbo: None,
        }
    }

    /// Sends accepted `!turbo` to the race host.
    pub fn with_turbo(mut self, tx: tokio::sync::mpsc::UnboundedSender<TurboRequest>) -> Self {
        self.turbo = Some(tx);
        self
    }

    pub(crate) fn set_turbo(&mut self, tx: tokio::sync::mpsc::UnboundedSender<TurboRequest>) {
        self.turbo = Some(tx);
    }

    /// Follows the host's live observations (from EventSub / Helix).
    pub fn with_live(mut self, live: tokio::sync::watch::Receiver<LiveWindow>) -> Self {
        self.live = live;
        self
    }

    pub(crate) fn set_live(&mut self, live: tokio::sync::watch::Receiver<LiveWindow>) {
        self.live = live;
    }

    /// The live window now. A receiver keeps the last value after every
    /// sender is gone, so a lost source reads as closed.
    pub(crate) fn live_now(&self) -> LiveWindow {
        if self.live.has_changed().is_err() {
            LiveWindow::Closed
        } else {
            *self.live.borrow()
        }
    }

    fn live_generation(&self) -> Option<u64> {
        self.live_now().generation()
    }

    /// Handles one chat message. `Ok(None)`: not a command, a duplicate, or
    /// nothing to say. Storage failures roll everything back and are returned.
    pub async fn handle(
        &mut self,
        pool: &SqlitePool,
        msg: &ChatMessage,
    ) -> Result<Option<Response>> {
        let text = msg.text.trim();
        // A Quiz answer is `!A`…`!D` (any case). Without `!` it is plain
        // chat and is ignored (owner decision, 2026-12-22).
        let letter = match text.strip_prefix('!').map(str::as_bytes) {
            Some([k @ (b'A'..=b'D' | b'a'..=b'd')]) => Some(char::from(k.to_ascii_uppercase())),
            _ => None,
        };
        // A Mining pick is `!1`…`!6`; a bare digit is plain chat (same rule).
        let slot = match text.strip_prefix('!').map(str::as_bytes) {
            Some([d @ b'1'..=b'6']) => Some(d - b'0'),
            _ => None,
        };
        use suit_games::datahack::{Command as Hack, Play};
        let hack = Hack::parse(text);
        let parsed = self.aliases.parse(&msg.text);
        if parsed.is_none() && letter.is_none() && slot.is_none() && hack.is_none() {
            return Ok(None);
        }
        let times_ok = [msg.sent_at, msg.received_at]
            .iter()
            .all(|t| (0..=MAX_EXACT).contains(t));
        if msg.message_id.trim().is_empty() || msg.message_id.len() > 128 || !times_ok {
            return Ok(None);
        }
        let clock_skew = msg.sent_at.saturating_sub(msg.received_at) > MAX_CLOCK_SKEW;
        let too_old = msg.received_at.saturating_sub(msg.sent_at) > MAX_CHAT_DELAY;
        let delayed = clock_skew || too_old;
        // Event time, clamped to local arrival so small PC clock lag behind
        // Twitch stays monotonic with local lobby/live timestamps (`SQP-077`).
        let at = msg.sent_at.min(msg.received_at);

        // The observation that covers the effective send time; re-checked under
        // the write lock right before commit.
        let live = self.live_now();
        let window = live.covering(at);
        // Set when QC may have been spent inside `window` (a redemption or a
        // race entry fee), with the receipt type and the offline answer.
        let mut spent_in: Option<(u64, &'static str, Option<Text>)> = None;
        // Set when a Cara o Cruz vote was attempted inside `window` (stored
        // or not): such a vote is re-checked against the live generation.
        let mut voted_in: Option<u64> = None;
        // An accepted `!turbo`, handed to the host once the receipt commits.
        let mut turbo: Option<TurboRequest> = None;

        // Reserve the write lock before the first read: a deferred
        // transaction cannot upgrade while another writer holds the lock
        // and would fail with BUSY instead of waiting (SQP-008b).
        let mut tx = pool.begin_with("BEGIN IMMEDIATE").await.map_err(db_err)?;
        if suit_twitch::eventsub::predates_profile(&mut tx, msg.sent_at).await? {
            return Ok(None);
        }
        // A single letter is also ordinary conversation. Never create a
        // viewer from it, or store chat outside a live Quiz question.
        if let Some(key) = letter {
            use suit_games::quiz::AnswerOutcome;
            if receipt_exists(&mut tx, &msg.message_id).await? {
                return Ok(None);
            }
            let user: Option<i64> =
                sqlx::query_scalar("SELECT id FROM users WHERE twitch_user_id=?")
                    .bind(&msg.twitch_user_id)
                    .fetch_optional(&mut *tx)
                    .await
                    .map_err(db_err)?;
            let Some(user) = user else { return Ok(None) };
            let observation = live.quiz_observation().filter(|_| !delayed);
            let result = suit_games::quiz::answer(
                &mut tx,
                user,
                key,
                at,
                msg.received_at,
                observation,
            )
            .await?;
            let (outcome, reason) = match result {
                AnswerOutcome::NotPlaying => return Ok(None),
                AnswerOutcome::Applied => (Outcome::Applied, "applied"),
                AnswerOutcome::Ignored => (Outcome::Ignored, "quiz_answer_ignored"),
                AnswerOutcome::Quarantined => (Outcome::Ignored, "quarantined"),
            };
            write_receipt(&mut tx, msg, "chat.quiz.answer", outcome, reason).await?;
            if self.live_now() != live {
                tx.rollback().await.map_err(db_err)?;
                let mut retry = pool.begin_with("BEGIN IMMEDIATE").await.map_err(db_err)?;
                if !receipt_exists(&mut retry, &msg.message_id).await? {
                    write_receipt(
                        &mut retry,
                        msg,
                        "chat.quiz.answer",
                        Outcome::Ignored,
                        "live_window_changed",
                    )
                    .await?;
                }
                retry.commit().await.map_err(db_err)?;
                return Ok(None);
            }
            tx.commit().await.map_err(db_err)?;
            return Ok(if result == AnswerOutcome::Quarantined {
                self.quarantine_notice(msg)
            } else {
                None
            });
        }
        // Like a Quiz answer: never create a viewer from it, and store a
        // receipt only for a player of the current Mining or DataHack round.
        if slot.is_some() || hack.is_some() {
            use suit_games::mining::Pick;
            if receipt_exists(&mut tx, &msg.message_id).await? {
                return Ok(None);
            }
            let user: Option<i64> =
                sqlx::query_scalar("SELECT id FROM users WHERE twitch_user_id=?")
                    .bind(&msg.twitch_user_id)
                    .fetch_optional(&mut *tx)
                    .await
                    .map_err(db_err)?;
            let Some(user) = user else { return Ok(None) };
            let observation = live.quiz_observation().filter(|_| !delayed);
            let (event, outcome, reason, quarantine) = if let Some(slot) = slot {
                let result = suit_games::mining::pick(
                    &mut tx,
                    user,
                    slot,
                    at,
                    msg.received_at,
                    observation,
                )
                .await?;
                let (outcome, reason) = match result {
                    Pick::NotPlaying => return Ok(None),
                    Pick::Applied => (Outcome::Applied, "applied"),
                    Pick::Ignored => (Outcome::Ignored, "mining_pick_ignored"),
                    Pick::Quarantined => (Outcome::Ignored, "quarantined"),
                };
                (
                    "chat.mining.pick",
                    outcome,
                    reason,
                    result == Pick::Quarantined,
                )
            } else {
                let event = if matches!(hack, Some(Hack::Guess(_))) {
                    "chat.datahack.guess"
                } else {
                    "chat.datahack.letter"
                };
                let result = suit_games::datahack::play(
                    &mut tx,
                    user,
                    text,
                    at,
                    msg.received_at,
                    observation,
                )
                .await?;
                let (outcome, reason) = match result {
                    Play::NotPlaying => return Ok(None),
                    Play::Applied => (Outcome::Applied, "applied"),
                    Play::Ignored => (Outcome::Ignored, "datahack_play_ignored"),
                    Play::Quarantined => (Outcome::Ignored, "quarantined"),
                };
                (event, outcome, reason, result == Play::Quarantined)
            };
            write_receipt(&mut tx, msg, event, outcome, reason).await?;
            if self.live_now() != live {
                tx.rollback().await.map_err(db_err)?;
                let mut retry = pool.begin_with("BEGIN IMMEDIATE").await.map_err(db_err)?;
                if !receipt_exists(&mut retry, &msg.message_id).await? {
                    write_receipt(
                        &mut retry,
                        msg,
                        event,
                        Outcome::Ignored,
                        "live_window_changed",
                    )
                    .await?;
                }
                retry.commit().await.map_err(db_err)?;
                return Ok(None);
            }
            tx.commit().await.map_err(db_err)?;
            return Ok(if quarantine {
                self.quarantine_notice(msg)
            } else {
                None
            });
        }
        let Some(parsed) = parsed else {
            return Ok(None);
        };
        let viewer = ViewerInput {
            twitch_user_id: &msg.twitch_user_id,
            login: &msg.login,
            display_name: &msg.display_name,
            is_follower: None,
        };
        let user = match upsert_viewer(&mut tx, &viewer, at).await {
            Ok(id) => id,
            Err(e) if e.code == ErrorCode::InvalidArgument => return Ok(None),
            Err(e) => return Err(e),
        };
        let login = msg.login.to_ascii_lowercase();
        let answer = match parsed.command {
            Command::Wallet => {
                if delayed
                    || !self
                        .cooldowns
                        .allow(&msg.twitch_user_id, Command::Wallet, msg.received_at)
                {
                    Answer::None
                } else {
                    wallet(&mut tx, user, at).await?
                }
            }
            Command::Redeem => {
                if receipt_exists(&mut tx, &msg.message_id).await? {
                    Answer::None
                } else {
                    let (outcome, reason, answer) = if delayed {
                        let why = if clock_skew { "clock_skew" } else { "delayed" };
                        (Outcome::Ignored, why, Answer::None)
                    } else if let Some(generation) = window {
                        let (o, a) = redeem(&mut tx, user, &parsed, msg, at).await?;
                        spent_in =
                            Some((generation, "chat.wallet.redeem", Some(Text::OfflineOnly)));
                        let why = match o {
                            Outcome::Applied => "applied",
                            Outcome::Paused => "earning_paused",
                            Outcome::Ignored => "redeem_rejected",
                        };
                        (o, why, a)
                    } else {
                        // The v1 receipt schema (frozen) allows applied, paused,
                        // ignored and demo: an offline refusal is `ignored`.
                        (
                            Outcome::Ignored,
                            "stream_offline",
                            Answer::Chat(Text::OfflineOnly),
                        )
                    };
                    write_receipt(&mut tx, msg, "chat.wallet.redeem", outcome, reason).await?;
                    answer
                }
            }
            // Votes are silent (one per viewer, the first counts) and only
            // count inside the live observation that covers the send time.
            // Ineligible voters and closed rounds change nothing.
            Command::Heads | Command::Tails => {
                if let (false, Some(generation)) = (delayed, window) {
                    let side = if parsed.command == Command::Heads {
                        suit_games::CoinSide::Heads
                    } else {
                        suit_games::CoinSide::Tails
                    };
                    suit_games::vote_coin(&mut tx, user, side, at).await?;
                    voted_in = Some(generation);
                } else {
                    let reason = if clock_skew {
                        "clock_skew"
                    } else if too_old {
                        "delayed"
                    } else {
                        "stream_offline"
                    };
                    tracing::info!(
                        target: "suit::chat",
                        event_type = "chat.coin.vote",
                        outcome = "ignored",
                        reason,
                        twitch_id = %msg.twitch_user_id,
                        "coin vote ignored"
                    );
                }
                Answer::None
            }
            // `!unirse` pays the entry fee: a receipt makes it once per
            // message, and like a redemption it needs the live observation.
            Command::Join => {
                if receipt_exists(&mut tx, &msg.message_id).await? {
                    Answer::None
                } else {
                    let mut event_type = "chat.race.join";
                    let (outcome, reason, answer) = match (delayed, window) {
                        (false, Some(generation)) => {
                            use suit_games::quiz::{self, Join};
                            let entry = if parsed.arg == Arg::None {
                                quiz::join(
                                    &mut tx,
                                    user,
                                    &msg.display_name,
                                    live.quiz_observation().expect("covered live window"),
                                    at,
                                )
                                .await?
                            } else if quiz::info(&mut tx, at)
                                .await?
                                .is_some_and(|v| v.phase.active())
                            {
                                Join::Ignored
                            } else {
                                Join::NoQuiz
                            };
                            if entry != Join::NoQuiz || parsed.alias == "join" {
                                event_type = "chat.quiz.join";
                            }
                            let result = match entry {
                                // Never charge a Race fee for the Quiz-only English alias.
                                Join::NoQuiz if parsed.alias != "join" => {
                                    let lobby =
                                        join_open_lobby(&mut tx, user, msg, at, live).await?;
                                    if let Some(kind) = lobby.0 {
                                        event_type = kind;
                                    }
                                    (lobby.1, lobby.2, lobby.3)
                                }
                                Join::NoQuiz => {
                                    (Outcome::Ignored, "quiz_only_alias", Answer::None)
                                }
                                Join::Quarantined => {
                                    (Outcome::Ignored, "quarantined", Answer::QuarantineNotice)
                                }
                                Join::Joined => (
                                    Outcome::Applied,
                                    "quiz_joined",
                                    Answer::Chat(Text::QuizJoined),
                                ),
                                Join::Insufficient => (
                                    Outcome::Ignored,
                                    "not_enough_qc",
                                    Answer::Chat(Text::QuizInsufficient),
                                ),
                                Join::Ignored => {
                                    (Outcome::Ignored, "quiz_join_ignored", Answer::None)
                                }
                            };
                            spent_in = Some((generation, event_type, None));
                            result
                        }
                        (true, _) => {
                            let why = if clock_skew { "clock_skew" } else { "delayed" };
                            (Outcome::Ignored, why, Answer::None)
                        }
                        (false, None) => (Outcome::Ignored, "stream_offline", Answer::None),
                    };
                    write_receipt(&mut tx, msg, event_type, outcome, reason).await?;
                    answer
                }
            }
            // `!registrar` spends Tickets in a monthly giveaway, so like a
            // redemption it needs the live observation (owner decision,
            // 2026-12-22). A stream drop does not touch the giveaway itself.
            Command::Register => {
                if receipt_exists(&mut tx, &msg.message_id).await? {
                    Answer::None
                } else {
                    let (outcome, reason, answer) = if delayed {
                        let why = if clock_skew { "clock_skew" } else { "delayed" };
                        (Outcome::Ignored, why, Answer::None)
                    } else if let Some(generation) = window {
                        let (o, a) = register(&mut tx, user, &parsed, msg, at).await?;
                        spent_in = Some((
                            generation,
                            "chat.giveaway.register",
                            Some(Text::RegisterOffline),
                        ));
                        let why = match o {
                            Outcome::Applied => "applied",
                            Outcome::Paused => "earning_paused",
                            Outcome::Ignored => "register_rejected",
                        };
                        (o, why, a)
                    } else {
                        (
                            Outcome::Ignored,
                            "stream_offline",
                            Answer::Chat(Text::RegisterOffline),
                        )
                    };
                    write_receipt(&mut tx, msg, "chat.giveaway.register", outcome, reason).await?;
                    answer
                }
            }
            // Silent: the host applies it to the running simulation. A
            // receipt makes it once per message (a replayed message must
            // not spend another of the three uses); it is sent after commit.
            Command::Turbo => {
                if !receipt_exists(&mut tx, &msg.message_id).await? {
                    if let (false, Some(_), Some(_)) = (delayed, window, &self.turbo)
                        && eligibility(&mut tx, user, Purpose::Minigame).await? == Verdict::Allowed
                        && let Some((race_id, pilot_id)) =
                            suit_games::race::round::pilot_of(&mut tx, user).await?
                    {
                        turbo = Some(TurboRequest { race_id, pilot_id });
                    }
                    let (outcome, reason) = if turbo.is_some() {
                        (Outcome::Applied, "applied")
                    } else if clock_skew {
                        (Outcome::Ignored, "clock_skew")
                    } else if too_old {
                        (Outcome::Ignored, "delayed")
                    } else if window.is_none() {
                        (Outcome::Ignored, "stream_offline")
                    } else {
                        (Outcome::Ignored, "not_racing_or_ineligible")
                    };
                    write_receipt(&mut tx, msg, "chat.race.turbo", outcome, reason).await?;
                }
                Answer::None
            }
        };
        // A vote whose observation ended or changed before commit does not count.
        if voted_in.is_some_and(|g| self.live_generation() != Some(g)) {
            tx.rollback().await.map_err(db_err)?;
            return Ok(None);
        }
        // The writes above hold SQLite's write lock: the decision is taken
        // now. If the observation ended or changed meanwhile, nothing is
        // spent and the message is recorded as an offline refusal.
        let answer = match spent_in {
            Some((generation, event_type, offline))
                if self.live_generation() != Some(generation) =>
            {
                tx.rollback().await.map_err(db_err)?;
                let mut tx = pool.begin_with("BEGIN IMMEDIATE").await.map_err(db_err)?;
                if receipt_exists(&mut tx, &msg.message_id).await? {
                    Answer::None
                } else {
                    write_receipt(
                        &mut tx,
                        msg,
                        event_type,
                        Outcome::Ignored,
                        "live_window_changed",
                    )
                    .await?;
                    tx.commit().await.map_err(db_err)?;
                    offline.map_or(Answer::None, Answer::Chat)
                }
            }
            _ => {
                tx.commit().await.map_err(db_err)?;
                if let (Some(request), Some(sink)) = (turbo, &self.turbo) {
                    let _ = sink.send(request);
                }
                answer
            }
        };

        Ok(match answer {
            Answer::None => None,
            Answer::Chat(text) => Some(Response {
                text: text.render(&login, self.lang),
                delivery: Delivery::Chat {
                    reply_to: Some(msg.message_id.clone()),
                },
            }),
            Answer::QuarantineNotice => self.quarantine_notice(msg),
        })
    }

    fn quarantine_notice(&mut self, msg: &ChatMessage) -> Option<Response> {
        let last = self.notices.get(&msg.twitch_user_id);
        if last.is_some_and(|t| msg.received_at - t < QUARANTINE_NOTICE_EVERY) {
            return None;
        }
        self.notices
            .insert(msg.twitch_user_id.clone(), msg.received_at);
        Some(Response {
            text: Text::QuarantineNotice.render(&msg.login.to_ascii_lowercase(), self.lang),
            delivery: Delivery::Whisper {
                to_user_id: msg.twitch_user_id.clone(),
                fallback_reply_to: Some(msg.message_id.clone()),
            },
        })
    }
}

async fn receipt_exists(conn: &mut SqliteConnection, message_id: &str) -> Result<bool> {
    let row: Option<i64> =
        sqlx::query_scalar("SELECT 1 FROM twitch_event_receipts WHERE message_id = ?")
            .bind(receipt_key(message_id))
            .fetch_optional(&mut *conn)
            .await
            .map_err(db_err)?;
    Ok(row.is_some())
}

async fn write_receipt(
    conn: &mut SqliteConnection,
    msg: &ChatMessage,
    event_type: &str,
    outcome: Outcome,
    reason: &'static str,
) -> Result<()> {
    sqlx::query(
        "INSERT INTO twitch_event_receipts (message_id, event_type, twitch_user_id, outcome, sent_at, received_at) \
         VALUES (?, ?, ?, ?, ?, ?)",
    )
    .bind(receipt_key(&msg.message_id))
    .bind(event_type)
    .bind(&msg.twitch_user_id)
    .bind(outcome.as_str())
    .bind(msg.sent_at)
    .bind(msg.received_at)
    .execute(&mut *conn)
    .await
    .map_err(db_err)?;
    // SQP-072 / SQP-077: what the command did and the concrete static reason
    // (applied / paused / ignored + why, e.g. clock_skew, not_follower, lobby_closed).
    let skew_ms = msg.sent_at.saturating_sub(msg.received_at);
    tracing::info!(
        target: "suit::chat",
        event_type,
        outcome = outcome.as_str(),
        reason,
        skew_ms,
        twitch_id = %msg.twitch_user_id,
        "chat command receipt"
    );
    Ok(())
}

async fn wallet(conn: &mut SqliteConnection, user: UserId, at: Millis) -> Result<Answer> {
    Ok(match eligibility(conn, user, Purpose::WalletQuery).await? {
        Verdict::Blacklisted => Answer::None,
        Verdict::NotFollower => Answer::Chat(Text::NotFollower),
        _ => {
            let w = balances(conn, user).await?;
            let rules = active_rules(conn, at).await?;
            Answer::Chat(Text::Wallet {
                qc: w.qc,
                tickets: w.tickets,
                rate: rules.qc_per_ticket,
                quarantined: is_quarantined(conn, user).await?,
            })
        }
    })
}

/// `!unirse` outside a Quiz: joins the game whose lobby is open (SQP-047a).
/// A new game with a lobby adds its arm here and in `suit_games::lobby`.
/// Returns the receipt type when it is not the Race's.
async fn join_open_lobby(
    conn: &mut SqliteConnection,
    user: UserId,
    msg: &ChatMessage,
    at: Millis,
    live: LiveWindow,
) -> Result<(Option<&'static str>, Outcome, &'static str, Answer)> {
    use suit_games::lobby::{Game, open_lobby};
    Ok(match open_lobby(conn).await? {
        Some(Game::Race) => {
            let (o, why, a) = join_race(conn, user, msg, at).await?;
            (None, o, why, a)
        }
        Some(Game::Mining) => {
            let (o, why, a) = join_mining(conn, user, msg, at, live).await?;
            (Some("chat.mining.join"), o, why, a)
        }
        Some(Game::DataHack) => {
            use suit_games::datahack::{self, Join};
            let Some(obs) = live
                .quiz_observation()
                .filter(|_| msg.text.trim().eq_ignore_ascii_case("!unirse"))
            else {
                return Ok((
                    Some("chat.datahack.join"),
                    Outcome::Ignored,
                    "datahack_join_rejected",
                    Answer::None,
                ));
            };
            let (outcome, why, answer) =
                match datahack::join(conn, user, &msg.display_name, obs, at).await? {
                    Join::Joined(fee) => (
                        Outcome::Applied,
                        "datahack_joined",
                        Answer::Chat(Text::DataHackJoined { fee }),
                    ),
                    Join::NotEnoughQc(fee) => (
                        Outcome::Ignored,
                        "not_enough_qc",
                        Answer::Chat(Text::DataHackNoQc { fee }),
                    ),
                    Join::NotEligible(Verdict::Quarantined) => {
                        (Outcome::Ignored, "quarantined", Answer::QuarantineNotice)
                    }
                    Join::NotEligible(Verdict::NotFollower) => (
                        Outcome::Ignored,
                        "not_follower",
                        Answer::Chat(Text::NotFollower),
                    ),
                    Join::NotEligible(Verdict::Blacklisted) => {
                        (Outcome::Ignored, "blacklisted", Answer::None)
                    }
                    Join::NotEligible(_) => (Outcome::Ignored, "not_eligible", Answer::None),
                    Join::Ignored => (Outcome::Ignored, "datahack_join_ignored", Answer::None),
                };
            (Some("chat.datahack.join"), outcome, why, answer)
        }
        // The Quiz is joined above; Coin has no lobby.
        Some(Game::Quiz | Game::Coin) | None => {
            (None, Outcome::Ignored, "no_open_lobby", Answer::None)
        }
    })
}

async fn join_mining(
    conn: &mut SqliteConnection,
    user: UserId,
    msg: &ChatMessage,
    at: Millis,
    live: LiveWindow,
) -> Result<(Outcome, &'static str, Answer)> {
    use suit_games::mining::{self, Join};
    let Some(observation) = live.quiz_observation() else {
        return Ok((Outcome::Ignored, "stream_offline", Answer::None));
    };
    let out = mining::join(conn, user, &msg.display_name, observation, at).await?;
    let fee = mining::info(conn, at)
        .await?
        .map_or(0, |v| v.config.entry_fee_qc);
    Ok(match out {
        Join::Joined => (
            Outcome::Applied,
            "mining_joined",
            Answer::Chat(Text::MiningJoined { fee }),
        ),
        Join::NotEnoughQc => {
            let qc = balances(conn, user).await?.qc;
            (
                Outcome::Ignored,
                "not_enough_qc",
                Answer::Chat(Text::MiningNoQc { fee, qc }),
            )
        }
        Join::NotEligible(Verdict::Quarantined) => {
            (Outcome::Ignored, "quarantined", Answer::QuarantineNotice)
        }
        Join::NotEligible(Verdict::NotFollower) => (
            Outcome::Ignored,
            "not_follower",
            Answer::Chat(Text::NotFollower),
        ),
        Join::NotEligible(Verdict::Blacklisted) => (Outcome::Ignored, "blacklisted", Answer::None),
        Join::NotEligible(_) => (Outcome::Ignored, "not_eligible", Answer::None),
        Join::NoGame => (Outcome::Ignored, "no_open_lobby", Answer::None),
        Join::Closed => (Outcome::Ignored, "lobby_closed", Answer::None),
        Join::AlreadyJoined => (Outcome::Ignored, "already_joined", Answer::None),
    })
}

async fn join_race(
    conn: &mut SqliteConnection,
    user: UserId,
    msg: &ChatMessage,
    at: Millis,
) -> Result<(Outcome, &'static str, Answer)> {
    use suit_games::race::round::{JoinOutcome, join_race, race_info};
    let out = join_race(conn, user, &msg.display_name, None, at).await?;
    let fee = race_info(conn).await?.map_or(0, |r| r.config.entry_fee_qc);
    Ok(match out {
        JoinOutcome::Joined => (
            Outcome::Applied,
            "race_joined",
            Answer::Chat(Text::RaceJoined { fee }),
        ),
        JoinOutcome::NotEnoughQc => {
            let qc = balances(conn, user).await?.qc;
            (
                Outcome::Ignored,
                "not_enough_qc",
                Answer::Chat(Text::RaceNoQc { fee, qc }),
            )
        }
        JoinOutcome::NotEligible(Verdict::Quarantined) => {
            (Outcome::Ignored, "quarantined", Answer::QuarantineNotice)
        }
        JoinOutcome::NotEligible(Verdict::NotFollower) => (
            Outcome::Ignored,
            "not_follower",
            Answer::Chat(Text::NotFollower),
        ),
        JoinOutcome::NotEligible(Verdict::Blacklisted) => {
            (Outcome::Ignored, "blacklisted", Answer::None)
        }
        JoinOutcome::NotEligible(_) => (Outcome::Ignored, "not_eligible", Answer::None),
        JoinOutcome::NoLobby => (Outcome::Ignored, "no_open_lobby", Answer::None),
        JoinOutcome::Closed => (Outcome::Ignored, "lobby_closed", Answer::None),
        JoinOutcome::AlreadyJoined => (Outcome::Ignored, "already_joined", Answer::None),
    })
}

async fn register(
    conn: &mut SqliteConnection,
    user: UserId,
    parsed: &Parsed,
    msg: &ChatMessage,
    at: Millis,
) -> Result<(Outcome, Answer)> {
    use suit_economy::MAX_TICKETS_PER_REQUEST;
    use suit_giveaway::store::{self, Register};
    let public = store::active(conn).await?.is_some_and(|g| g.is_public);
    let count = match parsed.arg {
        Arg::None => None,
        Arg::Count(n) => Some(i64::from(n)),
        Arg::Invalid => {
            return Ok((
                Outcome::Ignored,
                Answer::Chat(Text::RegisterBadCount {
                    max: MAX_TICKETS_PER_REQUEST,
                    public,
                }),
            ));
        }
    };
    let event_id = format!("giveaway:{}", receipt_key(&msg.message_id));
    let result = match store::register(conn, user, count, &event_id, at).await {
        Ok(r) => r,
        // The wallet is not active yet (production before activation).
        Err(e) if e.code == ErrorCode::InvalidStateTransition => {
            return Ok((Outcome::Ignored, Answer::Chat(Text::WalletOff)));
        }
        Err(e) => return Err(e),
    };
    Ok(match result {
        Register::Entered { added, total } if !public => (
            Outcome::Applied,
            Answer::Chat(Text::Registered { added, total }),
        ),
        Register::Entered { .. } => (Outcome::Applied, Answer::Chat(Text::RegisteredPublic)),
        Register::Duplicate => (Outcome::Applied, Answer::None),
        Register::AlreadyIn => (Outcome::Ignored, Answer::Chat(Text::AlreadyRegistered)),
        Register::BadCount => (
            Outcome::Ignored,
            Answer::Chat(Text::RegisterBadCount {
                max: MAX_TICKETS_PER_REQUEST,
                public,
            }),
        ),
        Register::NotEnoughTickets { have } => (
            Outcome::Ignored,
            Answer::Chat(Text::RegisterNoTickets {
                count: count.unwrap_or(1),
                have,
            }),
        ),
        Register::NoGiveaway => (Outcome::Ignored, Answer::Chat(Text::NoGiveaway)),
        Register::NotEligible(Verdict::Quarantined) => (Outcome::Ignored, Answer::QuarantineNotice),
        Register::NotEligible(Verdict::NotFollower) => {
            (Outcome::Ignored, Answer::Chat(Text::NotFollower))
        }
        Register::NotEligible(_) => (Outcome::Ignored, Answer::None),
    })
}

async fn redeem(
    conn: &mut SqliteConnection,
    user: UserId,
    parsed: &Parsed,
    msg: &ChatMessage,
    at: Millis,
) -> Result<(Outcome, Answer)> {
    let count = match parsed.arg {
        Arg::None => 1,
        Arg::Count(n) if (1..=MAX_REDEEM).contains(&i64::from(n)) => i64::from(n),
        _ => {
            return Ok((
                Outcome::Ignored,
                Answer::Chat(Text::BadCount {
                    max: MAX_REDEEM,
                    alias: parsed.alias.clone(),
                }),
            ));
        }
    };
    match eligibility(conn, user, Purpose::Spend).await? {
        Verdict::Blacklisted => return Ok((Outcome::Ignored, Answer::None)),
        Verdict::NotFollower => return Ok((Outcome::Ignored, Answer::Chat(Text::NotFollower))),
        Verdict::Quarantined => return Ok((Outcome::Ignored, Answer::QuarantineNotice)),
        Verdict::Allowed | Verdict::AllowedAsGuest => {}
    }
    // The Ticket switch must have been on from sending to arrival (v1).
    if !earning_enabled_throughout(conn, EarningKind::Tickets, at, msg.received_at).await? {
        return Ok((Outcome::Paused, Answer::Chat(Text::Paused)));
    }
    let rules = active_rules(conn, at).await?;
    // A savepoint: a refusal halfway through leaves nothing behind.
    let mut sp = conn.begin().await.map_err(db_err)?;
    let event_id = receipt_key(&msg.message_id);
    let result = convert_qc_to_tickets(&mut sp, user, count, &event_id, "chat", at).await;
    match result {
        Ok(c) => {
            sp.commit().await.map_err(db_err)?;
            Ok(match c.applied {
                suit_economy::Applied::Applied => (
                    Outcome::Applied,
                    Answer::Chat(Text::Redeemed {
                        count,
                        cost: c.qc_spent,
                        qc: c.qc_balance,
                        tickets: c.ticket_balance,
                    }),
                ),
                suit_economy::Applied::Duplicate => (Outcome::Applied, Answer::None),
            })
        }
        Err(e) => {
            sp.rollback().await.map_err(db_err)?;
            let answer = match e.code {
                ErrorCode::InsufficientQp => {
                    let w = balances(conn, user).await?;
                    Text::Insufficient {
                        count,
                        cost: count.saturating_mul(rules.qc_per_ticket),
                        qc: w.qc,
                    }
                }
                ErrorCode::EarningPaused => {
                    return Ok((Outcome::Paused, Answer::Chat(Text::Paused)));
                }
                ErrorCode::InvalidStateTransition => Text::WalletOff,
                ErrorCode::Internal | ErrorCode::IntegrityError => return Err(e),
                _ => Text::Failed,
            };
            Ok((Outcome::Ignored, Answer::Chat(answer)))
        }
    }
}
