import { availableShips, chooseShip, shipsOf } from './hangar.js';
import { eq, and, gt, lte } from 'drizzle-orm';
import {
  auditLogs,
  earningEnabledThroughout,
  getActiveConfig,
  getEnvironment,
  productionWalletSince,
  twitchEventReceipts,
  users,
  type Db,
  getSetting,
} from '@quantum-race/database';
import { getQpBalance, upsertViewer } from '@quantum-race/quantum-economy';
import {
  drawTickets,
  formatProbability,
  getOpenSeason,
  getTicketBalance,
  redeemTickets,
  redeemWalletTickets,
  getWalletBalance,
  getUserTicketBreakdown,
  moveWalletParticipation,
  seasonStandings,
} from '@quantum-race/ticket-engine';
import { isDomainError } from '@quantum-race/shared';
import {
  COMMANDS,
  DEMO_CHAT_COMMANDS,
  DEFAULT_ALIASES,
  upgradeCommandAliases,
  type ParsedCommand,
} from '@quantum-race/chat-commands';
import { getCommitment, committedRules, usesWalletRules } from '@quantum-race/giveaway-engine';
import { joinLobby } from './recreation-lobby.js';
import { voteCoin } from './coin.js';
import { activeQuizId, answerQuiz, joinQuiz } from './quiz.js';

export interface Chatter {
  twitchUserId: string;
  login: string;
  displayName: string;
  /** QR-027: subscriber badge on the message (only used for the optional quiz shield). */
  subscriber?: boolean;
}

export interface ChatInput {
  /** EventSub chat message id: idempotency key for side effects. */
  messageId: string;
  chatter: Chatter;
  command: ParsedCommand;
  /** When Twitch says the message was sent (EventSub metadata), ms. */
  sentAt: number;
  /** When it reached us, ms. */
  at: number;
  /**
   * QR-027 re-review L2: the app's monotonic clock when it reached us (the
   * quiz runs on that clock). Absent in tests → the wall times are used.
   */
  appAt?: number;
}

/** Largest believable delay between a chat message being sent and received. */
const MAX_CHAT_DELAY_MS = 30_000;
/** Tolerated clock difference between Twitch and this PC. */
const CLOCK_SKEW_MS = 2_000;

/**
 * When a chat message was sent, on the quiz (app) clock: its arrival on the app
 * clock minus the delay Twitch reports (arrival wall time − send time). Fails
 * closed (null) when that delay is not believable — e.g. the PC clock jumped —
 * so an old message can never land in a later question or quiz.
 */
export function quizChatTime(input: Pick<ChatInput, 'sentAt' | 'at' | 'appAt'>): number | null {
  if (input.appAt === undefined) {
    return Math.min(
      Number.isFinite(input.sentAt) ? Math.trunc(input.sentAt) : Infinity,
      Math.trunc(input.at),
    );
  }
  if (!Number.isFinite(input.sentAt)) return null;
  const delay = input.at - input.sentAt;
  if (delay < -CLOCK_SKEW_MS || delay > MAX_CHAT_DELAY_MS) return null;
  return Math.trunc(input.appAt - Math.max(0, delay));
}

export type Translate = (key: string, vars?: Record<string, string | number>) => string;

/** Reply text, or null for silent commands (votes) and duplicates. */
export type ChatReply = string | null;

const MAX_REDEEM = 100;

/** Receipt key of a chat message (never collides with EventSub notification ids). */
const receiptKey = (messageId: string) => `chat:${messageId}`;

function receiptExists(db: Db, messageId: string): boolean {
  return !!db
    .select({ id: twitchEventReceipts.messageId })
    .from(twitchEventReceipts)
    .where(eq(twitchEventReceipts.messageId, receiptKey(messageId)))
    .get();
}

/**
 * QR-012 review B1: run an economic chat command at most once per chat
 * message. The outcome (applied, refused or paused) is stored in the same
 * transaction as any effect, so a redelivery or a later retry can never turn a
 * refusal into an effect, or an effect into a second one.
 */
function once(
  db: Db,
  input: ChatInput,
  eventType: string,
  eventAt: number,
  run: (t: Db) => { outcome: 'applied' | 'paused' | 'ignored'; reply: ChatReply },
): ChatReply {
  return db.transaction((tx) => {
    const t = tx as unknown as Db;
    if (receiptExists(t, input.messageId)) return null; // already answered once
    const r = run(t);
    t.insert(twitchEventReceipts)
      .values({
        messageId: receiptKey(input.messageId),
        eventType,
        twitchUserId: input.chatter.twitchUserId,
        outcome: r.outcome,
        sentAt: eventAt,
        receivedAt: Math.trunc(input.at),
      })
      .run();
    return r.reply;
  });
}

function name(c: Chatter): string {
  // Display names are untrusted; keep only the safe login for mentions.
  return `@${c.login}`;
}

function drawReply(
  db: Db,
  command: 'chance' | 'ranking',
  viewerId: number,
  who: string,
  at: number,
  tr: Translate,
): ChatReply {
  const season = getOpenSeason(db);
  if (!season) return tr('chat.noSeason', { who });
  const config = getActiveConfig(db, at);
  const st = seasonStandings(db, season.id, config);
  switch (command) {
    case 'chance': {
      const mine = st.standings.find((s) => s.userId === viewerId);
      if (!mine || st.totalTickets === 0) return tr('chat.chanceNone', { who });
      return tr('chat.chance', {
        who,
        tickets: mine.drawTickets,
        total: st.totalTickets,
        p: formatProbability(mine.drawTickets, st.totalTickets, 2),
      });
    }
    case 'ranking': {
      if (st.standings.length === 0) return tr('chat.rankingEmpty');
      const top = [...st.standings]
        .sort((a, b) => b.drawTickets - a.drawTickets || a.userId - b.userId)
        .slice(0, 5)
        .map((s, i) => `${i + 1}. ${s.login} (${s.drawTickets})`)
        .join(' · ');
      return tr('chat.ranking', { top, total: st.totalTickets });
    }
  }
}

// A message in flight before a pause must not recreate a refunded reservation
// or release tickets belonging to a later round of participation.
function participationChanged(db: Db, seasonId: number, input: ChatInput) {
  return !!db
    .select({ id: auditLogs.id })
    .from(auditLogs)
    .where(
      and(
        eq(auditLogs.action, 'wallet.participation_control'),
        eq(auditLogs.targetType, 'season'),
        eq(auditLogs.targetId, String(seasonId)),
        gt(auditLogs.createdAt, input.sentAt),
        lte(auditLogs.createdAt, input.at),
      ),
    )
    .get();
}

/** Isolated simulation of the permanent economy chat route. Never handles live Twitch. */
export function handleWalletDemoChat(db: Db, input: ChatInput, tr: Translate): ChatReply {
  if (getEnvironment(db) !== 'demo') return null;
  return handleWalletCommand(db, input, tr);
}

function handleWalletCommand(db: Db, input: ChatInput, tr: Translate): ChatReply {
  const { command, chatter } = input;
  const who = name(chatter);
  if (
    !Number.isSafeInteger(input.at) ||
    !Number.isSafeInteger(input.sentAt) ||
    input.at < 0 ||
    input.sentAt < 0 ||
    !input.messageId.trim()
  )
    return null;
  const viewer = db.select().from(users).where(eq(users.twitchUserId, chatter.twitchUserId)).get();
  if (!viewer || viewer.anonymizedAt !== null) return null;
  if (input.sentAt > input.at || input.at - input.sentAt > MAX_CHAT_DELAY_MS) {
    if (!['redeem', 'reserve', 'release', 'raceJoin'].includes(command.command)) return null;
    return once(db, input, 'chat.wallet.' + command.command, input.sentAt, () => ({
      outcome: 'ignored',
      reply: null,
    }));
  }
  if (command.command === 'help') {
    const aliases = upgradeCommandAliases(
      getSetting<unknown>(db, 'chat_command_aliases_v1') ?? DEFAULT_ALIASES,
    );
    return tr('walletChat.help', {
      aliases: DEMO_CHAT_COMMANDS.map((c) => '!' + aliases[c][0]).join(' · '),
    });
  }
  if (command.command === 'chance' || command.command === 'ranking')
    return drawReply(db, command.command, viewer.id, who, input.sentAt, tr);
  const config = getActiveConfig(db, input.sentAt);
  if (command.command === 'qp') {
    const b = getQpBalance(db, viewer.id);
    if (!config.tickets.unifiedQp) {
      return tr('chat.qp', {
        who,
        giveaway: b.giveawayQp.toLocaleString('es-ES'),
        loyalty: b.loyaltyQp.toLocaleString('es-ES'),
        rate: config.tickets.giveawayQpPerTicket.toLocaleString('es-ES'),
      });
    }
    return tr('chat.unifiedQp', {
      who,
      balance: (b.giveawayQp + b.loyaltyQp).toLocaleString('es-ES'),
      rate: config.tickets.giveawayQpPerTicket,
    });
  }
  if (command.command === 'tickets') {
    const b = getUserTicketBreakdown(db, viewer.id);
    return tr('walletChat.balance', {
      who,
      available: b.available,
      reserved: b.reserved,
      frozen: b.frozen,
    });
  }
  if (command.command === 'raceJoin') {
    if (command.arg !== 'none') return null;
    const sent = quizChatTime(input);
    if (sent === null) return null;
    const received = Math.trunc(input.appAt ?? input.at);
    return once(db, input, 'chat.recreation_join', input.sentAt, () => {
      const status = joinLobby(db, viewer.id, sent, received);
      return {
        outcome: status === 'joined' ? 'applied' : 'ignored',
        reply: tr('walletChat.race_' + status, { who }),
      };
    });
  }
  if (
    command.command !== 'redeem' &&
    command.command !== 'reserve' &&
    command.command !== 'release'
  )
    return null;
  const count = command.arg === 'none' ? 1 : command.arg === 'count' ? command.count : null;
  if (count === null || !Number.isSafeInteger(count) || count < 1 || count > MAX_REDEEM)
    return tr('chat.redeemBadCount', { who, max: MAX_REDEEM });
  return once(db, input, 'chat.wallet.' + command.command, input.sentAt, (t) => {
    try {
      if (command.command === 'redeem') {
        if (!earningEnabledThroughout(t, 'tickets', input.sentAt, input.at))
          return { outcome: 'paused', reply: tr('walletChat.paused', { who }) };
        const r = redeemWalletTickets(db, config, {
          eventId: 'chat:' + input.messageId,
          userId: viewer.id,
          count,
          actor: 'chat',
          at: input.sentAt,
        });
        return {
          outcome: 'applied',
          reply:
            r.status === 'duplicate'
              ? null
              : tr('walletChat.redeemed', { who, count, available: r.ticketBalance }),
        };
      }
      const season = getOpenSeason(db);
      const commitment = season ? getCommitment(db, season.id) : null;
      if (
        !season ||
        !commitment ||
        !usesWalletRules(committedRules(commitment.manifestJson)) ||
        input.sentAt < season.opensAt
      ) {
        return { outcome: 'ignored', reply: tr('chat.noSeason', { who }) };
      }
      if (command.command !== 'reserve' && command.command !== 'release')
        return { outcome: 'ignored', reply: null };
      if (
        participationChanged(t, season.id, input) ||
        (command.command === 'reserve' &&
          !earningEnabledThroughout(t, 'tickets', input.sentAt, input.at))
      ) {
        return { outcome: 'paused', reply: tr('walletChat.paused', { who }) };
      }
      const r = moveWalletParticipation(db, {
        eventId: 'chat:' + input.messageId,
        userId: viewer.id,
        seasonId: season.id,
        count,
        direction: command.command,
        actor: 'chat',
        at: input.at,
      });
      return {
        outcome: 'applied',
        reply:
          r.status === 'duplicate'
            ? null
            : tr('walletChat.' + command.command, {
                who,
                count,
                available: getWalletBalance(db, viewer.id),
              }),
      };
    } catch (e) {
      if (!isDomainError(e)) throw e;
      return {
        outcome: e.code === 'EARNING_PAUSED' ? 'paused' : 'ignored',
        reply: tr('walletChat.refused', { who, code: e.code }),
      };
    }
  });
}

/**
 * QR-012: run one chat command against the REAL database. Every side effect
 * (redemption, vote) is idempotent on the chat message id / viewer, so a
 * redelivered message can never apply twice. Replies only show the sender's own
 * balances, public Twitch logins and public season data.
 */
export function handleChatCommand(
  db: Db,
  input: ChatInput,
  tr: Translate,
  timezone = 'Europe/Madrid',
): ChatReply {
  if (getEnvironment(db) !== 'production') return null;
  const { chatter, command } = input;
  // Event time (as for EventSub notices, review E1): never later than arrival.
  const at = Math.min(
    Number.isFinite(input.sentAt) ? Math.trunc(input.sentAt) : Infinity,
    Math.trunc(input.at),
  );
  const viewer = upsertViewer(
    db,
    { twitchUserId: chatter.twitchUserId, login: chatter.login, displayName: chatter.displayName },
    at,
  );
  const config = getActiveConfig(db, at);
  const season = getOpenSeason(db);
  const who = name(chatter);

  const since = productionWalletSince(db);
  if (since !== null && ['redeem', 'reserve', 'release', 'tickets'].includes(command.command)) {
    if (input.sentAt < since || input.at < since) return null;
    return handleWalletCommand(db, input, tr);
  }
  switch (command.command) {
    case 'qp': {
      const b = getQpBalance(db, viewer.id);
      if (config.tickets.unifiedQp)
        return tr('chat.unifiedQp', {
          who,
          balance: (b.giveawayQp + b.loyaltyQp).toLocaleString('es-ES'),
          rate: config.tickets.giveawayQpPerTicket.toLocaleString('es-ES'),
        });
      return tr('chat.qp', {
        who,
        giveaway: b.giveawayQp.toLocaleString('es-ES'),
        loyalty: b.loyaltyQp.toLocaleString('es-ES'),
        rate: config.tickets.giveawayQpPerTicket.toLocaleString('es-ES'),
      });
    }
    case 'tickets': {
      if (!season) return tr('chat.noSeason', { who });
      const t = getTicketBalance(db, viewer.id, season.id).tickets;
      const counted = drawTickets(config, t);
      return counted < t
        ? tr('chat.ticketsCapped', { who, tickets: t, counted })
        : tr('chat.tickets', { who, tickets: t });
    }
    case 'redeem': {
      // B2: only an explicit, plain quantity in range; nothing means one.
      const count = command.arg === 'none' ? 1 : command.count;
      if (count === null || count < 1 || count > MAX_REDEEM) {
        return tr('chat.redeemBadCount', { who, max: MAX_REDEEM });
      }
      return once(db, input, 'chat.redeem', at, () => {
        if (!season) return { outcome: 'ignored', reply: tr('chat.noSeason', { who }) };
        try {
          // Outer handle: nested transaction = savepoint, rolled back on refusal.
          const r = redeemTickets(db, config, {
            eventId: `chat:${input.messageId}`,
            userId: viewer.id,
            seasonId: season.id,
            count,
            actor: 'chat',
            at,
          });
          if (r.status === 'duplicate') return { outcome: 'applied', reply: null };
          return {
            outcome: 'applied',
            reply: tr('chat.redeemed', { who, count, balance: r.ticketBalance }),
          };
        } catch (e) {
          if (!isDomainError(e)) throw e; // unexpected: nothing is recorded
          const code = e.code;
          const key =
            code === 'INSUFFICIENT_QP'
              ? 'chat.redeemNoQp'
              : code === 'EARNING_PAUSED'
                ? 'chat.redeemPaused'
                : code === 'SEASON_NOT_OPEN' || code === 'SEASON_LOCKED'
                  ? 'chat.noSeason'
                  : code === 'TICKET_LIMIT_REACHED'
                    ? 'chat.redeemLimit'
                    : 'chat.redeemError';
          return {
            outcome: code === 'EARNING_PAUSED' ? 'paused' : 'ignored',
            reply: tr(key, {
              who,
              count,
              rate: config.tickets.giveawayQpPerTicket.toLocaleString('es-ES'),
            }),
          };
        }
      });
    }
    case 'chance':
    case 'ranking':
      return drawReply(db, command.command, viewer.id, who, at, tr);
    case 'prize': {
      if (!season) return tr('chat.noSeason', { who });
      const when = new Intl.DateTimeFormat('es-ES', {
        timeZone: timezone,
        day: 'numeric',
        month: 'long',
        hour: '2-digit',
        minute: '2-digit',
      }).format(new Date(season.drawAt));
      return tr('chat.prize', {
        season: season.name,
        prize: season.prizeSummary ?? tr('chat.prizeNone'),
        when,
      });
    }
    case 'rules':
      if (since !== null) {
        const aliases = upgradeCommandAliases(
          getSetting<unknown>(db, 'chat_command_aliases_v1') ?? DEFAULT_ALIASES,
        );
        return tr('walletChat.rules', {
          rate: config.tickets.giveawayQpPerTicket,
          redeem: aliases.redeem[0]!,
          reserve: aliases.reserve[0]!,
          release: aliases.release[0]!,
        });
      }
      return tr('chat.rules', { rate: config.tickets.giveawayQpPerTicket.toLocaleString('es-ES') });
    case 'help':
      return tr('commands.chatHelp', {
        aliases: COMMANDS.filter(
          (c) => c !== 'raceJoin' && (since !== null || !['reserve', 'release'].includes(c)),
        )
          .map(
            (c) =>
              '!' +
              upgradeCommandAliases(
                getSetting<unknown>(db, 'chat_command_aliases_v1') ?? DEFAULT_ALIASES,
              )[c][0],
          )
          .join(' · '),
      });
    case 'heads':
    case 'tails': {
      const side = command.command;
      // V1: one receipt per chat message; the vote must be SENT inside the
      // current round's window. Silent: the result is announced for everyone.
      return once(db, input, 'chat.coin_vote', at, (t) => ({
        outcome: voteCoin(t, viewer.id, side, at) === 'counted' ? 'applied' : 'ignored',
        reply: null,
      }));
    }
    case 'reserve':
    case 'release':
    case 'raceJoin':
      // Wallet transfers were handled above only for activated production profiles.
      // Do not route real Twitch messages into the isolated DEMO lobby.
      return null;
    case 'join': {
      // QR-027: join the STAR CITIZEN QUIZ! lobby. Silent: the OBS source shows the fleet.
      const sent = quizChatTime(input);
      return once(db, input, 'chat.quiz_join', at, (t) => {
        const id = activeQuizId(t);
        const r =
          id && sent !== null
            ? joinQuiz(
                t,
                id,
                {
                  userId: viewer.id,
                  displayName: chatter.displayName,
                  isSubscriber: chatter.subscriber === true,
                },
                sent,
              )
            : 'closed';
        return { outcome: r === 'joined' ? 'applied' : 'ignored', reply: null };
      });
    }
    case 'ship': {
      // QR-056: «!nave» shows your ship; «!nave lanza» picks one (cosmetic only).
      if (!command.word) {
        const ship = shipsOf(db, [viewer.id]).get(viewer.id)!;
        return tr('chat.shipMine', { who, ship: tr(`ships.${ship}.name`) });
      }
      const word = command.word;
      return once(db, input, 'chat.ship', at, (t) => {
        const r = chooseShip(t, viewer.id, word, at);
        const reply =
          r.status === 'unknown'
            ? tr('chat.shipUnknown', { who })
            : r.status === 'unavailable'
              ? tr('chat.shipUnavailable', { who, ship: tr(`ships.${r.ship}.name`) })
              : tr('chat.shipChosen', { who, ship: tr(`ships.${r.ship}.name`) });
        return { outcome: r.status === 'chosen' ? 'applied' : 'ignored', reply };
      });
    }
    case 'hangar': {
      const list = availableShips(db)
        .map((s) => tr(`ships.${s}.chat`))
        .join(' · ');
      return tr('chat.hangar', { list });
    }
  }
}

/**
 * QR-027: a chat answer (`A`–`D`, `!a`–`!d`) for the open quiz question. At most
 * once per chat message. Messages are handled in arrival order; a pilot's
 * FIRST ACCEPTED answer counts — the first one that arrives whose send time
 * (on the app clock, `quizChatTime`) lies inside the window. Cutoff: once the
 * question is closed (host or the 1-second timer), later arrivals are refused
 * even if they were sent in time. Silent.
 */
export function handleQuizAnswer(
  db: Db,
  input: Omit<ChatInput, 'command'> & { label: 'A' | 'B' | 'C' | 'D' },
): null {
  if (getEnvironment(db) !== 'production') return null;
  const id = activeQuizId(db);
  if (!id) return null;
  // Quiz clock (L2): send time on the app clock; ambiguous timing is refused.
  const at = quizChatTime(input);
  if (at === null) return null;
  const user = db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.twitchUserId, input.chatter.twitchUserId))
    .get();
  if (!user) return null; // only pilots who joined (and so exist) can answer
  once(
    db,
    { ...input, command: { command: 'join', alias: 'answer', arg: 'none', count: null } },
    'chat.quiz_answer',
    at,
    (t) => ({
      outcome: answerQuiz(t, id, user.id, input.label, at) === 'accepted' ? 'applied' : 'ignored',
      reply: null,
    }),
  );
  return null;
}
