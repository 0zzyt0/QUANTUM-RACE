import { createHash } from 'node:crypto';
import { asc, desc } from 'drizzle-orm';
import { DomainError } from '@quantum-race/shared';
import type { Db } from './connection.js';
import { auditLogs } from './schema.js';

export const AUDIT_GENESIS_HASH = '0'.repeat(64);

export interface AuditEntryInput {
  action: string;
  actor: string;
  targetType?: string;
  targetId?: string;
  payload?: Record<string, unknown>;
  at: number;
}

/** Deterministic JSON (sorted keys) so the hash is reproducible. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`;
}

function entryHash(
  prevHash: string,
  e: Omit<AuditEntryInput, 'payload'> & { payloadJson: string },
) {
  const body = canonicalJson({
    action: e.action,
    actor: e.actor,
    at: e.at,
    payload: e.payloadJson,
    prev: prevHash,
    targetId: e.targetId ?? null,
    targetType: e.targetType ?? null,
  });
  return createHash('sha256').update(body).digest('hex');
}

/**
 * Append a hash-chained audit entry. Call INSIDE the same DB transaction as the
 * change it documents so both commit or roll back together.
 */
export function writeAudit(db: Db, input: AuditEntryInput): string {
  const last = db
    .select({ hash: auditLogs.hash })
    .from(auditLogs)
    .orderBy(desc(auditLogs.id))
    .limit(1)
    .get();
  const prevHash = last?.hash ?? AUDIT_GENESIS_HASH;
  const payloadJson = canonicalJson(input.payload ?? {});
  const hash = entryHash(prevHash, { ...input, payloadJson });
  db.insert(auditLogs)
    .values({
      action: input.action,
      actor: input.actor,
      targetType: input.targetType ?? null,
      targetId: input.targetId ?? null,
      payloadJson,
      createdAt: input.at,
      prevHash,
      hash,
    })
    .run();
  return hash;
}

export interface AuditVerification {
  ok: boolean;
  entries: number;
  firstBrokenId: number | null;
}

/** Recompute the whole chain. Detects edits, deletions and reordering. */
export function verifyAuditChain(db: Db): AuditVerification {
  const rows = db.select().from(auditLogs).orderBy(asc(auditLogs.id)).all();
  let prev = AUDIT_GENESIS_HASH;
  for (const r of rows) {
    const expected = entryHash(prev, {
      action: r.action,
      actor: r.actor,
      targetType: r.targetType ?? undefined,
      targetId: r.targetId ?? undefined,
      at: r.createdAt,
      payloadJson: r.payloadJson,
    } as Omit<AuditEntryInput, 'payload'> & { payloadJson: string });
    if (r.prevHash !== prev || r.hash !== expected) {
      return { ok: false, entries: rows.length, firstBrokenId: r.id };
    }
    prev = r.hash;
  }
  return { ok: true, entries: rows.length, firstBrokenId: null };
}

export function requireReason(reason: string | undefined | null): string {
  const r = (reason ?? '').trim();
  if (r.length < 3) {
    throw new DomainError('AUDIT_REASON_REQUIRED', 'Manual adjustments require an audit reason');
  }
  return r;
}
