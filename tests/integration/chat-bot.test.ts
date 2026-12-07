/**
 * QR-012 chat commands and QR-034 real chat voting.
 */
import { describe, expect, it } from 'vitest';
import { setEarningControl, type Db } from '@quantum-race/database';
import { getQpBalance, recordQp } from '@quantum-race/quantum-economy';
import { getTicketBalance } from '@quantum-race/ticket-engine';
import { parseCommand } from '@quantum-race/chat-commands';
import { sendChatMessage, type Notification } from '@quantum-race/twitch-sdk';
import { handleChatCommand, type Translate } from '../../apps/desktop/src/main/chat';
import { ChatBot } from '../../apps/desktop/src/main/chatbot';
import { coinInfo, openCoin, tickCoin, voteCoin } from '../../apps/desktop/src/main/coin';
import { memoryDb, openDecemberSeason, T0 } from '../helpers/db.js';

/** Echo translator: key + sorted vars, so assertions see exactly what was said. */
const tr: Translate = (key, vars = {}) =>
  `${key}${Object.keys(vars)
    .sort()
    .map((k) => ` ${k}=${vars[k]}`)
    .join('')}`;

const chatter = (n: number) => ({
  twitchUserId: String(800 + n),
  login: `chatter${n}`,
  displayName: `Chatter${n}`,
});

function say(db: Db, n: number, text: string, messageId: string, at = T0) {
  const command = parseCommand(text)!;
  return handleChatCommand(db, { messageId, chatter: chatter(n), command, at }, tr);
}

function fund(db: Db, n: number, qp: number) {
  say(db, n, '!qp', `seed-${n}`); // creates the viewer from chat
  const id = (
    db.$client.prepare('SELECT id FROM users WHERE twitch_user_id = ?').get(String(800 + n)) as {
      id: number;
    }
  ).id;
  recordQp(db, {
    eventId: `fund-${n}`,
    userId: id,
    kind: 'giveaway',
    amount: qp,
    source: 'community_event',
    actor: 'test',
    ruleVersion: 1,
    at: T0,
  });
  return id;
}

describe('QR-012 chat commands against the real database', () => {
  it('!reclamar is idempotent on the chat message id', async () => {
    const { db } = await memoryDb();
    const season = openDecemberSeason(db);
    const id = fund(db, 1, 5000);
    expect(say(db, 1, '!reclamar 3', 'm1')).toBe('chat.redeemed balance=3 count=3 who=@chatter1');
    expect(say(db, 1, '!reclamar 3', 'm1')).toBeNull(); // redelivered: nothing, no reply
    expect(getTicketBalance(db, id, season.id).tickets).toBe(3);
    expect(getQpBalance(db, id).giveawayQp).toBe(2000);
    expect(say(db, 1, '!reclamar 5', 'm2')).toMatch(/^chat.redeemNoQp/);
  });

  it('answers balances, chance, ranking and prize with public or own data only', async () => {
    const { db } = await memoryDb();
    openDecemberSeason(db);
    fund(db, 1, 3000);
    fund(db, 2, 1000);
    say(db, 1, '!reclamar 3', 'a');
    say(db, 2, '!reclamar', 'b');
    expect(say(db, 2, '!qp', 'c')).toMatch(
      /^chat.qp giveaway=0 loyalty=0 rate=1\.?000 who=@chatter2/,
    );
    expect(say(db, 2, '!chance', 'd')).toBe('chat.chance p=25.00 tickets=1 total=4 who=@chatter2');
    expect(say(db, 2, '!ranking', 'e')).toBe(
      'chat.ranking top=1. chatter1 (3) · 2. chatter2 (1) total=4',
    );
    expect(say(db, 2, '!sorteo', 'f')).toMatch(/^chat.prize .*season=December 2026/);
    expect(say(db, 3, '!tickets', 'g')).toBe('chat.tickets tickets=0 who=@chatter3');
  });

  it('respects the earning switch and does nothing on the demo database', async () => {
    const { db } = await memoryDb();
    openDecemberSeason(db);
    fund(db, 1, 5000);
    setEarningControl(db, 'tickets', false, 'owner', T0);
    expect(say(db, 1, '!reclamar', 'p1')).toMatch(/^chat.redeemPaused/);
    const demo = await memoryDb('demo');
    expect(say(demo.db, 1, '!qp', 'x')).toBeNull();
  });
});

describe('QR-034 real Heads or Tails from chat', () => {
  it('one vote per viewer (the first), settled automatically, paid once', async () => {
    const { db } = await memoryDb();
    const round = openCoin(db, 'qp', 100, 30, T0);
    expect(say(db, 1, '!cara', 'v1', T0 + 1)).toBeNull(); // silent
    expect(say(db, 1, '!cruz', 'v2', T0 + 2)).toBeNull(); // change ignored
    say(db, 2, '!cara', 'v3', T0 + 3);
    say(db, 3, '!tails', 'v4', T0 + 4);
    say(db, 3, '!tails', 'v4', T0 + 4); // redelivered
    expect(coinInfo(db)).toMatchObject({ id: round.id, heads: 2, tails: 1 });
    say(db, 4, '!cruz', 'late', T0 + 30_000); // after the close: not counted
    const ended = tickCoin(db, T0 + 30_000);
    expect(ended).toMatchObject({ state: 'settled', winner: 'heads', awarded: 2 });
    expect(tickCoin(db, T0 + 31_000)).toBeNull(); // already settled
    const qp = (n: number) => {
      const row = db.$client
        .prepare('SELECT id FROM users WHERE twitch_user_id = ?')
        .get(String(800 + n)) as { id: number };
      return getQpBalance(db, row.id).giveawayQp;
    };
    expect([qp(1), qp(2), qp(3)]).toEqual([100, 100, 0]);
  });

  it('voteCoin reports why a vote did not count', async () => {
    const { db } = await memoryDb();
    expect(voteCoin(db, 1, 'heads', T0)).toBe('no_round');
  });
});

describe('QR-012 ChatBot runtime', () => {
  const msg = (
    userId: string,
    text: string,
    chatId: string,
  ): { messageId: string; sentAt: number; event: Notification } => ({
    messageId: `es-${chatId}`,
    sentAt: T0,
    event: {
      type: 'channel.chat.message',
      userId,
      login: `u${userId}`,
      displayName: `U${userId}`,
      chatId,
      text,
    },
  });

  function rig(production = true) {
    let now = 0;
    const sent: Array<{ text: string; replyTo?: string }> = [];
    const handled: string[] = [];
    let next: 'sent' | 'rate_limited' = 'sent';
    const bot = new ChatBot({
      context: () => ({
        clientId: 'abcdefghij1234567890',
        channelId: '42',
        userId: '99',
        token: () => 't',
      }),
      production: () => production,
      handle: async (input) => (
        handled.push(input.command.command),
        `reply:${input.command.command}`
      ),
      send: async (_c, text, replyTo) => {
        if (next === 'sent') sent.push({ text, replyTo });
        return next;
      },
      now: () => now,
    });
    return {
      bot,
      sent,
      handled,
      advance: (ms: number) => (now += ms),
      setNext: (o: 'sent' | 'rate_limited') => (next = o),
    };
  }

  it('ignores its own messages, non-commands and spam; replies in thread', async () => {
    const r = rig();
    await r.bot.onNotice(msg('99', '!qp', 'self'));
    await r.bot.onNotice(msg('1', 'hola a todos', 'chat'));
    await r.bot.onNotice(msg('1', '!qp', 'c1'));
    await r.bot.onNotice(msg('1', '!qp', 'c2')); // cooldown
    await r.bot.onNotice(msg('1', '!cara', 'c3')); // silent vote
    expect(r.handled).toEqual(['qp', 'heads']);
    await r.bot.flush();
    await r.bot.flush();
    expect(r.sent).toEqual([{ text: 'reply:qp', replyTo: 'c1' }]);
  });

  it('announcements go first; a 429 pauses sending for a whole window', async () => {
    const r = rig();
    await r.bot.onNotice(msg('1', '!qp', 'c1'));
    r.bot.announce('round open');
    r.setNext('rate_limited');
    await r.bot.flush();
    expect(r.sent).toHaveLength(0);
    r.setNext('sent');
    await r.bot.flush();
    expect(r.sent).toHaveLength(0); // backed off
    r.advance(15_000); // still inside the back-off window
    await r.bot.flush();
    expect(r.sent).toHaveLength(0);
    r.advance(15_001);
    await r.bot.flush(); // the announcement is retried first…
    await r.bot.flush();
    // …and the ordinary reply, older than its 20 s lifetime, is dropped, not sent late.
    expect(r.sent.map((s) => s.text)).toEqual(['round open']);
  });

  it('does nothing while the demo database is open', async () => {
    const r = rig(false);
    await r.bot.onNotice(msg('1', '!qp', 'c1'));
    r.bot.announce('x');
    await r.bot.flush();
    expect(r.handled).toEqual([]);
    expect(r.sent).toEqual([]);
  });
});

describe('QR-012 Helix send chat message', () => {
  const ok = (body: unknown, status = 200) =>
    (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;
  const input = { broadcasterId: '42', senderId: '99', message: 'hola', replyTo: 'abc-1' };
  it('maps Twitch answers and validates input', async () => {
    let seen: { url?: string; body?: string; auth?: string } = {};
    const spy = (async (url: string, init: RequestInit) => {
      seen = {
        url,
        body: String(init.body),
        auth: (init.headers as Record<string, string>).Authorization,
      };
      return new Response(JSON.stringify({ data: [{ message_id: 'x', is_sent: true }] }), {
        status: 200,
      });
    }) as unknown as typeof fetch;
    expect(await sendChatMessage('abcdefghij1234567890', 'tok', input, spy)).toBe('sent');
    expect(seen.url).toBe('https://api.twitch.tv/helix/chat/messages');
    expect(JSON.parse(seen.body!)).toEqual({
      broadcaster_id: '42',
      sender_id: '99',
      message: 'hola',
      reply_parent_message_id: 'abc-1',
    });
    expect(seen.auth).toBe('Bearer tok');
    expect(
      await sendChatMessage(
        'abcdefghij1234567890',
        'tok',
        input,
        ok({ data: [{ is_sent: false }] }),
      ),
    ).toBe('dropped');
    expect(await sendChatMessage('abcdefghij1234567890', 'tok', input, ok({}, 429))).toBe(
      'rate_limited',
    );
    expect(await sendChatMessage('abcdefghij1234567890', 'tok', input, ok({}, 401))).toBe(
      'unauthorized',
    );
    expect(
      await sendChatMessage('abcdefghij1234567890', 'tok', { ...input, senderId: 'x' }, spy),
    ).toBe('error');
    expect(
      await sendChatMessage('abcdefghij1234567890', 'tok', { ...input, message: '\u0007' }, spy),
    ).toBe('error');
  });
});
