/** QR-025: IPC authorization policy and serialization (pure, no Electron). */
import { DrawScheduler } from '../../apps/desktop/src/main/draw-scheduler';
import { describe, expect, it } from 'vitest';
import {
  PLANNED_CONFIRMATION,
  SENSITIVE_METHODS,
  SerialQueue,
  isTrustedSender,
  type ExpectedRenderer,
} from '../../apps/desktop/src/main/ipc-security';
import { ipcRequests, type IpcMethod } from '../../apps/desktop/src/shared/ipc';

const FILE: ExpectedRenderer = {
  kind: 'file',
  href: 'file:///C:/Program%20Files/QUANTUM%20RACE/resources/app.asar/out/renderer/index.html',
};
const DEV: ExpectedRenderer = { kind: 'dev', origin: 'http://localhost:5173' };
const base = { senderId: 7, trustedId: 7, isMainFrame: true };

describe('isTrustedSender', () => {
  it('accepts our exact page in the top frame of our window', () => {
    expect(isTrustedSender({ ...base, url: FILE.kind === 'file' ? FILE.href : '' }, FILE)).toBe(
      true,
    );
    expect(
      isTrustedSender({ ...base, url: `${(FILE as { href: string }).href}#/tickets` }, FILE),
    ).toBe(true);
    expect(isTrustedSender({ ...base, url: 'http://localhost:5173/' }, DEV)).toBe(true);
  });

  it.each([
    ['another file URL', { ...base, url: 'file:///C:/Users/evil/index.html' }, FILE],
    ['file prefix trick', { ...base, url: `${(FILE as { href: string }).href}.evil.html` }, FILE],
    ['http page in file mode', { ...base, url: 'https://example.com/index.html' }, FILE],
    ['dev origin prefix trick', { ...base, url: 'http://localhost:5173.attacker.tld/' }, DEV],
    ['other dev port', { ...base, url: 'http://localhost:5174/' }, DEV],
    ['subframe', { ...base, isMainFrame: false, url: 'http://localhost:5173/' }, DEV],
    ['other WebContents', { ...base, senderId: 8, url: 'http://localhost:5173/' }, DEV],
    ['no trusted window', { ...base, trustedId: null, url: 'http://localhost:5173/' }, DEV],
    ['garbage URL', { ...base, url: 'not a url' }, DEV],
  ])('rejects %s', (_name, facts, expected) => {
    expect(isTrustedSender(facts, expected as ExpectedRenderer)).toBe(false);
  });
});

describe('sensitive method policy', () => {
  it('every state-changing admin method requires native confirmation', () => {
    for (const m of [
      'app.setMode',
      'season.open',
      'season.lock',
      'season.cancel',
      'qp.adjust',
      'tickets.adjust',
      'demo.reset',
    ] as IpcMethod[]) {
      expect(SENSITIVE_METHODS.has(m), m).toBe(true);
    }
    expect(PLANNED_CONFIRMATION.has('config.save')).toBe(true);
  });

  it('QR-031: the renderer cannot supply a confirmation or base version for config.save', () => {
    const parsed = ipcRequests['config.save'].parse({
      config: { any: 1 },
      acknowledgePaidAdvantage: true,
      mainConfirmed: true,
      confirmedBaseVersion: 99,
    });
    expect(Object.keys(parsed)).toEqual(['config']);
  });

  it('classified methods all exist in the IPC contract', () => {
    for (const m of [...SENSITIVE_METHODS, ...PLANNED_CONFIRMATION])
      expect(Object.hasOwn(ipcRequests, m)).toBe(true);
  });
});

describe('SerialQueue', () => {
  it('runs jobs strictly in order, even when an earlier one is slow or fails', async () => {
    const q = new SerialQueue();
    const log: string[] = [];
    const slow = q.run(async () => {
      log.push('switch:start');
      await new Promise((r) => setTimeout(r, 30));
      log.push('switch:end');
      return 'mode';
    });
    const failing = q.run(() => {
      log.push('fail');
      throw new Error('boom');
    });
    const read = q.run(() => {
      log.push('read');
      return 42;
    });
    await expect(slow).resolves.toBe('mode');
    await expect(failing).rejects.toThrow('boom');
    await expect(read).resolves.toBe(42);
    expect(log).toEqual(['switch:start', 'switch:end', 'fail', 'read']);
  });
});

describe('QR-065 independent giveaway waits', () => {
  it.each([true, false])(
    'allows game jobs while cancellation is pending and respects the decision (%s)',
    async (cancel) => {
      const queue = new SerialQueue();
      const draws = new DrawScheduler(queue);
      const db = {};
      let release!: () => void;
      const beacon = new Promise<void>((r) => {
        release = r;
      });
      let decide!: () => void;
      const prompt = new Promise<void>((r) => {
        decide = r;
      });
      const events: string[] = [];
      const launch = draws.dispatch(async () =>
        draws.confirm(
          async () => {},
          () =>
            draws.start(
              db,
              1,
              async () => {
                await beacon;
                return () => events.push('stored');
              },
              (commit) => {
                if (!events.includes('cancelled')) commit();
                return 'done';
              },
            ),
        ),
      );
      await new Promise((resolve) => setImmediate(resolve));
      expect(draws.busy(db, 1)).toBe(true);
      const cancellation = draws
        .dispatch(async () =>
          draws.confirm(
            async () => {
              await prompt;
              if (!cancel) throw new Error('dialog dismissed');
            },
            () => {
              events.push('cancelled');
            },
          ),
        )
        .catch((e: Error) => events.push(e.message));
      await queue.run(() => events.push('chat'));
      release();
      await new Promise((resolve) => setImmediate(resolve));
      await queue.run(() => events.push('quiz'));
      expect(events).toEqual(['chat', 'quiz']);
      decide();
      await cancellation;
      expect(await launch).toBe('done');
      expect(events).toEqual(
        cancel ? ['chat', 'quiz', 'cancelled'] : ['chat', 'quiz', 'dialog dismissed', 'stored'],
      );
      expect(draws.busy(db, 1)).toBe(false);
    },
  );
  it('clears a failed request and keeps new database instances independent', async () => {
    const draws = new DrawScheduler(new SerialQueue());
    const db = {};
    const run = (target: object, fail: boolean) =>
      draws.dispatch(async () =>
        draws.start(
          target,
          1,
          async () => {
            if (fail) throw new Error('offline');
            return () => true;
          },
          (commit) => commit(),
        ),
      );
    await expect(run(db, true)).rejects.toThrow('offline');
    expect(draws.busy(db, 1)).toBe(false);
    expect(await Promise.all([run(db, false), run({}, false)])).toEqual([true, true]);
  });
});
