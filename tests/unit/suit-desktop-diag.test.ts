import { beforeEach, describe, expect, it, vi } from 'vitest';

// SQP-072: failed IPC calls and renderer exceptions reach the diagnostic log,
// with the command name and error only — never the call's arguments.
const calls: Array<{ cmd: string; args: unknown }> = [];
let failWith: unknown = null;

// `@tauri-apps/api/core` calls `window.__TAURI_INTERNALS__.invoke`.
const fakeInvoke = (cmd: string, args?: unknown) => {
  calls.push({ cmd, args });
  if (cmd !== 'diag_report_ui' && failWith !== null) return Promise.reject(failWith);
  return Promise.resolve(cmd === 'diag_report_ui' ? true : 'ok');
};
vi.stubGlobal('window', { __TAURI_INTERNALS__: { invoke: fakeInvoke } });

const { invoke, reportIpcFailure } = await import('../../apps/suit-desktop/src/ipc/core');
const { installUiErrorCapture } = await import('../../apps/suit-desktop/src/ipc/diag');

class FakeTarget {
  listeners = new Map<string, (e: unknown) => void>();
  addEventListener(type: string, fn: (e: never) => void) {
    this.listeners.set(type, fn as (e: unknown) => void);
  }
  removeEventListener(type: string) {
    this.listeners.delete(type);
  }
}

describe('SQP-072 diagnostic log IPC', () => {
  beforeEach(() => {
    calls.length = 0;
    failWith = null;
  });

  it('passes successful calls through untouched', async () => {
    await expect(invoke<string>('coin_get_state')).resolves.toBe('ok');
    expect(calls.map((c) => c.cmd)).toEqual(['coin_get_state']);
  });

  it('reports a failed call by name and code, without its arguments, and rethrows', async () => {
    failWith = { code: 'GAME_ACTIVE', message: 'a round is open' };
    await expect(
      invoke('discord_save_webhook', { rawUrl: 'https://discord.com/api/webhooks/1/secret' }),
    ).rejects.toEqual(failWith);
    const report = calls.find((c) => c.cmd === 'diag_report_ui');
    expect(report?.args).toEqual({
      report: {
        kind: 'ipc',
        command: 'discord_save_webhook',
        code: 'GAME_ACTIVE',
        message: 'a round is open',
      },
    });
    expect(JSON.stringify(report)).not.toContain('webhooks');
  });

  it('never reports a failure of the report command itself', () => {
    reportIpcFailure('diag_report_ui', new Error('x'));
    expect(calls).toEqual([]);
  });

  it('forwards uncaught errors and rejections, and can be removed', () => {
    const target = new FakeTarget();
    const remove = installUiErrorCapture(target);
    target.listeners.get('error')?.({
      error: new TypeError('boom'),
      message: 'boom',
      filename: 'app.js',
      lineno: 3,
      colno: 7,
    });
    target.listeners.get('unhandledrejection')?.({ reason: 'nope' });
    const reports = calls.filter((c) => c.cmd === 'diag_report_ui').map((c) => c.args);
    expect(reports).toHaveLength(2);
    expect(reports[0]).toMatchObject({ report: { kind: 'error', message: 'TypeError: boom' } });
    expect((reports[0] as { report: { context: string } }).report.context).toContain('app.js:3:7');
    expect(reports[1]).toMatchObject({ report: { kind: 'rejection', message: 'nope' } });
    remove();
    expect(target.listeners.size).toBe(0);
  });
});
