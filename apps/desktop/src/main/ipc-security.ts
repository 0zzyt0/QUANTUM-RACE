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
  'earning.set',
  'coin.open',
  'coin.cancel',
  'twitch.configure',
  'twitch.start',
  'twitch.disconnect',
  'twitch.reset',
  'season.open',
  'season.lock',
  'season.cancel',
  'qp.adjust',
  'tickets.adjust',
  'wallet.adjust',
  'balances.set',
  'demo.reset',
  'demo.quickSeason',
  'giveaway.precommit',
  'giveaway.confirmPublications',
  'giveaway.finalize',
  'giveaway.cancelScheduled',
  'giveaway.cancelForFailure',
  'giveaway.revealWinner',
  'giveaway.prize',
  'overlay.rotateToken',
  'giveaway.openSimple',
  'giveaway.closeEntries',
  'giveaway.launch',
  // QR-027 / QR-028: tickets for the podium, ending a quiz, imported results.
  'quiz.reward',
  'quiz.abandon',
  'quiz.confirmResults',
]);

/**
 * Methods confirmed with a main-process plan (before → after diff) instead of a
 * fixed message. `config.save` ALWAYS needs it: any rule change can alter the
 * odds of a real-prize giveaway (QR-031).
 */
export const PLANNED_CONFIRMATION: ReadonlySet<IpcMethod> = new Set<IpcMethod>(['config.save']);

/**
 * Runs async jobs strictly one after another, in call order. All IPC handlers go
 * through one queue. DrawScheduler releases it for the network-only wait,
 * then re-enters it and checks the database identity before any further use.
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
