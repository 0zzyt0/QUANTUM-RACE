/**
 * IPC security policy (QR-025). Pure module — no Electron imports — so it can be
 * unit-tested headless. `index.ts` wires it to the real WebContents.
 */
import type { IpcMethod } from '../shared/ipc.js';

export type ExpectedRenderer =
  | { kind: 'file'; href: string } // packaged/production: exact file URL of index.html
  | { kind: 'dev'; origin: string }; // electron-vite dev server: exact origin

export interface SenderFacts {
  /** webContents.id of the sender. */
  senderId: number;
  /** webContents.id of OUR main window (null if it does not exist). */
  trustedId: number | null;
  /** event.senderFrame === event.sender.mainFrame */
  isMainFrame: boolean;
  /** event.senderFrame.url */
  url: string;
}

function stripHashAndQuery(u: URL): string {
  return `${u.protocol}//${u.host}${u.pathname}`;
}

/**
 * Only the top-level frame of our own main window, showing exactly our page, may call
 * the main process. Prefix matching is NOT accepted (e.g. file:///evil/index.html or
 * http://localhost:5173.attacker.tld).
 */
export function isTrustedSender(facts: SenderFacts, expected: ExpectedRenderer): boolean {
  if (facts.trustedId === null || facts.senderId !== facts.trustedId) return false;
  if (!facts.isMainFrame) return false;
  let url: URL;
  try {
    url = new URL(facts.url);
  } catch {
    return false;
  }
  if (expected.kind === 'file') {
    let want: URL;
    try {
      want = new URL(expected.href);
    } catch {
      return false;
    }
    return url.protocol === 'file:' && stripHashAndQuery(url) === stripHashAndQuery(want);
  }
  return url.origin === expected.origin;
}

/**
 * Privilege-sensitive mutations. They are only executed after a NATIVE confirmation
 * dialog shown by the main process — a compromised renderer cannot skip it, and a
 * renderer-supplied "acknowledged" flag is never trusted on its own.
 */
export const SENSITIVE_METHODS: ReadonlySet<IpcMethod> = new Set<IpcMethod>([
  'app.setMode',
  'season.open',
  'season.lock',
  'season.cancel',
  'qp.adjust',
  'tickets.adjust',
  'demo.reset',
  'demo.quickSeason',
  'giveaway.precommit',
  'giveaway.confirmPublications',
  'giveaway.finalize',
]);

/** `config.save` is sensitive only when it turns ON a paid-advantage switch. */
export const CONDITIONALLY_SENSITIVE: ReadonlySet<IpcMethod> = new Set<IpcMethod>(['config.save']);

/**
 * Runs async jobs strictly one after another, in call order. All IPC handlers go
 * through one queue, so a mode switch or demo reset can never interleave with a
 * call that still holds the previous database handle.
 */
export class SerialQueue {
  private tail: Promise<unknown> = Promise.resolve();

  run<T>(job: () => T | Promise<T>): Promise<T> {
    const result = this.tail.then(job, job);
    // Keep the chain alive even if a job fails.
    this.tail = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }
}
