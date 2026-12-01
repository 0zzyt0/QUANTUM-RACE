/** QR-025: IPC authorization policy and serialization (pure, no Electron). */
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
