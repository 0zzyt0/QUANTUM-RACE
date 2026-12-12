import { describe, expect, it, vi } from 'vitest';
import {
  EventSubInbox,
  reconnectUrl,
  subscriptionPlan,
  type SubscriptionPlan,
} from './eventsub.js';
import { createSubscription } from './eventsub-helix.js';

const NOW = Date.parse('2026-12-04T15:00:00Z');
const plan = subscriptionPlan('broadcaster', '123', '123').find(
  (p) => p.type === 'channel.subscription.gift',
)!;

function frame(
  p: SubscriptionPlan = plan,
  overrides: Record<string, unknown> = {},
  messageId = 'msg-1',
  sentAt = NOW,
) {
  return JSON.stringify({
    metadata: {
      message_id: messageId,
      message_type: 'notification',
      message_timestamp: new Date(sentAt).toISOString(),
      subscription_type: p.type,
      subscription_version: p.version,
    },
    payload: {
      subscription: { id: 'sub-1', status: 'enabled', ...p },
      event: {
        broadcaster_user_id: '123',
        user_id: '456',
        user_login: 'giver',
        user_name: 'Giver',
        total: 5,
        tier: '1000',
        is_anonymous: false,
        ...overrides,
      },
    },
  });
}

function setup() {
  const inbox = new EventSubInbox(() => NOW);
  inbox.register('sub-1', 'session-1', plan);
  return inbox;
}

describe('EventSub protocol boundary', () => {
  it('splits broadcaster and chat bot subscription permissions', () => {
    expect(subscriptionPlan('broadcaster', '123', '123')).toHaveLength(6);
    expect(subscriptionPlan('bot', '123', '456')).toEqual([
      {
        type: 'channel.chat.message',
        version: '1',
        condition: { broadcaster_user_id: '123', user_id: '456' },
      },
    ]);
    expect(() => subscriptionPlan('bot', '123', '123')).toThrow();
    expect(() => subscriptionPlan('broadcaster', '123', '456')).toThrow();
  });

  it('QR-065: a failed notice retains the first receipt time and rejects changed payloads', () => {
    let now = NOW;
    const inbox = new EventSubInbox(() => now);
    inbox.register('sub-1', 'session-1', plan);
    const raw = frame(plan, {}, 'failed', NOW + 5000);
    const first = inbox.receive(raw, 'session-1');
    if (first.kind !== 'notification') throw new Error('expected a notification');
    inbox.allowRedelivery(first);
    now += 3000;
    expect(inbox.receive(frame(plan, { total: 8 }, 'failed', NOW + 5000), 'session-1')).toEqual({
      kind: 'duplicate',
    });
    expect(inbox.receive(frame(plan, {}, 'failed', NOW + 6000), 'session-1')).toEqual({
      kind: 'duplicate',
    });
    expect(inbox.receive(raw, 'session-1')).toEqual(first);
    expect(inbox.receive(raw, 'session-1')).toEqual({ kind: 'duplicate' });
  });

  it('normalizes gift events and suppresses repeated message IDs', () => {
    const inbox = setup();
    expect(inbox.receive(frame(), 'session-1')).toEqual({
      kind: 'notification',
      messageId: 'msg-1',
      sentAt: NOW,
      receivedAt: NOW,
      event: {
        type: 'channel.subscription.gift',
        userId: '456',
        user: { login: 'giver', displayName: 'Giver' },
        quantity: 5,
        tier: '1000',
        anonymous: false,
      },
    });
    expect(inbox.receive(frame(), 'session-1')).toEqual({ kind: 'duplicate' });
  });

  it('QR-053: normalizes resubscription messages and bounds the months', () => {
    const resub = subscriptionPlan('broadcaster', '123', '123').find(
      (p) => p.type === 'channel.subscription.message',
    )!;
    const inbox = new EventSubInbox(() => NOW);
    inbox.register('sub-1', 'session-1', resub);
    expect(
      inbox.receive(frame(resub, { cumulative_months: 14, tier: '2000' }, 'r1'), 'session-1'),
    ).toMatchObject({
      event: {
        type: 'channel.subscription.message',
        userId: '456',
        login: 'giver',
        tier: '2000',
        months: 14,
      },
    });
    for (const m of [0, -3, 1.5, 'x', 5000]) {
      expect(() =>
        inbox.receive(frame(resub, { cumulative_months: m }, `bad-${m}`), 'session-1'),
      ).toThrow();
    }
  });

  it('never assigns anonymous gifts to a user', () => {
    const inbox = setup();
    expect(
      inbox.receive(frame(plan, { is_anonymous: true, user_id: '456' }), 'session-1'),
    ).toMatchObject({ event: { userId: null, anonymous: true } });
  });

  it('rejects invalid quantities, wrong channel, and mismatched type', () => {
    const inbox = setup();
    for (const override of [{ total: -1 }, { total: 0.1 }, { broadcaster_user_id: '999' }]) {
      expect(() => inbox.receive(frame(plan, override), 'session-1')).toThrow();
    }
    const wrong = subscriptionPlan('bot', '123', '456')[0]!;
    expect(() => inbox.receive(frame(wrong), 'session-1')).toThrow('subscription mismatch');
    expect(inbox.receive(frame(), 'old-session')).toEqual({ kind: 'ignored' });
    expect(inbox.receive(frame(), null)).toEqual({ kind: 'ignored' });
  });

  it('ignores stale or future messages and bounds payloads', () => {
    const inbox = setup();
    expect(inbox.receive(frame(plan, {}, 'stale', NOW - 600001), 'session-1')).toEqual({
      kind: 'ignored',
    });
    expect(inbox.receive(frame(plan, {}, 'future', NOW + 60001), 'session-1')).toEqual({
      kind: 'ignored',
    });
    expect(() => inbox.receive('x'.repeat(65537), 'session-1')).toThrow('frame too large');
  });

  it('preserves duplicate filtering over a directed session transfer', () => {
    const inbox = setup();
    inbox.receive(frame(), 'session-1');
    inbox.transfer('session-1', 'session-2');
    expect(inbox.receive(frame(), 'session-2')).toEqual({ kind: 'duplicate' });
    expect(inbox.receive(frame(plan, {}, 'next'), 'session-1')).toEqual({ kind: 'ignored' });
    expect(inbox.receive(frame(plan, {}, 'next'), 'session-2')).toMatchObject({
      kind: 'notification',
    });
    inbox.removeSession('session-2');
    expect(inbox.receive(frame(), 'session-2')).toEqual({ kind: 'ignored' });
  });

  it('accepts padded EventSub message identifiers and deduplicates the exact value', () => {
    const inbox = setup();
    const id = 'example-opaque_1234567890=';
    expect(inbox.receive(frame(plan, {}, id), 'session-1')).toMatchObject({
      kind: 'notification',
      messageId: id,
    });
    expect(inbox.receive(frame(plan, {}, id), 'session-1')).toEqual({ kind: 'duplicate' });
    expect(() => inbox.receive(frame(plan, {}, 'bad=id'), 'session-1')).toThrow();
  });

  it('accepts only local-channel chat messages', () => {
    const chatPlan = subscriptionPlan('bot', '123', '456')[0]!;
    const inbox = new EventSubInbox(() => NOW);
    inbox.register('sub-1', 'chat-session', chatPlan);
    const chat = {
      chatter_user_id: '789',
      chatter_user_login: 'viewer',
      chatter_user_name: 'Viewer',
      message_id: 'chat-1',
      message: { text: '!qp' },
    };
    expect(
      inbox.receive(
        frame(chatPlan, { ...chat, source_broadcaster_user_id: '999' }),
        'chat-session',
      ),
    ).toEqual({ kind: 'ignored' });
    expect(inbox.receive(frame(chatPlan, chat), 'chat-session')).toMatchObject({
      kind: 'notification',
      event: { type: 'channel.chat.message', userId: '789', chatId: 'chat-1', text: '!qp' },
    });
  });

  it('rejects untrusted reconnect targets', () => {
    const valid = 'wss://eventsub.wss.twitch.tv/?token=opaque';
    expect(reconnectUrl(valid)).toBe(valid);
    for (const url of [
      'https://eventsub.wss.twitch.tv/ws',
      'wss://eventsub.wss.twitch.tv.evil.invalid/ws',
      'wss://secret@eventsub.wss.twitch.tv/ws',
      'wss://eventsub.wss.twitch.tv:8443/ws',
      'wss://eventsub.wss.twitch.tv/ws#fragment',
    ]) {
      expect(() => reconnectUrl(url)).toThrow();
    }
  });

  it('validates Helix subscription responses and uses the selected user token', async () => {
    const transport = vi.fn<typeof fetch>();
    const row = {
      id: 'sub-1',
      status: 'enabled',
      ...plan,
      transport: { method: 'websocket', session_id: 'session-1' },
    };
    transport.mockResolvedValueOnce(new Response(JSON.stringify({ data: [row] }), { status: 202 }));
    await expect(
      createSubscription('publicclient123', 'test-token', 'session-1', plan, transport),
    ).resolves.toBe('sub-1');
    const req = transport.mock.calls[0]?.[1];
    expect(req?.headers).toMatchObject({ Authorization: 'Bearer test-token' });
    expect(req?.redirect).toBe('error');
    expect(JSON.parse(String(req?.body))).toMatchObject({
      transport: { method: 'websocket', session_id: 'session-1' },
    });
    transport.mockResolvedValueOnce(
      new Response(JSON.stringify({ data: [{ ...row, type: 'stream.online' }] }), { status: 202 }),
    );
    await expect(
      createSubscription('publicclient123', 'test-token', 'session-1', plan, transport),
    ).rejects.toMatchObject({ status: 0 });
    transport.mockResolvedValueOnce(new Response('provider detail', { status: 401 }));
    await expect(
      createSubscription('publicclient123', 'test-token', 'session-1', plan, transport),
    ).rejects.toMatchObject({ status: 401, message: 'EventSub subscription request failed' });
  });
});
