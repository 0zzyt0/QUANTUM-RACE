// Independent QR-006 implementation: Web Crypto, no engine or database imports.
const CHAIN = '52db9ba70e0cc0f6eaf7803dd07447a1f5477735fd3f661792ba94600c84e971';
const GENESIS = 1692803367000n;
const U64 = (1n << 64n) - 1n;
const MAX_TOTAL = (1n << 63n) - 1n;
export const MAX_BYTES = 2_000_000;
const enc = new TextEncoder();
type Bytes = Uint8Array<ArrayBuffer>;
type Row = { name: string; weight: string };

function requireThat(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

// This envelope contains only objects, arrays and strings. Parse it without
// JSON.parse's silent duplicate-key overwrite, including escaped duplicate keys.
function parseStrict(text: string): unknown {
  requireThat(text.length <= MAX_BYTES && enc.encode(text).length <= MAX_BYTES, 'File too large');
  let i = 0;
  const ws = () => {
    while (i < text.length && /[ \t\r\n]/.test(text[i]!)) i++;
  };
  function string(): string {
    ws();
    requireThat(text[i] === '"', 'Expected JSON string');
    const start = i++;
    while (i < text.length) {
      const ch = text[i++];
      if (ch === '\\') {
        i++;
      } else if (ch === '"') {
        return JSON.parse(text.slice(start, i)) as string;
      }
    }
    throw new Error('Unterminated JSON string');
  }
  function value(depth: number): unknown {
    requireThat(depth <= 8, 'JSON nesting limit');
    ws();
    if (text[i] === '"') return string();
    if (text[i] === '{') {
      i++;
      const obj: Record<string, unknown> = Object.create(null);
      ws();
      if (text[i] === '}') {
        i++;
        return obj;
      }
      while (true) {
        const key = string();
        requireThat(!Object.hasOwn(obj, key), 'Duplicate JSON key');
        ws();
        requireThat(text[i++] === ':', 'Expected colon');
        obj[key] = value(depth + 1);
        ws();
        const ch = text[i++];
        if (ch === '}') return obj;
        requireThat(ch === ',', 'Expected object separator');
      }
    }
    if (text[i] === '[') {
      i++;
      const arr: unknown[] = [];
      ws();
      if (text[i] === ']') {
        i++;
        return arr;
      }
      while (true) {
        requireThat(arr.length < 20000, 'Too many entries');
        arr.push(value(depth + 1));
        ws();
        const ch = text[i++];
        if (ch === ']') return arr;
        requireThat(ch === ',', 'Expected array separator');
      }
    }
    throw new Error('Unexpected JSON token (v2 uses strings for all scalar values)');
  }
  const result = value(0);
  ws();
  requireThat(i === text.length, 'Trailing JSON content');
  return result;
}

function object(value: unknown, keys: string[]): Record<string, unknown> {
  const isObject = value !== null && typeof value === 'object' && !Array.isArray(value);
  requireThat(isObject, 'Expected object');
  const obj = value as Record<string, unknown>;
  requireThat(
    Object.keys(obj).length === keys.length && keys.every((k) => Object.hasOwn(obj, k)),
    'Missing or unexpected fields',
  );
  return obj;
}

function string(value: unknown): string {
  requireThat(typeof value === 'string', 'Expected string');
  return value;
}

function integer(value: unknown, max = U64): bigint {
  const s = string(value);
  requireThat(s.length <= 20 && /^(0|[1-9][0-9]*)$/.test(s) && !/\s/.test(s), 'Invalid decimal');
  const n = BigInt(s);
  requireThat(n <= max, 'Integer out of range');
  return n;
}

export function bytes(value: unknown, length: number): Bytes {
  const s = string(value);
  requireThat(s.length === length * 2 && !/[^0-9a-f]/.test(s), 'Invalid hex');
  return Uint8Array.from({ length }, (_, i) => parseInt(s.slice(i * 2, i * 2 + 2), 16));
}

export function hex(value: Uint8Array): string {
  return Array.from(value, (n) => n.toString(16).padStart(2, '0')).join('');
}

function concat(parts: Bytes[]): Bytes {
  const data = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let offset = 0;
  for (const part of parts) {
    data.set(part, offset);
    offset += part.length;
  }
  return data;
}

export function u64(value: bigint): Bytes {
  requireThat(value >= 0n && value <= U64, 'Invalid uint64');
  const buffer = new Uint8Array(8);
  new DataView(buffer.buffer).setBigUint64(0, value);
  return buffer;
}

export async function digest(data: Bytes): Promise<Bytes> {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', data));
}

export function expectedRound(cutoff: bigint, scheduled: bigint): bigint {
  requireThat(cutoff >= GENESIS && scheduled >= cutoff, 'Invalid draw schedule');
  const minimum = cutoff + 120000n;
  const target = scheduled > minimum ? scheduled : minimum;
  const round = (target - GENESIS) / 3000n + 2n;
  requireThat(round <= U64, 'Round overflow');
  return round;
}

export async function calculate(
  drawId: string,
  participants: Row[],
  seed: Bytes,
  round: bigint,
  randomness: Bytes,
) {
  requireThat(/^[a-z0-9][a-z0-9-]{0,63}$/.test(drawId) && !/\s/.test(drawId), 'Invalid draw ID');
  requireThat(seed.length === 32 && randomness.length === 32, 'Invalid seed or randomness length');
  requireThat(round > 0n && round <= U64, 'Invalid round');
  requireThat(participants.length > 0 && participants.length <= 20000, 'Invalid participant count');
  let total = 0n;
  let previous = '';
  let snapshot = 'QR-SNAPSHOT-V1\n' + drawId + '\n';
  for (const p of participants) {
    requireThat(
      /^[A-Za-z0-9_][A-Za-z0-9_-]{0,63}$/.test(p.name) && !/\s/.test(p.name),
      'Invalid name',
    );
    requireThat(p.name > previous, 'Unsorted or duplicate participant');
    previous = p.name;
    const weight = integer(p.weight, MAX_TOTAL);
    requireThat(weight > 0n, 'Zero weight');
    total += weight;
    requireThat(total <= MAX_TOTAL, 'Ticket total overflow');
    snapshot += p.name + '\t' + p.weight + '\n';
  }
  const hash = await digest(enc.encode(snapshot));
  const algorithm = { name: 'HMAC', hash: 'SHA-256' };
  const key = await crypto.subtle.importKey('raw', seed, algorithm, false, ['sign']);
  const header = enc.encode('QR-DRAW-V1\0');
  const prefix = concat([header, bytes(CHAIN, 32), u64(round), hash, randomness]);
  const space = 1n << 256n;
  const limit = space - (space % total);
  // Computational safety limit: an honest draw almost certainly accepts block 0.
  // Never skip or jump counters; report an error rather than accepting another draw.
  for (let counter = 0n; counter < 1024n; counter++) {
    const block = hex(
      new Uint8Array(await crypto.subtle.sign('HMAC', key, concat([prefix, u64(counter)]))),
    );
    const x = BigInt('0x' + block);
    if (x >= limit) continue;
    const index = x % total;
    let remaining = index;
    for (const p of participants) {
      const weight = BigInt(p.weight);
      if (remaining < weight) {
        return {
          commitment: hex(await digest(seed)),
          snapshotHash: hex(hash),
          totalTickets: String(total),
          block,
          counter: String(counter),
          index: String(index),
          winnerName: p.name,
          winnerWeight: p.weight,
        };
      }
      remaining -= weight;
    }
  }
  throw new Error('Rejection sampling safety limit exceeded');
}

export interface Report {
  math: 'valid' | 'invalid';
  beacon: 'valid' | 'invalid' | 'unchecked';
  publication: 'unconfirmed';
  drawId?: string;
  winnerName?: string;
  winnerWeight?: string;
  totalTickets?: string;
  index?: string;
  demo?: boolean;
  error?: string;
}

export async function verifyEnvelope(text: string): Promise<Report> {
  const report: Report = { math: 'invalid', beacon: 'unchecked', publication: 'unconfirmed' };
  try {
    const e = object(parseStrict(text), [
      'schemaVersion',
      'algorithm',
      'drawId',
      'commitment',
      'seed',
      'cutoffUnixMs',
      'scheduledDrawUnixMs',
      'snapshotHash',
      'participants',
      'totalTickets',
      'beacon',
      'counter',
      'index',
      'winnerName',
    ]);
    const supported = e.schemaVersion === '2' && e.algorithm === 'QR-DRAW-V1';
    requireThat(supported, 'Unsupported schema/algorithm');
    const drawId = string(e.drawId);
    report.drawId = drawId;
    report.demo = drawId.endsWith('-demo');
    const seed = bytes(e.seed, 32);
    bytes(e.commitment, 32);
    bytes(e.snapshotHash, 32);
    requireThat(Array.isArray(e.participants), 'Invalid participants');
    const participants = e.participants.map((p): Row => {
      const o = object(p, ['name', 'weight']);
      const name = string(o.name);
      requireThat(/^[a-z0-9_]{1,25}$/.test(name) && !/\s/.test(name), 'Invalid Twitch login');
      return { name, weight: string(o.weight) };
    });
    const b = object(e.beacon, ['chainHash', 'round', 'randomness', 'signature']);
    requireThat(b.chainHash === CHAIN, 'Wrong quicknet chain');
    const round = integer(b.round);
    requireThat(
      round === expectedRound(integer(e.cutoffUnixMs), integer(e.scheduledDrawUnixMs)),
      'Wrong round',
    );
    const signature = bytes(b.signature, 48);
    const randomness = bytes(b.randomness, 32);
    integer(e.totalTickets, MAX_TOTAL);
    integer(e.counter);
    integer(e.index, MAX_TOTAL);
    const result = await calculate(drawId, participants, seed, round, randomness);
    for (const k of [
      'commitment',
      'snapshotHash',
      'totalTickets',
      'counter',
      'index',
      'winnerName',
    ] as const) {
      requireThat(result[k] === e[k], 'Mismatch: ' + k);
    }
    report.math = 'valid';
    report.winnerName = result.winnerName;
    report.winnerWeight = result.winnerWeight;
    report.totalTickets = result.totalTickets;
    report.index = result.index;
    // A genuine beacon must be BLS authenticated, not merely a matching hash.
    report.beacon = 'invalid';
    const randomnessMatches = hex(await digest(signature)) === b.randomness;
    requireThat(randomnessMatches, 'Randomness/signature hash mismatch');
    const { verifyQuicknet } = await import('./signature.js');
    requireThat(await verifyQuicknet(round, signature), 'Invalid BLS signature');
    report.beacon = 'valid';
  } catch (error) {
    report.error = error instanceof Error ? error.message : 'Verification failed';
  }
  return report;
}
