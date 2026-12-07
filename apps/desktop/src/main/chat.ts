import { getActiveConfig, getEnvironment, type Db } from '@quantum-race/database';
import { getQpBalance, upsertViewer } from '@quantum-race/quantum-economy';
import {
  drawTickets,
  formatProbability,
  getOpenSeason,
  getTicketBalance,
  redeemTickets,
  seasonStandings,
} from '@quantum-race/ticket-engine';
import { isDomainError } from '@quantum-race/shared';
import type { ParsedCommand } from '@quantum-race/chat-commands';
import { voteCoin } from './coin.js';

export interface Chatter {
  twitchUserId: string;
  login: string;
  displayName: string;
}

export interface ChatInput {
  /** EventSub chat message id: idempotency key for side effects. */
  messageId: string;
  chatter: Chatter;
  command: ParsedCommand;
  at: number;
}

export type Translate = (key: string, vars?: Record<string, string | number>) => string;

/** Reply text, or null for silent commands (votes) and duplicates. */
export type ChatReply = string | null;

const MAX_REDEEM = 100;

function name(c: Chatter): string {
  // Display names are untrusted; keep only the safe login for mentions.
  return `@${c.login}`;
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
  const { chatter, command, at } = input;
  const viewer = upsertViewer(
    db,
    { twitchUserId: chatter.twitchUserId, login: chatter.login, displayName: chatter.displayName },
    at,
  );
  const config = getActiveConfig(db, at);
  const season = getOpenSeason(db);
  const who = name(chatter);

  switch (command.command) {
    case 'qp': {
      const b = getQpBalance(db, viewer.id);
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
      if (!season) return tr('chat.noSeason', { who });
      const count = Math.min(command.count ?? 1, MAX_REDEEM);
      try {
        const r = redeemTickets(db, config, {
          eventId: `chat:${input.messageId}`,
          userId: viewer.id,
          seasonId: season.id,
          count,
          actor: 'chat',
          at,
        });
        if (r.status === 'duplicate') return null;
        return tr('chat.redeemed', { who, count, balance: r.ticketBalance });
      } catch (e) {
        const code = isDomainError(e) ? e.code : 'INTERNAL';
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
        return tr(key, {
          who,
          count,
          rate: config.tickets.giveawayQpPerTicket.toLocaleString('es-ES'),
        });
      }
    }
    case 'chance': {
      if (!season) return tr('chat.noSeason', { who });
      const st = seasonStandings(db, season.id, config);
      const mine = st.standings.find((s) => s.userId === viewer.id);
      if (!mine || st.totalTickets === 0) return tr('chat.chanceNone', { who });
      return tr('chat.chance', {
        who,
        tickets: mine.drawTickets,
        total: st.totalTickets,
        p: formatProbability(mine.drawTickets, st.totalTickets, 2),
      });
    }
    case 'ranking': {
      if (!season) return tr('chat.noSeason', { who });
      const st = seasonStandings(db, season.id, config);
      if (st.standings.length === 0) return tr('chat.rankingEmpty');
      const top = [...st.standings]
        .sort((a, b) => b.drawTickets - a.drawTickets || a.userId - b.userId)
        .slice(0, 5)
        .map((s, i) => `${i + 1}. ${s.login} (${s.drawTickets})`)
        .join(' · ');
      return tr('chat.ranking', { top, total: st.totalTickets });
    }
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
      return tr('chat.rules', { rate: config.tickets.giveawayQpPerTicket.toLocaleString('es-ES') });
    case 'help':
      return tr('chat.help');
    case 'heads':
    case 'tails':
      voteCoin(db, viewer.id, command.command, at);
      return null; // silent: the result is announced once for everyone
  }
}
