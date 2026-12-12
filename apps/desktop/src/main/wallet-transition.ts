import { createHash, randomUUID } from 'node:crypto';
import { copyFile, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import {
  type Db,
  getEnvironment,
  getLatestConfig,
  getActiveConfig,
  writeAudit,
  verifyAuditChain,
  createBackup,
  inspectBackup,
  openDatabase,
  assertStoredValues,
  assertIntegrity,
  WALLET_ACTIVATION,
  productionWalletSince,
} from '@quantum-race/database';
import { reconcileBalances } from '@quantum-race/quantum-economy';
import {
  getWalletBalance,
  previewCancelledTicketRecovery,
  previewFinalizedTicketSettlement,
  recoverCancelledTicketsToWallet,
  recoverFinalizedSurplusToWallet,
} from '@quantum-race/ticket-engine';
import { DomainError, exactSum } from '@quantum-race/shared';
import { coinInfo } from './coin.js';
import { applyRulesChange } from './services.js';

function verify(db: Db) {
  assertIntegrity(db.$client);
  assertStoredValues(db.$client);
  if (
    db.$client.prepare('PRAGMA foreign_key_check').get() ||
    !verifyAuditChain(db).ok ||
    reconcileBalances(db).length ||
    db.$client
      .prepare(
        'SELECT 1 FROM quantum_balances WHERE giveaway_qp > 9007199254740991 - loyalty_qp LIMIT 1',
      )
      .get()
  )
    throw new DomainError('INTEGRITY_ERROR', 'wallet reconciliation failed');
}

function plan(db: Db, now: number) {
  if (getEnvironment(db) !== 'production')
    throw new DomainError('INVALID_STATE_TRANSITION', 'production profile required');
  if (productionWalletSince(db) !== null) return { state: 'active' as const };
  const client = db.$client;
  if (
    client
      .prepare(
        "SELECT 1 FROM giveaway_seasons WHERE state IN ('DRAFT','OPEN','ENTRIES_LOCKED','DRAW_COMMITTED') LIMIT 1",
      )
      .get()
  )
    return { state: 'season' as const };
  if (
    coinInfo(db)?.state === 'open' ||
    client
      .prepare(
        "SELECT 1 FROM quiz_live_sessions WHERE status IN ('lobby','running','finished') LIMIT 1",
      )
      .get()
  )
    return { state: 'game' as const };
  verify(db);
  // Never infer that a partially populated production ledger is safe to credit.
  if (
    client.prepare('SELECT 1 FROM ticket_wallet_transactions LIMIT 1').get() ||
    client.prepare('SELECT 1 FROM quiz_wallet_rewards LIMIT 1').get() ||
    client
      .prepare(
        `SELECT 1 FROM ticket_transactions t
     LEFT JOIN giveaway_seasons p ON t.reference = 'season:' || p.id
     JOIN giveaway_seasons s ON t.season_id = s.id
     WHERE t.source = 'wallet_participation' OR (t.source='carry_over' AND
     (p.id IS NULL OR t.amount <= 0 OR p.opens_at >= s.opens_at)) LIMIT 1`,
      )
      .get()
  )
    throw new DomainError('INTEGRITY_ERROR', 'unexpected previous wallet or transfer history');
  if (!client.prepare('SELECT 1 FROM reward_rules LIMIT 1').get())
    throw new DomainError('INTEGRITY_ERROR', 'missing reward rules');
  const config = getLatestConfig(db, now);
  if (getActiveConfig(db, now).version !== config.version)
    throw new DomainError('CONFLICT', 'check the system clock');
  const balances = client
    .prepare('SELECT user_id,giveaway_qp,loyalty_qp FROM quantum_balances ORDER BY user_id')
    .all();
  const histories = client.prepare('SELECT id,state FROM giveaway_seasons ORDER BY id').all() as {
    id: number;
    state: string;
  }[];
  const credits = new Map<number, number>();
  const hash = createHash('sha256').update(JSON.stringify([config, balances, histories]));
  let tickets = 0;
  for (const { id, state } of histories) {
    const rows =
      state === 'CANCELLED'
        ? previewCancelledTicketRecovery(db, id)
        : previewFinalizedTicketSettlement(db, id);
    hash.update(JSON.stringify(rows));
    for (const { userId, remaining } of rows) {
      if (!remaining) continue;
      credits.set(userId, exactSum([credits.get(userId) ?? 0, remaining], 'wallet balance'));
      tickets = exactSum([tickets, remaining], 'outstanding tickets');
    }
  }
  const summary = {
    digest: hash.digest('hex'),
    tickets,
    viewers: credits.size,
    seasons: histories.length,
    rate: config.tickets.giveawayQpPerTicket,
  };
  return { state: 'ready' as const, summary, config, histories, credits };
}

export function previewWalletTransition(db: Db, now: number) {
  const result = db.$client.transaction(() => plan(db, now))();
  if (result.state !== 'ready') return { state: result.state };
  return { state: result.state, ...result.summary };
}

function revision(db: Db) {
  return [
    db.$client.pragma('data_version', { simple: true }),
    db.$client.prepare('SELECT total_changes()').pluck().get(),
  ].join(':');
}

// The same transaction first runs against a disposable restored copy. The
// activation record, rules and credits disappear together on any refusal.
function apply(
  db: Db,
  digest: string,
  backup: string,
  sha256: string,
  now: number,
  expectedRevision: string,
) {
  return db.$client
    .transaction(() => {
      if (revision(db) !== expectedRevision)
        throw new DomainError('CONFLICT', 'database changed during backup');
      const result = plan(db, now);
      if (result.state !== 'ready' || result.summary.digest !== digest)
        throw new DomainError('CONFLICT', 'wallet preview changed');
      const { summary, histories, credits, config } = result;
      if (!config.tickets.unifiedQp || config.tickets.loyaltyBonus.enabled) {
        applyRulesChange(
          db,
          {
            ...config,
            tickets: {
              ...config.tickets,
              unifiedQp: true,
              loyaltyBonus: { ...config.tickets.loyaltyBonus, enabled: false },
            },
          },
          config.version,
          now,
        );
      }
      writeAudit(db, {
        action: WALLET_ACTIVATION,
        actor: 'owner',
        targetType: 'wallet',
        targetId: 'production',
        payload: { ...summary, backup, sha256 },
        at: now,
      });
      let actual = 0;
      for (const { id, state } of histories) {
        const recovered =
          state === 'CANCELLED'
            ? recoverCancelledTicketsToWallet(db, id, now)
            : recoverFinalizedSurplusToWallet(db, id, now);
        actual = exactSum([actual, recovered.tickets], 'recovered tickets');
      }
      if (
        actual !== summary.tickets ||
        !getActiveConfig(db, now).tickets.unifiedQp ||
        productionWalletSince(db) !== now
      )
        throw new DomainError('INTEGRITY_ERROR', 'incomplete wallet activation');
      for (const [id, balance] of credits)
        if (getWalletBalance(db, id) !== balance)
          throw new DomainError('INTEGRITY_ERROR', 'wallet balance mismatch');
      verify(db);
      return { ...summary, backup, sha256 };
    })
    .immediate();
}

export async function activateProductionWallet(
  db: Db,
  backupDir: string,
  digest: string,
  clock: () => number = Date.now,
) {
  const now = clock();
  const before = previewWalletTransition(db, now);
  if (before.state !== 'ready' || before.digest !== digest)
    throw new DomainError('CONFLICT', 'wallet preview changed');
  const version = revision(db);
  await mkdir(backupDir, { recursive: true });
  const backup = 'pre-wallet-' + randomUUID() + '.sqlite';
  const path = join(backupDir, backup);
  const info = await createBackup(db, path, 'production');
  const scratch = await mkdtemp(join(backupDir, '.wallet-check-'));
  try {
    const filename = join(scratch, 'restore.sqlite');
    await copyFile(path, filename);
    if ((await inspectBackup(filename, 'production')).sha256 !== info.sha256)
      throw new DomainError('INTEGRITY_ERROR', 'wallet backup copy changed');
    const copy = await openDatabase({ filename, environment: 'production' });
    try {
      apply(copy.db, digest, backup, info.sha256, now, revision(copy.db));
    } finally {
      copy.close();
    }
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
  if ((await inspectBackup(path, 'production')).sha256 !== info.sha256)
    throw new DomainError('INTEGRITY_ERROR', 'wallet backup changed');
  const activatedAt = clock();
  if (activatedAt < now) throw new DomainError('CONFLICT', 'clock moved backwards');
  return apply(db, digest, backup, info.sha256, activatedAt, version);
}
