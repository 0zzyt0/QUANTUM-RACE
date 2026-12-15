import {
  isIpcError,
  twitchIpc,
  type IpcError,
  type TwitchActivation,
  type TwitchPoll,
  type TwitchRole,
  type TwitchStatus,
} from '../ipc';
import { mapTwitchErrorKey } from './twitchHelpers';

export interface ActivePairing {
  userCode: string;
  url: string;
  expiresAtMs: number;
}

export interface TwitchPairingSnapshot {
  status: TwitchStatus | null;
  loadError: IpcError | null;
  activations: Record<TwitchRole, ActivePairing | null>;
  roleBusy: Record<TwitchRole, boolean>;
  roleErrorKey: Record<TwitchRole, string | null>;
}

export interface TwitchPairingIpc {
  getStatus: () => Promise<TwitchStatus>;
  configure: (clientId: string, botLogin: string) => Promise<TwitchStatus>;
  begin: (role: TwitchRole) => Promise<TwitchActivation>;
  poll: (role: TwitchRole) => Promise<TwitchPoll>;
  cancel: (role: TwitchRole) => Promise<TwitchStatus>;
  switchBot: (botLogin: string, confirm: boolean) => Promise<TwitchActivation>;
  disconnect: (role: TwitchRole) => Promise<TwitchStatus>;
}

export interface TwitchPairingClock {
  now: () => number;
  setTimeout: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>;
  clearTimeout: (id: ReturnType<typeof setTimeout>) => void;
}

export type ActionOutcome<T = void> =
  ([T] extends [void] ? { ok: true } : { ok: true; data: T }) | { ok: false; errorKey: string };

export interface TwitchPairingController {
  getSnapshot: () => TwitchPairingSnapshot;
  subscribe: (listener: () => void) => () => void;
  refreshStatus: () => Promise<void>;
  setStatus: (next: TwitchStatus) => void;
  configure: (clientId: string, botLogin: string) => Promise<ActionOutcome<TwitchStatus>>;
  begin: (role: TwitchRole) => Promise<boolean>;
  switchBot: (botLogin: string) => Promise<ActionOutcome>;
  cancel: (role: TwitchRole) => Promise<void>;
  disconnect: (role: TwitchRole) => Promise<void>;
  clearRoleError: (role: TwitchRole) => void;
  dispose: () => void;
}

const ROLES: readonly TwitchRole[] = ['broadcaster', 'bot'];
const MIN_POLL_DELAY_MS = 1000;

const DEFAULT_CLOCK: TwitchPairingClock = {
  now: () => Date.now(),
  setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms),
  clearTimeout: (id) => globalThis.clearTimeout(id),
};

function ipcErrorKey(err: unknown): string {
  return isIpcError(err) ? mapTwitchErrorKey(err) : 'twitch.errors.generic';
}

/**
 * App-level Twitch pairing & status controller (`SQP-019` / `SQP-014` lifecycle fix).
 *
 * Lives outside React route/component lifecycles and holds zero translation
 * (`t`) dependencies so that:
 * - Switching languages (ES <-> EN) never invalidates or restarts `twitch_poll` timers;
 * - Navigating away from Settings and back preserves active `userCode`, activation
 *   URL, countdown, and the single server-scheduled poll timer with zero duplicates;
 * - Explicit `cancel`, `configure`, `disconnect`, or terminal poll results cleanly
 *   bump the role generation and cancel pending timers.
 */
export function createTwitchPairingController(
  ipc: TwitchPairingIpc = twitchIpc,
  clock: TwitchPairingClock = DEFAULT_CLOCK,
): TwitchPairingController {
  let snapshot: TwitchPairingSnapshot = {
    status: null,
    loadError: null,
    activations: { broadcaster: null, bot: null },
    roleBusy: { broadcaster: false, bot: false },
    roleErrorKey: { broadcaster: null, bot: null },
  };

  const listeners = new Set<() => void>();
  const pollTimers: Record<TwitchRole, ReturnType<typeof setTimeout> | null> = {
    broadcaster: null,
    bot: null,
  };
  const pollGen: Record<TwitchRole, number> = {
    broadcaster: 0,
    bot: 0,
  };
  let statusReqSeq = 0;

  const emit = (next: TwitchPairingSnapshot) => {
    snapshot = next;
    for (const listener of listeners) {
      listener();
    }
  };

  const update = (patch: Partial<TwitchPairingSnapshot>) => {
    emit({ ...snapshot, ...patch });
  };

  const stopPolling = (role: TwitchRole) => {
    pollGen[role] += 1;
    const timer = pollTimers[role];
    if (timer !== null) {
      clock.clearTimeout(timer);
      pollTimers[role] = null;
    }
  };

  const refreshStatus = async (): Promise<void> => {
    const reqId = ++statusReqSeq;
    try {
      const next = await ipc.getStatus();
      if (reqId < statusReqSeq) return;

      const nextActivations: Record<TwitchRole, ActivePairing | null> = {
        broadcaster: snapshot.activations.broadcaster,
        bot: snapshot.activations.bot,
      };
      for (const role of ROLES) {
        if (next[role].state !== 'pending' && !snapshot.roleBusy[role]) {
          if (pollTimers[role] !== null) {
            stopPolling(role);
          }
          nextActivations[role] = null;
        }
      }

      update({
        status: next,
        loadError: null,
        activations: nextActivations,
      });
    } catch (err: unknown) {
      if (reqId < statusReqSeq) return;
      update({
        loadError: isIpcError(err) ? err : { code: 'IPC_ERROR', message: '' },
      });
    }
  };

  const schedulePoll = (role: TwitchRole, delayMs: number, generation: number) => {
    const existing = pollTimers[role];
    if (existing !== null) {
      clock.clearTimeout(existing);
      pollTimers[role] = null;
    }

    const waitMs = Math.max(MIN_POLL_DELAY_MS, delayMs);
    pollTimers[role] = clock.setTimeout(() => {
      pollTimers[role] = null;
      if (pollGen[role] !== generation) return;

      ipc
        .poll(role)
        .then((res) => {
          if (pollGen[role] !== generation) return;
          if (res.state === 'connected') {
            stopPolling(role);
            update({
              activations: { ...snapshot.activations, [role]: null },
              roleErrorKey: { ...snapshot.roleErrorKey, [role]: null },
            });
            void refreshStatus();
          } else {
            schedulePoll(role, res.retryInMs, generation);
          }
        })
        .catch((err: unknown) => {
          if (pollGen[role] !== generation) return;
          stopPolling(role);
          update({
            activations: { ...snapshot.activations, [role]: null },
            roleErrorKey: { ...snapshot.roleErrorKey, [role]: ipcErrorKey(err) },
          });
          void refreshStatus();
        });
    }, waitMs);
  };

  const setStatus = (next: TwitchStatus) => {
    statusReqSeq += 1;
    update({ status: next, loadError: null });
  };

  const configure = async (
    clientId: string,
    botLogin: string,
  ): Promise<ActionOutcome<TwitchStatus>> => {
    try {
      const next = await ipc.configure(clientId, botLogin);
      statusReqSeq += 1;
      stopPolling('broadcaster');
      stopPolling('bot');
      update({
        status: next,
        loadError: null,
        activations: { broadcaster: null, bot: null },
        roleErrorKey: { broadcaster: null, bot: null },
      });
      return { ok: true, data: next };
    } catch (err: unknown) {
      return { ok: false, errorKey: ipcErrorKey(err) };
    }
  };

  const begin = async (role: TwitchRole): Promise<boolean> => {
    if (snapshot.roleBusy[role]) return false;
    stopPolling(role);
    const generation = pollGen[role];
    update({
      roleBusy: { ...snapshot.roleBusy, [role]: true },
      roleErrorKey: { ...snapshot.roleErrorKey, [role]: null },
    });

    try {
      const act = await ipc.begin(role);
      if (pollGen[role] !== generation) return false;
      statusReqSeq += 1;
      const nextStatus = snapshot.status
        ? {
            ...snapshot.status,
            [role]: { ...snapshot.status[role], state: 'pending' as const, error: undefined },
          }
        : null;
      update({
        status: nextStatus,
        activations: {
          ...snapshot.activations,
          [role]: {
            userCode: act.userCode,
            url: act.url,
            expiresAtMs: clock.now() + act.expiresInMs,
          },
        },
      });
      schedulePoll(role, act.pollAfterMs, generation);
      return true;
    } catch (err: unknown) {
      if (pollGen[role] === generation) {
        update({
          roleErrorKey: { ...snapshot.roleErrorKey, [role]: ipcErrorKey(err) },
        });
        void refreshStatus();
      }
      return false;
    } finally {
      update({
        roleBusy: { ...snapshot.roleBusy, [role]: false },
      });
    }
  };

  const switchBot = async (botLogin: string): Promise<ActionOutcome> => {
    if (snapshot.roleBusy.bot) {
      return { ok: false, errorKey: 'twitch.errors.busy' };
    }
    stopPolling('bot');
    const generation = pollGen.bot;
    update({
      roleBusy: { ...snapshot.roleBusy, bot: true },
      roleErrorKey: { ...snapshot.roleErrorKey, bot: null },
    });

    try {
      const act = await ipc.switchBot(botLogin, true);
      if (pollGen.bot !== generation) {
        return { ok: false, errorKey: 'twitch.errors.notPairing' };
      }
      statusReqSeq += 1;
      const nextStatus = snapshot.status
        ? {
            ...snapshot.status,
            botLogin,
            bot: { ...snapshot.status.bot, state: 'pending' as const, error: undefined },
            chat: { ...snapshot.status.chat, state: 'stopped' as const, connectedAs: undefined },
          }
        : null;
      update({
        status: nextStatus,
        activations: {
          ...snapshot.activations,
          bot: {
            userCode: act.userCode,
            url: act.url,
            expiresAtMs: clock.now() + act.expiresInMs,
          },
        },
      });
      schedulePoll('bot', act.pollAfterMs, generation);
      void refreshStatus();
      return { ok: true };
    } catch (err: unknown) {
      const errorKey = ipcErrorKey(err);
      void refreshStatus();
      return { ok: false, errorKey };
    } finally {
      update({
        roleBusy: { ...snapshot.roleBusy, bot: false },
      });
    }
  };

  const cancel = async (role: TwitchRole): Promise<void> => {
    if (snapshot.roleBusy[role]) return;
    stopPolling(role);
    update({
      roleBusy: { ...snapshot.roleBusy, [role]: true },
      roleErrorKey: { ...snapshot.roleErrorKey, [role]: null },
    });

    try {
      const next = await ipc.cancel(role);
      statusReqSeq += 1;
      update({
        status: next,
        loadError: null,
        activations: { ...snapshot.activations, [role]: null },
      });
    } catch (err: unknown) {
      update({
        roleErrorKey: { ...snapshot.roleErrorKey, [role]: ipcErrorKey(err) },
      });
    } finally {
      update({
        roleBusy: { ...snapshot.roleBusy, [role]: false },
      });
    }
  };

  const disconnect = async (role: TwitchRole): Promise<void> => {
    if (snapshot.roleBusy[role]) return;
    stopPolling(role);
    update({
      roleBusy: { ...snapshot.roleBusy, [role]: true },
      roleErrorKey: { ...snapshot.roleErrorKey, [role]: null },
    });

    try {
      const next = await ipc.disconnect(role);
      statusReqSeq += 1;
      update({
        status: next,
        loadError: null,
        activations: { ...snapshot.activations, [role]: null },
      });
    } catch (err: unknown) {
      update({
        roleErrorKey: { ...snapshot.roleErrorKey, [role]: ipcErrorKey(err) },
      });
    } finally {
      update({
        roleBusy: { ...snapshot.roleBusy, [role]: false },
      });
    }
  };

  const clearRoleError = (role: TwitchRole) => {
    if (snapshot.roleErrorKey[role] === null) return;
    update({
      roleErrorKey: { ...snapshot.roleErrorKey, [role]: null },
    });
  };

  const dispose = () => {
    stopPolling('broadcaster');
    stopPolling('bot');
    listeners.clear();
  };

  return {
    getSnapshot: () => snapshot,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    refreshStatus,
    setStatus,
    configure,
    begin,
    switchBot,
    cancel,
    disconnect,
    clearRoleError,
    dispose,
  };
}

/** Shared app-level controller surviving Settings unmounts and language switches. */
export const twitchPairingController = createTwitchPairingController();
