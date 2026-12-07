/** QR-045 test doubles: an in-memory public repository and a fake GitHub API. */
import { createHash } from 'node:crypto';
import type { AutopilotDeps } from '../../apps/desktop/src/main/simple-giveaway';

const sha256 = (b: Buffer) => createHash('sha256').update(b).digest('hex');

/** Direct publisher double for the autopilot (what PublicDrawsRuntime.publish returns). */
export function fakeRepo(clock: { t: number }) {
  const files = new Map<string, Buffer>();
  let fail: string | null = null;
  const publishRepo: NonNullable<AutopilotDeps['publishRepo']> = async (path, bytes) => {
    if (fail) throw Object.assign(new Error(fail), { reason: fail });
    const have = files.get(path);
    if (have && !have.equals(bytes))
      throw Object.assign(new Error('conflict'), { reason: 'conflict' });
    files.set(path, Buffer.from(bytes));
    const sha = createHash('sha1').update(path).digest('hex');
    return {
      url: `https://github.com/0zzyt0/QUANTUM-RACE-PUBLIC-DRAWS/blob/${sha}/${path}`,
      evidence: {
        commitSha: sha,
        sha256: sha256(bytes),
        path,
        providerAt: clock.t,
        ackAt: clock.t,
        readBackAt: clock.t,
        rawUrl: `https://raw.githubusercontent.com/0zzyt0/QUANTUM-RACE-PUBLIC-DRAWS/${sha}/${path}`,
      },
    };
  };
  return {
    files,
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
  private?: boolean;
  archived?: boolean;
  push?: boolean;
  /** Raw read-back returns different bytes. */
  corruptRaw?: boolean;
  /** Network failure on every request. */
  offline?: boolean;
}

/** A tiny fake of the GitHub REST + raw endpoints used by public-draws.ts. */
export function fakeGitHub(o: FakeGitHubOptions = {}) {
  const owner = o.owner ?? '0zzyt0';
  const repo = o.repo ?? 'QUANTUM-RACE-PUBLIC-DRAWS';
  const files = new Map<string, { bytes: Buffer; commit: string }>();
  const calls: Array<{ method: string; url: string; auth: boolean }> = [];
  let n = 0;
  const res = (status: number, body?: unknown) =>
    new Response(
      body === undefined ? null : typeof body === 'string' ? body : JSON.stringify(body),
      {
        status,
      },
    );
  const fetchImpl = (async (input: string | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    const h = (init?.headers ?? {}) as Record<string, string>;
    const auth = typeof h.Authorization === 'string';
    calls.push({ method, url, auth });
    if (o.offline) throw new TypeError('fetch failed');
    const api = `https://api.github.com/repos/${owner}/${repo}`;
    if (url === api) {
      if (o.private && !auth) return res(404);
      return res(200, {
        id: o.id ?? 4242,
        full_name: `${owner}/${repo}`,
        private: !!o.private,
        visibility: o.private ? 'private' : 'public',
        archived: !!o.archived,
        default_branch: 'main',
        permissions: { push: o.push ?? true },
      });
    }
    if (url.startsWith(`${api}/contents/`)) {
      const path = decodeURIComponent(url.slice(`${api}/contents/`.length).split('?')[0]!);
      if (method === 'GET') {
        const f = files.get(path);
        return f ? res(200, { encoding: 'base64', content: f.bytes.toString('base64') }) : res(404);
      }
      if (method === 'PUT') {
        if (files.has(path)) return res(422, { message: "sha wasn't supplied" });
        const body = JSON.parse(String(init?.body)) as { content: string };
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
