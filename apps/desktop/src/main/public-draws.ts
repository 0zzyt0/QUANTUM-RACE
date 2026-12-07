/**
 * QR-045: automatic publication to the public verification repository
 * (`QUANTUM-RACE-PUBLIC-DRAWS`, owner decision 2026-12-07, ADR-0017 addendum),
 * hardened by the ChatGPT review (G1–G7).
 *
 * - The credential is an owner-created **fine-grained** GitHub token limited to
 *   that one repository (Contents: read and write). It is stored only sealed by
 *   the OS credential store (Electron safeStorage), together with the
 *   destination in ONE file written atomically; without secure storage nothing
 *   is stored, and nothing is unsealed. It never reaches the renderer (except
 *   the owner typing it once), logs, chat or OBS.
 * - Uploads are **create-only** through the Contents API: an existing path is
 *   never overwritten (same bytes = already published, other bytes = conflict).
 *   No force push, no history rewrite, no deletes.
 * - Every external write is fenced: the caller's guard (same database, same
 *   draw, same file still due) and this runtime's configuration generation are
 *   checked before the PUT and after every await, and no write starts after
 *   the deadline. A write already in flight cannot be undone: if a fence trips
 *   after it, nothing is recorded and the next pass reconciles (same bytes).
 * - Every upload is read back **without credentials** from the public raw URL
 *   at its commit and must match byte for byte.
 * - The publication receipt (draw, file, repository id, commit, path, SHA-256)
 *   is timestamped by independent public TSAs (RFC 3161, review G1).
 */
import { createHash, randomBytes } from 'node:crypto';
import { chmodSync, existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { DomainError } from '@quantum-race/shared';
import {
  DEFAULT_TSA_URLS,
  activeTsaAnchors,
  blobUrl,
  rawUrlOf,
  receiptHash,
  timestampRequest,
  tokenFromResponse,
  verifyTimestampToken,
  type RepoEvidence,
  type RepoKind,
  type RepoTimestamp,
} from '@quantum-race/giveaway-engine';

export const API = 'https://api.github.com';
export const RAW = 'https://raw.githubusercontent.com';
/** Fine-grained personal access tokens only (classic tokens are account-wide). */
export const TOKEN_RE = /^github_pat_[A-Za-z0-9_]{40,255}$/;
const OWNER_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const REPO_RE = /^[A-Za-z0-9._-]{1,100}$/;
const PATH_RE = /^draws\/\d{4}\/\d{2}\/[A-Za-z0-9._-]{1,120}\/[a-z]+\.(json|txt)$/;
/** Largest record we publish (well under the Contents API limits). */
export const MAX_FILE = 1024 * 1024;
const MAX_JSON = 256 * 1024;
const MAX_TSR = 64 * 1024;
/** No write starts this close to a deadline (time left for read-back + TSA). */
export const DEADLINE_MARGIN_MS = 30_000;
/** Whole operation (one file) never takes longer than this. */
const OP_TIMEOUT_MS = 120_000;

export interface PublicRepoConfig {
  owner: string;
  repo: string;
  repoId: number;
  fullName: string;
  branch: string;
  verifiedAt: number;
}

export type Fetch = typeof fetch;

export type PublishReason =
  | 'token_format'
  | 'not_found'
  | 'private'
  | 'no_write'
  | 'archived'
  | 'identity_changed'
  | 'branch_changed'
  | 'destination_changed'
  | 'conflict'
  | 'readback_mismatch'
  | 'timestamp'
  | 'deadline'
  | 'fenced'
  | 'too_large'
  | 'network'
  | 'provider';

export class PublishError extends DomainError {
  constructor(readonly reason: PublishReason) {
    super('PUBLICATION_FAILED', `public repository: ${reason}`, { reason });
  }
}

/** Per-operation context: clock, deadline and the caller's fence. */
export interface OpContext {
  fetchImpl: Fetch;
  now: () => number;
  /** No write may start after `deadlineAt - DEADLINE_MARGIN_MS` (Infinity = none). */
  deadlineAt: number;
  /** Throws if the operation must stop (database/draw/config changed). */
  guard: () => void;
}

const headers = (token?: string): Record<string, string> => ({
  Accept: 'application/vnd.github+json',
  'X-GitHub-Api-Version': '2022-11-28',
  'User-Agent': 'QUANTUM-RACE',
  ...(token ? { Authorization: `Bearer ${token}` } : {}),
});

async function call(
  ctx: OpContext,
  url: string,
  init: RequestInit & { token?: string } = {},
): Promise<Response> {
  ctx.guard();
  const { token, ...rest } = init;
  const opLeft = Number.isFinite(ctx.deadlineAt) ? ctx.deadlineAt - ctx.now() : 15_000;
  const timeout = Math.max(1, Math.min(15_000, opLeft));
  let r: Response;
  try {
    r = await ctx.fetchImpl(url, {
      ...rest,
      redirect: 'error',
      signal: AbortSignal.timeout(timeout),
      headers: { ...headers(token), ...(rest.headers as Record<string, string> | undefined) },
    });
  } catch {
    throw new PublishError('network'); // never echo provider bodies or tokens
  }
  ctx.guard();
  return r;
}

/** Read at most `max` bytes of a body, without allocating more (review G6). */
export async function readBounded(r: Response, max: number): Promise<Buffer> {
  const declared = Number(r.headers.get('content-length') ?? NaN);
  if (Number.isFinite(declared) && declared > max) throw new PublishError('too_large');
  if (!r.body) return Buffer.alloc(0);
  const reader = r.body.getReader();
  const parts: Buffer[] = [];
  let n = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    n += value.byteLength;
    if (n > max) {
      await reader.cancel().catch(() => undefined);
      throw new PublishError('too_large');
    }
    parts.push(Buffer.from(value));
  }
  return Buffer.concat(parts);
}

async function json<T>(r: Response): Promise<T> {
  const text = (await readBounded(r, MAX_JSON)).toString('utf8');
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new PublishError('provider');
  }
}

interface RepoInfo {
  id: number;
  full_name: string;
  private: boolean;
  visibility?: string;
  archived: boolean;
  default_branch: string;
  permissions?: { push?: boolean };
}

const NO_FENCE: Omit<OpContext, 'fetchImpl'> = {
  now: Date.now,
  deadlineAt: Infinity,
  guard: () => undefined,
};

/**
 * Check the destination: public (also when asked anonymously, same id/name),
 * not archived, writable with this token, same identity and branch.
 */
export async function verifyDestination(
  owner: string,
  repo: string,
  token: string,
  fetchOrCtx: Fetch | OpContext,
  expect?: { repoId: number; branch?: string },
): Promise<Omit<PublicRepoConfig, 'verifiedAt'>> {
  const ctx: OpContext =
    typeof fetchOrCtx === 'function' ? { fetchImpl: fetchOrCtx, ...NO_FENCE } : fetchOrCtx;
  if (!TOKEN_RE.test(token)) throw new PublishError('token_format');
  if (!OWNER_RE.test(owner) || !REPO_RE.test(repo)) throw new PublishError('not_found');
  const path = `${API}/repos/${owner}/${repo}`;
  const r = await call(ctx, path, { token });
  if (r.status === 404 || r.status === 403 || r.status === 401) throw new PublishError('not_found');
  if (!r.ok) throw new PublishError('provider');
  const info = await json<RepoInfo>(r);
  if (info.private || (info.visibility && info.visibility !== 'public')) {
    throw new PublishError('private');
  }
  if (info.archived) throw new PublishError('archived');
  if (!info.permissions?.push) throw new PublishError('no_write');
  if (
    !Number.isSafeInteger(info.id) ||
    info.full_name.toLowerCase() !== `${owner}/${repo}`.toLowerCase()
  ) {
    throw new PublishError('identity_changed');
  }
  if (expect && info.id !== expect.repoId) throw new PublishError('identity_changed');
  if (expect?.branch && info.default_branch !== expect.branch) {
    throw new PublishError('branch_changed');
  }
  // Really public: the SAME repository is readable without any credential.
  const anon = await call(ctx, path);
  if (!anon.ok) throw new PublishError('private');
  const pub = await json<RepoInfo>(anon);
  if (pub.id !== info.id || pub.full_name !== info.full_name || pub.private) {
    throw new PublishError('identity_changed');
  }
  return {
    owner,
    repo,
    repoId: info.id,
    fullName: info.full_name,
    branch: info.default_branch,
  };
}

/**
 * Real write-permission probe without side effects (review G6): a PUT of the
 * README with its own bytes and a wrong `sha`. GitHub checks the token's
 * permission first (403/404 without Contents write) and then refuses the stale
 * sha (409/422). Nothing can change: same bytes, impossible sha.
 * Returns 'skipped' when there is no README to probe.
 */
export async function probeWrite(
  cfg: Pick<PublicRepoConfig, 'owner' | 'repo' | 'branch'>,
  token: string,
  ctx: OpContext,
): Promise<'ok' | 'skipped'> {
  const url = `${API}/repos/${cfg.owner}/${cfg.repo}/contents/README.md`;
  const get = await call(ctx, `${url}?ref=${encodeURIComponent(cfg.branch)}`, {
    token,
    headers: { Accept: 'application/vnd.github.raw' },
  });
  if (get.status === 404) return 'skipped';
  if (!get.ok) throw new PublishError('provider');
  const bytes = await readBounded(get, MAX_FILE);
  const put = await call(ctx, url, {
    token,
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      message: 'QUANTUM RACE permission check (never applied)',
      content: bytes.toString('base64'),
      sha: '0'.repeat(40),
      branch: cfg.branch,
    }),
  });
  if (put.status === 409 || put.status === 422) return 'ok';
  if (put.status === 403 || put.status === 404 || put.status === 401) {
    throw new PublishError('no_write');
  }
  throw new PublishError('provider');
}

/**
 * Advisory scope check: other repositories this token can push to. A token
 * limited to the one repository lists none. (GitHub's listing semantics for
 * fine-grained tokens are documented as best effort: warning, not proof.)
 */
export async function otherWritableRepos(
  repoId: number,
  token: string,
  ctx: OpContext,
): Promise<number> {
  const r = await call(ctx, `${API}/user/repos?per_page=100`, { token });
  if (!r.ok) return 0;
  const list = await json<Array<{ id: number; permissions?: { push?: boolean } }>>(r);
  return Array.isArray(list)
    ? list.filter((x) => x.id !== repoId && x.permissions?.push).length
    : 0;
}

const sha256hex = (b: Buffer) => createHash('sha256').update(b).digest('hex');

async function lastCommitOf(cfg: PublicRepoConfig, token: string, path: string, ctx: OpContext) {
  const r = await call(
    ctx,
    `${API}/repos/${cfg.owner}/${cfg.repo}/commits?path=${encodeURIComponent(path)}&sha=${encodeURIComponent(cfg.branch)}&per_page=1`,
    { token },
  );
  if (!r.ok) throw new PublishError('provider');
  const list = await json<Array<{ sha: string; commit: { committer: { date: string } } }>>(r);
  const c = Array.isArray(list) ? list[0] : undefined;
  if (!c || !/^[0-9a-f]{40}$/.test(c.sha)) throw new PublishError('provider');
  return { sha: c.sha, date: Date.parse(c.commit.committer.date) };
}

const writeAllowed = (ctx: OpContext) => {
  if (!(ctx.now() < ctx.deadlineAt - DEADLINE_MARGIN_MS)) throw new PublishError('deadline');
};

/** Evidence without the timestamps (added by the caller over the receipt). */
export type FileEvidence = Omit<RepoEvidence, 'timestamps'>;

/**
 * Publish `bytes` at `path` (create-only), read it back publicly at its commit,
 * and return the commit-addressed URL with its evidence.
 */
export async function publishFile(
  cfg: PublicRepoConfig,
  token: string,
  path: string,
  bytes: Buffer,
  message: string,
  fetchOrCtx: Fetch | OpContext,
  now?: () => number,
): Promise<{ url: string; evidence: FileEvidence }> {
  const ctx: OpContext =
    typeof fetchOrCtx === 'function'
      ? { fetchImpl: fetchOrCtx, ...NO_FENCE, now: now ?? Date.now }
      : fetchOrCtx;
  if (!PATH_RE.test(path) || bytes.length === 0) throw new PublishError('provider');
  if (bytes.length > MAX_FILE) throw new PublishError('too_large');
  // The destination must still be the verified one (no rename / transfer / branch surprise).
  await verifyDestination(cfg.owner, cfg.repo, token, ctx, {
    repoId: cfg.repoId,
    branch: cfg.branch,
  });
  const contents = `${API}/repos/${cfg.owner}/${cfg.repo}/contents/${path}`;
  let commit: { sha: string; date: number } | null = null;
  for (let attempt = 0; attempt < 2 && !commit; attempt++) {
    // Raw media type: exact bytes, also for files above the JSON content limit.
    const existing = await call(ctx, `${contents}?ref=${encodeURIComponent(cfg.branch)}`, {
      token,
      headers: { Accept: 'application/vnd.github.raw' },
    });
    if (existing.ok) {
      const have = await readBounded(existing, MAX_FILE);
      if (!have.equals(bytes)) throw new PublishError('conflict');
      commit = await lastCommitOf(cfg, token, path, ctx); // an earlier attempt succeeded
      break;
    }
    if (existing.status !== 404) throw new PublishError('provider');
    writeAllowed(ctx);
    ctx.guard();
    const put = await call(ctx, contents, {
      token,
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      // No `sha`: GitHub refuses to replace an existing file (create-only).
      body: JSON.stringify({ message, content: bytes.toString('base64'), branch: cfg.branch }),
    });
    if (put.status === 422 || put.status === 409) continue; // created meanwhile: compare once
    if (put.status !== 201) throw new PublishError(put.status === 403 ? 'no_write' : 'provider');
    const body = await json<{ commit?: { sha?: string; committer?: { date?: string } } }>(put);
    const sha = body.commit?.sha ?? '';
    if (!/^[0-9a-f]{40}$/.test(sha)) throw new PublishError('provider');
    commit = { sha, date: Date.parse(body.commit?.committer?.date ?? '') };
  }
  if (!commit) throw new PublishError('conflict');
  const ackAt = ctx.now();
  // Public read-back, no credential, pinned to the commit.
  const rawUrl = rawUrlOf(cfg.fullName, commit.sha, path);
  let readBack: Buffer | null = null;
  for (let i = 0; i < 4 && !readBack; i++) {
    const r = await call(ctx, rawUrl, { headers: { Accept: '*/*' } });
    if (r.ok) readBack = await readBounded(r, MAX_FILE);
    else if (i < 3) await new Promise((res) => setTimeout(res, 1500));
  }
  if (!readBack || !readBack.equals(bytes)) throw new PublishError('readback_mismatch');
  const readBackAt = ctx.now();
  if (!Number.isSafeInteger(commit.date) || commit.date <= 0) throw new PublishError('provider');
  return {
    url: blobUrl(cfg.fullName, commit.sha, path),
    evidence: {
      repoId: cfg.repoId,
      fullName: cfg.fullName,
      branch: cfg.branch,
      commitSha: commit.sha,
      sha256: sha256hex(readBack),
      path,
      providerAt: commit.date,
      ackAt,
      readBackAt,
      rawUrl,
    },
  };
}

/**
 * RFC 3161 timestamps over `hash` from independent public TSAs (review G1).
 * Each token is verified (pinned roots, imprint, nonce) before it is kept.
 */
export async function requestTimestamps(
  hash: Buffer,
  ctx: OpContext,
  urls: readonly string[] = DEFAULT_TSA_URLS,
  want = 2,
): Promise<RepoTimestamp[]> {
  const out: RepoTimestamp[] = [];
  for (const tsaUrl of urls) {
    if (out.length >= want) break;
    if (Number.isFinite(ctx.deadlineAt) && ctx.now() >= ctx.deadlineAt) break;
    try {
      const nonce = BigInt('0x' + randomBytes(8).toString('hex'));
      const r = await call(ctx, tsaUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/timestamp-query', Accept: '*/*' },
        body: new Uint8Array(timestampRequest(hash, nonce)),
      });
      if (!r.ok) continue;
      const token = tokenFromResponse(await readBounded(r, MAX_TSR));
      const v = verifyTimestampToken(token, hash, activeTsaAnchors());
      if (v.nonce !== nonce.toString(16)) continue;
      out.push({ tsaUrl, token: token.toString('base64') });
    } catch (e) {
      if (e instanceof PublishError && e.reason === 'fenced') throw e;
      // try the next TSA
    }
  }
  return out;
}

/** Public folder link (for chat), pinned to a commit. */
export function folderUrl(
  cfg: Pick<PublicRepoConfig, 'owner' | 'repo'>,
  commitSha: string,
  path: string,
) {
  const folder = path.slice(0, path.lastIndexOf('/'));
  return `https://github.com/${cfg.owner}/${cfg.repo}/tree/${commitSha}/${folder}`;
}

// ---------------------------------------------------------------------------
// Owner configuration: destination + sealed token, one file, written atomically
// ---------------------------------------------------------------------------

export interface SecretBox {
  available(): boolean;
  seal(plain: string): string;
  unseal(sealed: string): string;
}

export interface PublicDrawsInfo {
  configured: boolean;
  owner: string | null;
  repo: string | null;
  fullName: string | null;
  verifiedAt: number | null;
  secureStorage: boolean;
  lastError: string | null;
  /** Real write probe result at the last configure/check. */
  writeProbe: 'ok' | 'skipped' | null;
  /** Other repositories this token can push to (advisory; 0 expected). */
  otherWritable: number | null;
}

const ConfigSchema = z
  .object({
    owner: z.string().regex(OWNER_RE),
    repo: z.string().regex(REPO_RE),
    repoId: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
    fullName: z.string().min(3).max(140),
    branch: z.string().regex(/^[A-Za-z0-9._/-]{1,100}$/),
    verifiedAt: z.number().int().nonnegative(),
  })
  .strict();
const StoreSchema = z
  .object({ v: z.literal(2), cfg: ConfigSchema, sealed: z.string().min(1).max(20_000) })
  .strict();

/** A job from the autopilot: one file of one draw, with its deadline and pin. */
export interface PublishJob {
  drawId: string;
  kind: RepoKind;
  path: string;
  bytes: Buffer;
  message: string;
  /** Absolute deadline (Infinity for records after the reveal/cancellation). */
  deadlineAt: number;
  /** Destination already used by this draw (all its files go to one place). */
  pin: { repoId: number; fullName: string; branch: string } | null;
  /** Timestamps are mandatory for the deadlined files. */
  timestampsRequired: boolean;
}

export class PublicDrawsRuntime {
  private cfg: PublicRepoConfig | null = null;
  private sealed: string | null = null;
  private lastError: string | null = null;
  private probe: 'ok' | 'skipped' | null = null;
  private others: number | null = null;
  /** Bumped on every configuration change: in-flight work stops (review G3). */
  private generation = 0;

  constructor(
    private readonly dir: string,
    private readonly box: SecretBox,
    private readonly fetchImpl: Fetch = fetch,
    private readonly tsaUrls: readonly string[] = DEFAULT_TSA_URLS,
    private readonly now: () => number = Date.now,
  ) {
    this.load();
  }

  private get file() {
    return join(this.dir, 'public-draws.json');
  }
  private get legacyKey() {
    return join(this.dir, 'public-draws.key');
  }

  private load() {
    try {
      if (!existsSync(this.file)) return;
      const raw = JSON.parse(readFileSync(this.file, 'utf8')) as unknown;
      const parsed = StoreSchema.safeParse(raw);
      if (parsed.success) {
        this.cfg = parsed.data.cfg;
        this.sealed = parsed.data.sealed;
        return;
      }
      // First QR-045 build: two files (config + sealed key) → migrate.
      const legacy = ConfigSchema.safeParse(raw);
      if (legacy.success && existsSync(this.legacyKey)) {
        this.cfg = legacy.data;
        this.sealed = readFileSync(this.legacyKey, 'utf8').trim();
        this.save();
        rmSync(this.legacyKey, { force: true });
      }
    } catch {
      this.cfg = null;
      this.sealed = null;
    }
  }

  /** Atomic: one file with destination and sealed token, renamed into place. */
  private save() {
    if (!this.cfg || !this.sealed) return;
    const tmp = `${this.file}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify({ v: 2, cfg: this.cfg, sealed: this.sealed }), {
      mode: 0o600,
    });
    try {
      chmodSync(tmp, 0o600);
    } catch {
      /* not supported everywhere */
    }
    renameSync(tmp, this.file);
  }

  info(): PublicDrawsInfo {
    return {
      configured: this.cfg !== null,
      owner: this.cfg?.owner ?? null,
      repo: this.cfg?.repo ?? null,
      fullName: this.cfg?.fullName ?? null,
      verifiedAt: this.cfg?.verifiedAt ?? null,
      secureStorage: this.box.available(),
      lastError: this.lastError,
      writeProbe: this.probe,
      otherWritable: this.others,
    };
  }

  config(): PublicRepoConfig | null {
    return this.cfg;
  }

  private token(): string {
    if (!this.cfg || !this.sealed) throw new PublishError('not_found');
    // Never unseal without the OS store (e.g. Linux fell back to basic_text).
    if (!this.box.available()) {
      throw new DomainError('SECURE_STORAGE_UNAVAILABLE', 'no OS credential storage');
    }
    return this.box.unseal(this.sealed);
  }

  private ctx(gen: number, guard: () => void = () => undefined, deadlineAt = Infinity): OpContext {
    const started = this.now();
    return {
      fetchImpl: this.fetchImpl,
      now: this.now,
      deadlineAt: Math.min(deadlineAt, started + OP_TIMEOUT_MS + DEADLINE_MARGIN_MS),
      guard: () => {
        if (gen !== this.generation) throw new PublishError('fenced');
        guard();
      },
    };
  }

  /** Verify (identity, public, real write probe) and store. Fails closed without secure storage. */
  async configure(
    owner: string,
    repo: string,
    token: string,
    now: number,
  ): Promise<PublicDrawsInfo> {
    if (!this.box.available()) {
      throw new DomainError('SECURE_STORAGE_UNAVAILABLE', 'no OS credential storage');
    }
    const gen = ++this.generation; // stop any in-flight publication
    const ctx = this.ctx(gen);
    const checked = await verifyDestination(owner, repo, token, ctx);
    const probe = await probeWrite(checked, token, ctx);
    const others = await otherWritableRepos(checked.repoId, token, ctx);
    const sealed = this.box.seal(token);
    // Seal must round-trip before anything is written.
    if (this.box.unseal(sealed) !== token) {
      throw new DomainError('SECURE_STORAGE_UNAVAILABLE', 'credential storage did not round-trip');
    }
    if (gen !== this.generation) throw new PublishError('fenced');
    this.cfg = { ...checked, verifiedAt: now };
    this.sealed = sealed;
    this.save();
    this.generation++;
    this.probe = probe;
    this.others = others;
    this.lastError = null;
    return this.info();
  }

  async check(now: number): Promise<PublicDrawsInfo> {
    if (!this.cfg) return this.info();
    const gen = this.generation;
    try {
      const ctx = this.ctx(gen);
      const token = this.token();
      await verifyDestination(this.cfg.owner, this.cfg.repo, token, ctx, {
        repoId: this.cfg.repoId,
        branch: this.cfg.branch,
      });
      this.probe = await probeWrite(this.cfg, token, ctx);
      this.others = await otherWritableRepos(this.cfg.repoId, token, ctx);
      if (gen !== this.generation) throw new PublishError('fenced');
      this.cfg = { ...this.cfg, verifiedAt: now };
      this.save();
      this.lastError = null;
    } catch (e) {
      this.lastError =
        e instanceof PublishError
          ? e.reason
          : isCode(e, 'SECURE_STORAGE_UNAVAILABLE')
            ? 'secure_storage'
            : 'provider';
    }
    return this.info();
  }

  clear(): PublicDrawsInfo {
    this.generation++;
    rmSync(this.file, { force: true });
    rmSync(this.legacyKey, { force: true });
    this.cfg = null;
    this.sealed = null;
    this.lastError = null;
    this.probe = null;
    this.others = null;
    return this.info();
  }

  /**
   * Publish one file of a draw and timestamp its receipt. `guard` is the
   * caller's fence (database, draw and file still due); the configuration
   * generation is fenced here.
   */
  async publish(
    job: PublishJob,
    guard: () => void,
  ): Promise<{ url: string; evidence: RepoEvidence }> {
    const cfg = this.cfg;
    if (!cfg) throw new PublishError('not_found');
    if (
      job.pin &&
      (job.pin.repoId !== cfg.repoId ||
        job.pin.branch !== cfg.branch ||
        job.pin.fullName !== cfg.fullName)
    ) {
      // A draw never splits its files across destinations (review G3).
      this.lastError = 'destination_changed';
      throw new PublishError('destination_changed');
    }
    const ctx = this.ctx(this.generation, guard, job.deadlineAt);
    try {
      const token = this.token();
      const file = await publishFile(cfg, token, job.path, job.bytes, job.message, ctx);
      const draft: RepoEvidence = { ...file.evidence, timestamps: [] };
      const stampCtx: OpContext = { ...ctx, deadlineAt: job.deadlineAt };
      const timestamps = await requestTimestamps(
        receiptHash(job.drawId, job.kind, draft),
        stampCtx,
        this.tsaUrls,
      );
      if (job.timestampsRequired && timestamps.length === 0) throw new PublishError('timestamp');
      ctx.guard();
      this.lastError = null;
      return { url: file.url, evidence: { ...draft, timestamps } };
    } catch (e) {
      this.lastError = e instanceof PublishError ? e.reason : 'provider';
      throw e;
    }
  }
}

const isCode = (e: unknown, code: string) =>
  typeof e === 'object' && e !== null && (e as { code?: string }).code === code;
