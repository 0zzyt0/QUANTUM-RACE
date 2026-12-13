import { describe, expect, it, vi } from 'vitest';
import { EventSubConnection, type SocketCallbacks } from './eventsub-connection.js';
import { EVENTSUB_URL, EventSubInbox, subscriptionPlan } from './eventsub.js';
import { EventSubRequestError } from './eventsub-helix.js';

const NOW = Date.parse('2026-12-04T15:00:00Z');
const RECONNECT = 'wss://eventsub.wss.twitch.tv/?token=opaque';

function sessionFrame(kind: string, session: Record<string, unknown>) {
  return JSON.stringify({
    metadata: {
      message_id: 'test-frame',
      message_type: kind,
      message_timestamp: new Date(NOW).toISOString(),
    },
    payload: { session },
  });
}

function welcome(id: string) {
  return sessionFrame('session_welcome', {
    id,
    status: 'connected',
    keepalive_timeout_seconds: 10,
  });
}

function setup() {
  let now = 0;
  const sockets: { url: string; cb: SocketCallbacks; close: ReturnType<typeof vi.fn> }[] = [];
  const inbox = new EventSubInbox(() => NOW + now);
  const plans = subscriptionPlan('bot', '123', '456');
  const subscribe = vi.fn(async () => 'subscription-1');
  const sink = vi.fn();
  const connection = new EventSubConnection(
    inbox,
    plans,
    (url, cb) => {
      const close = vi.fn(() => cb.closed());
      sockets.push({ url, cb, close });
      return { close };
    },
    subscribe,
    sink,
    () => now,
  );
  return { connection, sockets, subscribe, sink, advance: (ms: number) => (now += ms) };
}

async function online(s: ReturnType<typeof setup>) {
  s.connection.start();
  s.sockets[0]!.cb.message(welcome('session-1'));
  await vi.waitFor(() => expect(s.connection.view().state).toBe('online'));
}

function chat(messageId: string, status = 'enabled', type = 'notification') {
  return JSON.stringify({
    metadata: {
      message_id: messageId,
      message_type: type,
      message_timestamp: new Date(NOW).toISOString(),
      subscription_type: 'channel.chat.message',
      subscription_version: '1',
    },
    payload: {
      subscription: {
        id: 'subscription-1',
        status,
        type: 'channel.chat.message',
        version: '1',
        condition: { broadcaster_user_id: '123', user_id: '456' },
      },
      event: {
        broadcaster_user_id: '123',
        chatter_user_id: '789',
        chatter_user_login: 'viewer',
        chatter_user_name: 'Viewer',
        message_id: 'chat-1',
        message: { text: '!qp' },
      },
    },
  });
}

describe('EventSub connection supervisor (injected transport)', () => {
  it('QR-065: keeps socket arrival time for frames buffered during registration', async () => {
    const s = setup();
    s.connection.start();
    s.sockets[0]!.cb.message(welcome('session-1'));
    s.sockets[0]!.cb.message(chat('buffered'));
    s.advance(2000);
    await vi.waitFor(() => expect(s.sink).toHaveBeenCalledOnce());
    expect(s.sink.mock.calls[0]![0]).toMatchObject({ messageId: 'buffered', receivedAt: NOW });
  });

  it('subscribes on welcome and filters duplicate chat notifications', async () => {
    const s = setup();
    await online(s);
    expect(s.sockets[0]!.url).toBe(EVENTSUB_URL);
    expect(s.subscribe).toHaveBeenCalledTimes(1);
    s.sockets[0]!.cb.message(chat('example-opaque_1234567890='));
    s.sockets[0]!.cb.message(chat('example-opaque_1234567890='));
    expect(s.sink).toHaveBeenCalledTimes(1);
    expect(s.connection.view()).toMatchObject({ notifications: 1, duplicates: 1, gaps: 0 });
  });

  it('counts valid, ignored and malformed frames without exposing their contents', async () => {
    const s = setup();
    await online(s);
    s.sockets[0]!.cb.message(chat('message-1'));
    s.sockets[0]!.cb.message('not-json');
    expect(s.connection.view()).toMatchObject({
      frames: 3,
      notifications: 1,
      protocolErrors: 1,
      gaps: 1,
      state: 'backoff',
    });
  });

  it('keeps the old socket until directed welcome and does not resubscribe', async () => {
    const s = setup();
    await online(s);
    s.sockets[0]!.cb.message(
      sessionFrame('session_reconnect', {
        id: 'session-1',
        status: 'reconnecting',
        reconnect_url: RECONNECT,
      }),
    );
    expect(s.connection.view().state).toBe('reconnecting');
    expect(s.sockets[0]!.close).not.toHaveBeenCalled();
    expect(s.sockets[1]!.url).toBe(RECONNECT);
    s.sockets[0]!.cb.message(chat('message-1'));
    s.sockets[1]!.cb.message(welcome('session-2'));
    expect(s.sockets[0]!.close).toHaveBeenCalledOnce();
    s.sockets[1]!.cb.message(chat('message-1'));
    s.sockets[1]!.cb.message(chat('message-2'));
    expect(s.subscribe).toHaveBeenCalledOnce();
    expect(s.sink).toHaveBeenCalledTimes(2);
    expect(s.connection.view()).toMatchObject({ state: 'online', gaps: 0, duplicates: 1 });
  });

  it('marks a lost connection as a gap and resubscribes after backoff', async () => {
    const s = setup();
    await online(s);
    s.advance(11001);
    s.connection.tick();
    expect(s.connection.view()).toMatchObject({ state: 'backoff', gaps: 1 });
    s.advance(999);
    s.connection.tick();
    expect(s.sockets).toHaveLength(1);
    s.advance(1);
    s.connection.tick();
    s.sockets[1]!.cb.message(welcome('session-new'));
    await vi.waitFor(() => expect(s.connection.view().state).toBe('online'));
    expect(s.subscribe).toHaveBeenCalledTimes(2);
  });

  it('stops on revocation or unauthorized subscription creation', async () => {
    const s = setup();
    await online(s);
    s.sockets[0]!.cb.message(chat('revoke', 'authorization_revoked', 'revocation'));
    expect(s.connection.view().state).toBe('authorization_required');
    s.advance(120000);
    s.connection.tick();
    expect(s.sockets).toHaveLength(1);
    const t = setup();
    t.subscribe.mockRejectedValueOnce(new EventSubRequestError(401));
    t.connection.start();
    t.sockets[0]!.cb.message(welcome('session-1'));
    await vi.waitFor(() => expect(t.connection.view().state).toBe('authorization_required'));
  });

  it('ignores late subscriptions after stop and never revives a closed session', async () => {
    const s = setup();
    let resolve!: (value: string) => void;
    s.subscribe.mockImplementationOnce(() => new Promise((r) => (resolve = r)));
    s.connection.start();
    s.sockets[0]!.cb.message(welcome('session-1'));
    s.connection.stop();
    resolve('late-sub');
    await Promise.resolve();
    await Promise.resolve();
    s.sockets[0]!.cb.message(chat('late-message'));
    expect(s.connection.view().state).toBe('stopped');
    expect(s.sink).not.toHaveBeenCalled();
  });
});
