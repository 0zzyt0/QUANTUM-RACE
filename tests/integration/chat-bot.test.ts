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

function say(db: Db, n: number, text: string, messageId: string, at = T0, receivedAt = at) {
  const command = parseCommand(text)!;
  return handleChatCommand(
    db,
    { messageId, chatter: chatter(n), command, sentAt: at, at: receivedAt },
    tr,
  );
}

const receipt = (db: Db, messageId: string) =>
  db.$client
    .prepare('SELECT event_type, outcome FROM twitch_event_receipts WHERE message_id = ?')
    .get(`chat:${messageId}`) as { event_type: string; outcome: string } | undefined;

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
  it('QR-051 (ledger cutoff): only messages SENT before the cutoff change tickets, on every path', async () => {
    const { JAN_OPEN } = await import('../helpers/db.js');
    const { adjustTickets } = await import('@quantum-race/ticket-engine');
    const { db } = await memoryDb();
    const season = openDecemberSeason(db);
    const id = fund(db, 1, 5000);
    // Sent 1 ms before the cutoff, processed after it (season still OPEN, not locked): counts.
    expect(say(db, 1, '!reclamar 1', 'edge', JAN_OPEN - 1, JAN_OPEN + 30_000)).toBe(
      'chat.redeemed balance=1 count=1 who=@chatter1',
    );
    // Sent at the cutoff: refused, and no QP is spent.
    expect(say(db, 1, '!reclamar 1', 'late', JAN_OPEN, JAN_OPEN + 30_000)).not.toMatch(
      /^chat.redeemed/,
    );
    expect(getQpBalance(db, id).giveawayQp).toBe(4000);
    // A manual correction after the cutoff is refused by the database as well.
    expect(() =>
      adjustTickets(db, {
        eventId: 'adj-late',
        userId: id,
        seasonId: season.id,
        amount: 2,
        reason: 'late correction',
        actor: 'owner',
        at: JAN_OPEN,
      }),
    ).toThrow(/entry window/);
    // …and by the database itself, whatever path writes (migration 0016).
    expect(() =>
      db.$client
        .prepare(
          "INSERT INTO ticket_transactions (event_id, user_id, season_id, amount, source, actor, created_at) VALUES ('raw-late', ?, ?, 1, 'admin_adjustment', 'x', ?)",
        )
        .run(id, season.id, JAN_OPEN),
    ).toThrow(/only inside the season entry window/);
    expect(getTicketBalance(db, id, season.id).tickets).toBe(1);
  });

  it('QR-051 (T3): a delayed !reclamar is priced with the rules of its send time', async () => {
    const { saveConfig, getActiveConfig, getLatestConfig } = await import('@quantum-race/database');
    const { db } = await memoryDb();
    const season = openDecemberSeason(db);
    const id = fund(db, 1, 6000);
    const c = getActiveConfig(db, T0);
    // The price changes to 2000 QP per ticket one minute after the message was sent.
    saveConfig(
      db,
      { ...c, tickets: { ...c.tickets, giveawayQpPerTicket: 2000 } },
      'owner',
      T0 + 60_000,
    );
    expect(getLatestConfig(db).tickets.giveawayQpPerTicket).toBe(2000);
    // Sent at T0 (old price), processed after the change: 3 tickets cost 3000 QP.
    expect(say(db, 1, '!reclamar 3', 'late', T0, T0 + 120_000)).toBe(
      'chat.redeemed balance=3 count=3 who=@chatter1',
    );
    expect(getQpBalance(db, id).giveawayQp).toBe(3000);
    // A message sent after the change pays the new price.
    expect(say(db, 1, '!reclamar 1', 'new', T0 + 120_000)).toBe(
      'chat.redeemed balance=4 count=1 who=@chatter1',
    );
    expect(getQpBalance(db, id).giveawayQp).toBe(1000);
    expect(getTicketBalance(db, id, season.id).tickets).toBe(4);
    // Saving a new version "in the past" (clock behind the latest) is refused.
    expect(() =>
      saveConfig(db, { ...c, tickets: { ...c.tickets, giveawayQpPerTicket: 500 } }, 'owner', T0),
    ).toThrow(/clock is behind/);
    // …and so is a second version at the same millisecond (ambiguous "rules at t").
    expect(() =>
      saveConfig(
        db,
        { ...c, tickets: { ...c.tickets, giveawayQpPerTicket: 500 } },
        'owner',
        T0 + 60_000,
      ),
    ).toThrow(/clock is behind/);
  });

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
    let scope: string | null = 'db1|bot';
    let hold: Promise<void> | null = null;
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
      scope: () => scope,
      handle: async (input) => {
        handled.push(input.command.command);
        if (hold) await hold;
        return `reply:${input.command.command}`;
      },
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
      setScope: (s: string | null) => (scope = s),
      holdHandle: () => {
        let release!: () => void;
        hold = new Promise<void>((r) => (release = r));
        return () => {
          hold = null;
          release();
        };
      },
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

  it('B3: replies made for an older account or database are never sent', async () => {
    const r = rig();
    const release = r.holdHandle();
    const pending = r.bot.onNotice(msg('1', '!qp', 'c1'));
    r.setScope('db2|bot'); // mode switched while the command was being handled
    release();
    await pending;
    await r.bot.flush();
    expect(r.sent).toEqual([]);
    // Queued, then the account changes before sending: dropped.
    await r.bot.onNotice(msg('2', '!qp', 'c2'));
    r.bot.announce('round open');
    r.setScope('db2|other-bot');
    await r.bot.flush();
    await r.bot.flush();
    expect(r.sent).toEqual([]);
    // A 429 answered after the scope changed is not retried later.
    r.advance(60_000);
    await r.bot.onNotice(msg('3', '!qp', 'c3'));
    r.setNext('rate_limited');
    const sending = r.bot.flush();
    r.setScope('db3|bot');
    await sending;
    r.setNext('sent');
    r.advance(31_000);
    await r.bot.flush();
    expect(r.sent).toEqual([]);
    // Disconnected: everything queued is cleared.
    await r.bot.onNotice(msg('4', '!qp', 'c4'));
    r.setScope(null);
    await r.bot.flush();
    r.setScope('db3|bot');
    await r.bot.flush();
    expect(r.sent).toEqual([]);
    // Control: a reply made in the current scope is sent.
    r.advance(31_000); // past the 429 back-off window
    await r.bot.onNotice(msg('5', '!qp', 'c5'));
    await r.bot.flush();
    expect(r.sent).toEqual([{ text: 'reply:qp', replyTo: 'c5' }]);
  });

  it('a delayed announcement only goes out in the scope it was made for (QR-042 O3)', async () => {
    const r = rig();
    const scope = r.bot.currentScope()!;
    expect(scope).not.toBeNull();
    // Signed in again (new authorization generation) before the spin ended: dropped.
    r.setScope(`${scope}#2`);
    r.bot.announce('UEE wins', scope);
    await r.bot.flush();
    expect(r.sent).toEqual([]);
    // Same scope: sent.
    r.setScope(scope);
    r.bot.announce('UEE wins', scope);
    await r.bot.flush();
    expect(r.sent.map((m) => m.text)).toEqual(['UEE wins']);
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

describe('QR-012/034 second cross-review (B1, B2, B3, V1)', () => {
  it('B1: a refused !reclamar keeps its outcome; replaying the same message never redeems', async () => {
    const { db } = await memoryDb();
    // No season yet.
    const id = fund(db, 1, 5000);
    expect(say(db, 1, '!reclamar 2', 'ns')).toMatch(/^chat.noSeason/);
    expect(receipt(db, 'ns')).toEqual({ event_type: 'chat.redeem', outcome: 'ignored' });
    const season = openDecemberSeason(db);
    expect(say(db, 1, '!reclamar 2', 'ns')).toBeNull();
    // Paused, then the switch is turned on: the old message stays paused.
    setEarningControl(db, 'tickets', false, 'owner', T0);
    expect(say(db, 1, '!reclamar 2', 'pz', T0 + 1)).toMatch(/^chat.redeemPaused/);
    expect(receipt(db, 'pz')?.outcome).toBe('paused');
    setEarningControl(db, 'tickets', true, 'owner', T0 + 2);
    expect(say(db, 1, '!reclamar 2', 'pz', T0 + 1, T0 + 3)).toBeNull();
    // Not enough QP, then funded: the old message is not retried.
    expect(say(db, 1, '!reclamar 9', 'nq', T0 + 4)).toMatch(/^chat.redeemNoQp/);
    recordQp(db, {
      eventId: 'more',
      userId: id,
      kind: 'giveaway',
      amount: 9000,
      source: 'community_event',
      actor: 'test',
      ruleVersion: 1,
      at: T0 + 5,
    });
    expect(say(db, 1, '!reclamar 9', 'nq', T0 + 4, T0 + 6)).toBeNull();
    // Success, then the same message again (redelivery or restart): once.
    expect(say(db, 1, '!reclamar 2', 'ok', T0 + 7)).toMatch(/^chat.redeemed/);
    expect(say(db, 1, '!reclamar 2', 'ok', T0 + 7)).toBeNull();
    expect(receipt(db, 'ok')?.outcome).toBe('applied');
    expect(getTicketBalance(db, id, season.id).tickets).toBe(2);
  });

  it('B1: a message sent while paused is judged paused even if it arrives after resuming', async () => {
    const { db } = await memoryDb();
    openDecemberSeason(db);
    fund(db, 1, 5000);
    setEarningControl(db, 'tickets', false, 'owner', T0 + 10);
    setEarningControl(db, 'tickets', true, 'owner', T0 + 20);
    expect(say(db, 1, '!reclamar', 'late', T0 + 15, T0 + 25)).toMatch(/^chat.redeemPaused/);
  });

  it('B2: malformed, zero, negative, excessive or ambiguous counts never redeem', async () => {
    const { db } = await memoryDb();
    const season = openDecemberSeason(db);
    const id = fund(db, 1, 500_000);
    for (const [text, n] of [
      ['!reclamar abc', 'b1'],
      ['!reclamar 0', 'b2'],
      ['!reclamar -5', 'b3'],
      ['!reclamar 1.5', 'b4'],
      ['!reclamar 101', 'b5'],
      ['!reclamar 99999999', 'b6'],
      ['!reclamar 5 10', 'b7'],
      ['!reclamar cinco', 'b8'],
    ] as const) {
      expect(say(db, 1, text, n), text).toBe('chat.redeemBadCount max=100 who=@chatter1');
    }
    expect(getTicketBalance(db, id, season.id).tickets).toBe(0);
    expect(say(db, 1, '!reclamar', 'g1')).toBe('chat.redeemed balance=1 count=1 who=@chatter1');
    expect(say(db, 1, '!reclamar 100 Kappa', 'g2')).toMatch(/^chat.redeemed .*count=100/);
    expect(parseCommand('!reclamar 5 10')).toMatchObject({ arg: 'invalid', count: null });
    expect(parseCommand('!reclamar')).toMatchObject({ arg: 'none', count: null });
  });

  it('V1: old or replayed chat votes never count in a new round', async () => {
    const { db } = await memoryDb();
    openCoin(db, 'qp', 100, 30, T0);
    say(db, 1, '!cara', 'r1', T0 + 1);
    tickCoin(db, T0 + 30_000);
    const second = openCoin(db, 'qp', 100, 30, T0 + 60_000);
    // Same chat message delivered again during the new round: receipted already.
    expect(say(db, 1, '!cara', 'r1', T0 + 1, T0 + 61_000)).toBeNull();
    // A message SENT before this round opened, processed late: not counted.
    say(db, 2, '!cruz', 'early', T0 + 59_000, T0 + 61_000);
    expect(receipt(db, 'early')).toEqual({ event_type: 'chat.coin_vote', outcome: 'ignored' });
    // Sent in time but processed after the close, before settlement: counts.
    say(db, 3, '!cruz', 'queued', T0 + 89_000, T0 + 90_500);
    // Sent after the close: never.
    say(db, 4, '!cara', 'after', T0 + 90_000);
    expect(coinInfo(db)).toMatchObject({ id: second.id, heads: 0, tails: 1 });
    expect(tickCoin(db, T0 + 91_000)).toMatchObject({ winner: 'tails', awarded: 1 });
    expect(tickCoin(db, T0 + 92_000)).toBeNull(); // paid once
  });
});
