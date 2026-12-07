/** QR-045 test doubles: an in-memory public repository, a fake GitHub API and a fake TSA. */
import { createHash } from 'node:crypto';
import {
  blobUrl,
  parseDer,
  rawUrlOf,
  receiptHash,
  setTestTsaAnchors,
  type RepoEvidence,
} from '@quantum-race/giveaway-engine';
import type { AutopilotDeps } from '../../apps/desktop/src/main/simple-giveaway';
import { TEST_TSA, testResponse, testTimestamp } from './tsa.js';

/** Trust the TEST-ONLY TSA in this test file (Vitest only). */
export const trustTestTsa = () => setTestTsaAnchors([TEST_TSA]);

const sha256 = (b: Buffer) => createHash('sha256').update(b).digest('hex');
export const FULL = '0zzyt0/QUANTUM-RACE-PUBLIC-DRAWS';
/** The destination the fake repository reports (pinned per draw). */
export const DEST = { repoId: 4242, fullName: FULL, branch: 'main' };

/** Direct publisher double for the autopilot (what PublicDrawsRuntime.publish returns). */
export function fakeRepo(
  clock: { t: number },
  o: { stampAt?: () => number; noStamp?: boolean } = {},
) {
  const files = new Map<string, Buffer>();
  const jobs: Array<{ kind: string; deadlineAt: number; pin: unknown }> = [];
  let fail: string | null = null;
  const publishRepo: NonNullable<AutopilotDeps['publishRepo']> = async (job) => {
    jobs.push({ kind: job.kind, deadlineAt: job.deadlineAt, pin: job.pin });
    if (fail) throw Object.assign(new Error(fail), { reason: fail });
    const have = files.get(job.path);
    if (have && !have.equals(job.bytes))
      throw Object.assign(new Error('conflict'), { reason: 'conflict' });
    files.set(job.path, Buffer.from(job.bytes));
    const sha = createHash('sha1').update(job.path).digest('hex');
    const draft: RepoEvidence = {
      repoId: 4242,
      fullName: FULL,
      branch: 'main',
      commitSha: sha,
      sha256: sha256(job.bytes),
      path: job.path,
      providerAt: clock.t,
      ackAt: clock.t,
      readBackAt: clock.t,
      rawUrl: rawUrlOf(FULL, sha, job.path),
      timestamps: [],
    };
    const token = testTimestamp(receiptHash(job.drawId, job.kind, draft), {
      genTimeMs: o.stampAt?.() ?? clock.t,
    });
    return {
      url: blobUrl(FULL, sha, job.path),
      evidence: {
        ...draft,
        timestamps: o.noStamp
          ? []
          : [{ tsaUrl: 'http://tsa.test', token: token.toString('base64') }],
      },
    };
  };
  return {
    files,
    jobs,
    publishRepo,
    failWith: (reason: string | null) => {
      fail = reason;
    },
  };
}

export interface FakeGitHubOptions {
  owner?: string;
  repo?: string;
  id?: number;
  /** Id reported to anonymous requests (default: same). */
  anonId?: number;
  private?: boolean;
  archived?: boolean;
  push?: boolean;
  /** The README write probe answers 403 (token without Contents write). */
  probeForbidden?: boolean;
  /** Other repositories the token can push to (listed by /user/repos). */
  otherWritable?: number;
  defaultBranch?: string;
  /** Raw read-back returns different bytes. */
  corruptRaw?: boolean;
  /** Network failure on every request. */
  offline?: boolean;
  /** The TSA answers with an error. */
  tsaDown?: boolean;
  /** Hook run on every request (e.g. change config mid-flight). */
  onRequest?: (method: string, url: string) => void;
}

/** A tiny fake of the GitHub REST + raw endpoints and a TSA used by public-draws.ts. */
export function fakeGitHub(o: FakeGitHubOptions = {}) {
  const owner = o.owner ?? '0zzyt0';
  const repo = o.repo ?? 'QUANTUM-RACE-PUBLIC-DRAWS';
  const files = new Map<string, { bytes: Buffer; commit: string }>([
    ['README.md', { bytes: Buffer.from('# Public draws\n'), commit: 'f'.repeat(40) }],
  ]);
  const calls: Array<{ method: string; url: string; auth: boolean; sha?: string }> = [];
  let n = 0;
  const res = (status: number, body?: unknown) =>
    new Response(
      body === undefined ? null : typeof body === 'string' ? body : JSON.stringify(body),
      { status },
    );
  const fetchImpl = (async (input: string | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    const h = (init?.headers ?? {}) as Record<string, string>;
    const auth = typeof h.Authorization === 'string';
    calls.push({ method, url, auth });
    o.onRequest?.(method, url);
    if (o.offline) throw new TypeError('fetch failed');
    if (url === 'http://tsa.test') {
      if (o.tsaDown) return res(503);
      const q = parseDer(Buffer.from(init!.body as Uint8Array));
      const hash = Buffer.from(q.children[1]!.children[1]!.value);
      const nonce = BigInt('0x' + q.children[2]!.value.toString('hex'));
      return new Response(
        testResponse(testTimestamp(hash, { genTimeMs: Date.UTC(2024, 1, 1), nonce })),
        {
          status: 200,
        },
      );
    }
    const api = `https://api.github.com/repos/${owner}/${repo}`;
    if (url === api) {
      if (o.private && !auth) return res(404);
      return res(200, {
        id: auth ? (o.id ?? 4242) : (o.anonId ?? o.id ?? 4242),
        full_name: `${owner}/${repo}`,
        private: !!o.private,
        visibility: o.private ? 'private' : 'public',
        archived: !!o.archived,
        default_branch: o.defaultBranch ?? 'main',
        ...(auth ? { permissions: { push: o.push ?? true } } : {}),
      });
    }
    if (url.startsWith('https://api.github.com/user/repos')) {
      return res(
        200,
        [{ id: o.id ?? 4242, permissions: { push: true } }].concat(
          Array.from({ length: o.otherWritable ?? 0 }, (_, i) => ({
            id: 9000 + i,
            permissions: { push: true },
          })),
        ),
      );
    }
    if (url.startsWith(`${api}/contents/`)) {
      const path = decodeURIComponent(url.slice(`${api}/contents/`.length).split('?')[0]!);
      if (method === 'GET') {
        const f = files.get(path);
        if (!f) return res(404);
        return h.Accept === 'application/vnd.github.raw'
          ? new Response(f.bytes, { status: 200 })
          : res(200, { encoding: 'base64', content: f.bytes.toString('base64') });
      }
      if (method === 'PUT') {
        const body = JSON.parse(String(init?.body)) as { content: string; sha?: string };
        calls[calls.length - 1]!.sha = body.sha;
        if (o.probeForbidden || o.push === false)
          return res(403, { message: 'Resource not accessible' });
        if (files.has(path)) {
          // Wrong sha → 409; missing sha → 422 (GitHub never replaces without the right sha).
          return body.sha
            ? res(409, { message: 'does not match' })
            : res(422, { message: "sha wasn't supplied" });
        }
        const commit = createHash('sha1').update(`c${++n}`).digest('hex');
        files.set(path, { bytes: Buffer.from(body.content, 'base64'), commit });
        return res(201, { commit: { sha: commit, committer: { date: '2024-02-01T10:00:00Z' } } });
      }
    }
    if (url.startsWith(`${api}/commits?`)) {
      const path = decodeURIComponent(new URL(url).searchParams.get('path') ?? '');
      const f = files.get(path);
      return f
        ? res(200, [{ sha: f.commit, commit: { committer: { date: '2024-02-01T10:00:00Z' } } }])
        : res(200, []);
    }
    const raw = `https://raw.githubusercontent.com/${owner}/${repo}/`;
    if (url.startsWith(raw)) {
      const rest = url.slice(raw.length);
      const commit = rest.slice(0, 40);
      const path = rest.slice(41);
      const f = files.get(path);
      if (!f || f.commit !== commit) return res(404);
      return new Response(o.corruptRaw ? Buffer.concat([f.bytes, Buffer.from('x')]) : f.bytes, {
        status: 200,
      });
    }
    return res(404);
  }) as typeof fetch;
  return { fetchImpl, files, calls };
}
