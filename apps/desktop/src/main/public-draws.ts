/**
 * QR-045: automatic publication to the public verification repository
 * (`QUANTUM-RACE-PUBLIC-DRAWS`, owner decision 2026-12-07, ADR-0017 addendum).
 *
 * - The credential is an owner-created **fine-grained** GitHub token limited to
 *   that one repository (Contents: read and write). It is stored only with the
 *   OS credential store (Electron safeStorage); without it, nothing is stored.
 *   It never reaches the renderer, logs, chat or OBS.
 * - Uploads are **create-only** through the Contents API: an existing path is
 *   never overwritten (same bytes = already published, other bytes = conflict).
 *   No force push, no history rewrite, no deletes.
 * - Every upload is read back **without credentials** from the public raw URL at
 *   its commit, and must match byte for byte before it is recorded.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, rmSync, writeFileSync, chmodSync } from 'node:fs';
import { join } from 'node:path';
import { DomainError } from '@quantum-race/shared';
import type { RepoEvidence } from '@quantum-race/giveaway-engine';

export const API = 'https://api.github.com';
export const RAW = 'https://raw.githubusercontent.com';
/** Fine-grained personal access tokens only (classic tokens are account-wide). */
export const TOKEN_RE = /^github_pat_[A-Za-z0-9_]{40,255}$/;
const OWNER_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const REPO_RE = /^[A-Za-z0-9._-]{1,100}$/;
const PATH_RE = /^draws\/\d{4}\/\d{2}\/[A-Za-z0-9._-]{1,120}\/[a-z]+\.(json|txt)$/;
const MAX_FILE = 4 * 1024 * 1024;

export interface PublicRepoConfig {
  owner: string;
  repo: string;
  repoId: number;
  fullName: string;
  branch: string;
  verifiedAt: number;
}

export type Fetch = typeof fetch;

export class PublishError extends DomainError {
  constructor(
    readonly reason:
      | 'token_format'
      | 'not_found'
      | 'private'
      | 'no_write'
      | 'archived'
      | 'identity_changed'
      | 'conflict'
      | 'readback_mismatch'
      | 'network'
      | 'provider',
  ) {
    super('PUBLICATION_FAILED', `public repository: ${reason}`, { reason });
  }
}

const headers = (token?: string): Record<string, string> => ({
  Accept: 'application/vnd.github+json',
  'X-GitHub-Api-Version': '2022-11-28',
  'User-Agent': 'QUANTUM-RACE',
  ...(token ? { Authorization: `Bearer ${token}` } : {}),
});

async function call(
  fetchImpl: Fetch,
  url: string,
  init: RequestInit & { token?: string } = {},
): Promise<Response> {
  const { token, ...rest } = init;
  try {
    return await fetchImpl(url, {
      ...rest,
      redirect: 'error',
      signal: AbortSignal.timeout(15_000),
      headers: { ...headers(token), ...(rest.headers as Record<string, string> | undefined) },
    });
  } catch {
    throw new PublishError('network'); // never echo provider bodies or tokens
  }
}

async function json<T>(r: Response): Promise<T> {
  const text = await r.text();
  if (text.length > MAX_FILE * 2) throw new PublishError('provider');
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

/** Check the destination: public, not archived, writable with this token, same identity. */
export async function verifyDestination(
  owner: string,
  repo: string,
  token: string,
  fetchImpl: Fetch,
  expectId?: number,
): Promise<Omit<PublicRepoConfig, 'verifiedAt'>> {
  if (!TOKEN_RE.test(token)) throw new PublishError('token_format');
  if (!OWNER_RE.test(owner) || !REPO_RE.test(repo)) throw new PublishError('not_found');
  const path = `${API}/repos/${owner}/${repo}`;
  const r = await call(fetchImpl, path, { token });
  if (r.status === 404 || r.status === 403 || r.status === 401) throw new PublishError('not_found');
  if (!r.ok) throw new PublishError('provider');
  const info = await json<RepoInfo>(r);
  if (info.private || (info.visibility && info.visibility !== 'public')) {
    throw new PublishError('private');
  }
  if (info.archived) throw new PublishError('archived');
  if (!info.permissions?.push) throw new PublishError('no_write');
  if (info.full_name.toLowerCase() !== `${owner}/${repo}`.toLowerCase()) {
    throw new PublishError('identity_changed');
  }
  if (expectId !== undefined && info.id !== expectId) throw new PublishError('identity_changed');
  // Really public: readable without any credential.
  const anon = await call(fetchImpl, path);
  if (!anon.ok) throw new PublishError('private');
  return {
    owner,
    repo,
    repoId: info.id,
    fullName: info.full_name,
    branch: info.default_branch,
  };
}

const sha256hex = (b: Buffer) => createHash('sha256').update(b).digest('hex');

async function lastCommitOf(cfg: PublicRepoConfig, token: string, path: string, f: Fetch) {
  const r = await call(
    f,
    `${API}/repos/${cfg.owner}/${cfg.repo}/commits?path=${encodeURIComponent(path)}&sha=${encodeURIComponent(cfg.branch)}&per_page=1`,
    { token },
  );
  if (!r.ok) throw new PublishError('provider');
  const list = await json<Array<{ sha: string; commit: { committer: { date: string } } }>>(r);
  const c = list[0];
  if (!c || !/^[0-9a-f]{40}$/.test(c.sha)) throw new PublishError('provider');
  return { sha: c.sha, date: Date.parse(c.commit.committer.date) };
}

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
  fetchImpl: Fetch,
  now: () => number = Date.now,
  attempt = 0,
): Promise<{ url: string; evidence: RepoEvidence }> {
  if (!PATH_RE.test(path) || bytes.length === 0 || bytes.length > MAX_FILE) {
    throw new PublishError('provider');
  }
  // The destination must still be the verified one (no rename / transfer surprise).
  await verifyDestination(cfg.owner, cfg.repo, token, fetchImpl, cfg.repoId);
  const contents = `${API}/repos/${cfg.owner}/${cfg.repo}/contents/${path}`;
  let commit: { sha: string; date: number } | null;
  const existing = await call(fetchImpl, `${contents}?ref=${encodeURIComponent(cfg.branch)}`, {
    token,
  });
  if (existing.ok) {
    const body = await json<{ content?: string; encoding?: string }>(existing);
    const have =
      body.encoding === 'base64' && body.content
        ? Buffer.from(body.content.replace(/\n/g, ''), 'base64')
        : null;
    if (!have || !have.equals(bytes)) throw new PublishError('conflict');
    commit = await lastCommitOf(cfg, token, path, fetchImpl); // an earlier attempt succeeded
  } else if (existing.status === 404) {
    const put = await call(fetchImpl, contents, {
      token,
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      // No `sha`: GitHub refuses to replace an existing file (create-only).
      body: JSON.stringify({ message, content: bytes.toString('base64'), branch: cfg.branch }),
    });
    if ((put.status === 422 || put.status === 409) && attempt === 0) {
      // Someone (or an earlier timed-out attempt) created it meanwhile: compare once.
      return publishFile(cfg, token, path, bytes, message, fetchImpl, now, 1);
    }
    if (put.status !== 201) throw new PublishError(put.status === 403 ? 'no_write' : 'provider');
    const body = await json<{ commit?: { sha?: string; committer?: { date?: string } } }>(put);
    const sha = body.commit?.sha ?? '';
    if (!/^[0-9a-f]{40}$/.test(sha)) throw new PublishError('provider');
    commit = { sha, date: Date.parse(body.commit?.committer?.date ?? '') };
  } else {
    throw new PublishError(existing.status === 404 ? 'not_found' : 'provider');
  }
  const ackAt = now();
  // Public read-back, no credential, pinned to the commit.
  const rawUrl = `${RAW}/${cfg.owner}/${cfg.repo}/${commit.sha}/${path}`;
  let readBack: Buffer | null = null;
  for (let i = 0; i < 4 && !readBack; i++) {
    const r = await call(fetchImpl, rawUrl, { headers: { Accept: '*/*' } });
    if (r.ok) readBack = Buffer.from(await r.arrayBuffer());
    else if (i < 3) await new Promise((res) => setTimeout(res, 1500));
  }
  if (!readBack || !readBack.equals(bytes)) throw new PublishError('readback_mismatch');
  const readBackAt = now();
  if (!Number.isFinite(commit.date)) throw new PublishError('provider');
  return {
    url: `https://github.com/${cfg.owner}/${cfg.repo}/blob/${commit.sha}/${path}`,
    evidence: {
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
// Owner configuration: destination (plain file) + token (OS credential store)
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
}

export class PublicDrawsRuntime {
  private cfg: PublicRepoConfig | null = null;
  private lastError: string | null = null;

  constructor(
    private readonly dir: string,
    private readonly box: SecretBox,
    private readonly fetchImpl: Fetch = fetch,
  ) {
    try {
      if (existsSync(this.cfgFile) && existsSync(this.keyFile)) {
        this.cfg = JSON.parse(readFileSync(this.cfgFile, 'utf8')) as PublicRepoConfig;
      }
    } catch {
      this.cfg = null;
    }
  }

  private get cfgFile() {
    return join(this.dir, 'public-draws.json');
  }
  private get keyFile() {
    return join(this.dir, 'public-draws.key');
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
    };
  }

  config(): PublicRepoConfig | null {
    return this.cfg;
  }

  private token(): string {
    if (!this.cfg || !existsSync(this.keyFile)) throw new PublishError('not_found');
    return this.box.unseal(readFileSync(this.keyFile, 'utf8'));
  }

  /** Verify and store (token sealed by the OS). Fails closed without secure storage. */
  async configure(
    owner: string,
    repo: string,
    token: string,
    now: number,
  ): Promise<PublicDrawsInfo> {
    if (!this.box.available()) {
      throw new DomainError('SECURE_STORAGE_UNAVAILABLE', 'no OS credential storage');
    }
    const checked = await verifyDestination(owner, repo, token, this.fetchImpl);
    const cfg: PublicRepoConfig = { ...checked, verifiedAt: now };
    writeFileSync(this.keyFile, this.box.seal(token), { mode: 0o600 });
    writeFileSync(this.cfgFile, JSON.stringify(cfg), { mode: 0o600 });
    for (const f of [this.keyFile, this.cfgFile]) {
      try {
        chmodSync(f, 0o600);
      } catch {
        /* not supported everywhere */
      }
    }
    this.cfg = cfg;
    this.lastError = null;
    return this.info();
  }

  async check(now: number): Promise<PublicDrawsInfo> {
    if (!this.cfg) return this.info();
    try {
      await verifyDestination(
        this.cfg.owner,
        this.cfg.repo,
        this.token(),
        this.fetchImpl,
        this.cfg.repoId,
      );
      this.cfg = { ...this.cfg, verifiedAt: now };
      writeFileSync(this.cfgFile, JSON.stringify(this.cfg), { mode: 0o600 });
      this.lastError = null;
    } catch (e) {
      this.lastError = e instanceof PublishError ? e.reason : 'provider';
    }
    return this.info();
  }

  clear(): PublicDrawsInfo {
    rmSync(this.keyFile, { force: true });
    rmSync(this.cfgFile, { force: true });
    this.cfg = null;
    this.lastError = null;
    return this.info();
  }

  async publish(path: string, bytes: Buffer, message: string) {
    if (!this.cfg) throw new PublishError('not_found');
    try {
      const r = await publishFile(this.cfg, this.token(), path, bytes, message, this.fetchImpl);
      this.lastError = null;
      return r;
    } catch (e) {
      this.lastError = e instanceof PublishError ? e.reason : 'provider';
      throw e;
    }
  }
}
