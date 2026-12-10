import { request } from 'node:http';

/**
 * Client for NOVA AI's local «QUIZ!» bridge, protocol v1, as implemented in
 * 0zzyt0/NOVA-AI `core/quiz_bridge.py` and documented in `docs/PUENTE_QUIZ.md`:
 *
 * - `GET  /quiz/v1/estado`  → `{ ok, protocolo: 1, app, version, hablando }`
 * - `POST /quiz/v1/decir`   `{ v: 1, id, tipo, texto }` → 202 queued, 200 `repetida`, 429 retry later
 * - `POST /quiz/v1/callar`  → stops NOVA speaking at once
 *
 * Every request carries `Authorization: Bearer <pairing key>`. NOVA listens on
 * 127.0.0.1 only and rejects browsers (`Origin` / `Sec-Fetch-*`); this client
 * sends neither. NOVA only SPEAKS the text: it never reaches the AI, so race
 * data can never become instructions to NOVA.
 */
export const NOVA_PROTOCOL = 1;
export const NOVA_DEFAULT_PORT = 2957;
export const NOVA_MAX_TEXT = 400;
export const NOVA_ID_RE = /^[A-Za-z0-9_.:-]{1,64}$/;
export const NOVA_KIND_RE = /^[a-z0-9_]{1,32}$/;
const MAX_RESPONSE_BYTES = 8192;
const VERSION_RE = /^[\x20-\x7E]{1,32}$/;

export type SayOutcome =
  | 'queued' // 202: NOVA will say it
  | 'duplicate' // 200 repetida: NOVA already had this id
  | 'rate_limited' // 429: retry later with the same id
  | 'unauthorized' // 401: wrong pairing key
  | 'rejected' // 400/403/413/415: request refused
  | 'offline' // NOVA closed, bridge off or wrong port
  | 'error'; // anything else

export interface NovaStatus {
  ok: boolean;
  outcome: SayOutcome;
  version?: string;
  speaking?: boolean;
  phraseVolume?: boolean;
}

export interface NovaLine {
  id: string;
  kind: string;
  text: string;
  volume?: number;
}

export interface NovaClient {
  status(): Promise<NovaStatus>;
  say(line: NovaLine): Promise<SayOutcome>;
  silence(): Promise<SayOutcome>;
}

/**
 * Map a «decir» reply to an outcome, accepting ONLY the exact success shapes of
 * the real bridge (QR-038 N4): 202 `{ok:true}` and 200 `{ok:true, repetida:true}`.
 * Anything else that claims success is a malformed answer → 'error'.
 * NOTE: 'queued' means NOVA ACCEPTED the line into its speech queue; it is not
 * proof that it was heard (NOVA may still be silenced or closed afterwards).
 */
function outcomeOf(code: number, body: Record<string, unknown>): SayOutcome {
  if (code === 202) return body.ok === true && body.repetida === undefined ? 'queued' : 'error';
  if (code === 200) return body.ok === true && body.repetida === true ? 'duplicate' : 'error';
  if (code === 429) return 'rate_limited';
  if (code === 401) return 'unauthorized';
  if ([400, 403, 413, 415].includes(code)) return 'rejected';
  return 'error';
}

export class NovaBridgeClient implements NovaClient {
  constructor(
    private readonly port: number,
    private readonly key: string,
    private readonly timeoutMs = 2500,
  ) {
    if (!Number.isInteger(port) || port < 1024 || port > 65535)
      throw new Error('invalid NOVA port');
  }

  /**
   * One request with a HARD overall deadline (connect + send + full response),
   * not just a socket idle timeout, and a bounded response (8 KiB).
   */
  private call(
    method: 'GET' | 'POST',
    path: string,
    body?: unknown,
  ): Promise<{ code: number; json: Record<string, unknown> }> {
    const payload = body === undefined ? undefined : Buffer.from(JSON.stringify(body), 'utf8');
    return new Promise((resolve, reject) => {
      let settled = false;
      const finish = (fn: () => void) => {
        if (settled) return;
        settled = true;
        clearTimeout(deadline);
        fn();
      };
      const req = request(
        {
          host: '127.0.0.1',
          port: this.port,
          path,
          method,
          timeout: this.timeoutMs,
          headers: {
            Host: `127.0.0.1:${this.port}`,
            Authorization: `Bearer ${this.key}`,
            ...(payload
              ? { 'Content-Type': 'application/json', 'Content-Length': String(payload.length) }
              : {}),
          },
        },
        (res) => {
          const chunks: Buffer[] = [];
          let size = 0;
          res.on('data', (c: Buffer) => {
            size += c.length;
            if (size > MAX_RESPONSE_BYTES) {
              req.destroy();
              finish(() => reject(new Error('response too large')));
              return;
            }
            chunks.push(c);
          });
          res.on('end', () =>
            finish(() => {
              let json: Record<string, unknown> = {};
              try {
                const parsed: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'));
                if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
                  json = parsed as Record<string, unknown>;
                }
              } catch {
                /* non-JSON answer */
              }
              resolve({ code: res.statusCode ?? 0, json });
            }),
          );
          res.on('error', (e) => finish(() => reject(e)));
          // Aborted or closed before the end: never treated as an answer.
          res.on('aborted', () => finish(() => reject(new Error('aborted'))));
          res.on('close', () => finish(() => reject(new Error('closed early'))));
        },
      );
      const deadline = setTimeout(() => {
        req.destroy();
        finish(() => reject(new Error('deadline')));
      }, this.timeoutMs);
      req.on('timeout', () => req.destroy(new Error('timeout')));
      req.on('error', (e) => finish(() => reject(e)));
      if (payload) req.write(payload);
      req.end();
    });
  }

  async status(): Promise<NovaStatus> {
    try {
      const { code, json } = await this.call('GET', '/quiz/v1/estado');
      if (
        code === 200 &&
        json.ok === true &&
        json.protocolo === NOVA_PROTOCOL &&
        json.app === 'NOVA AI' &&
        typeof json.hablando === 'boolean'
      ) {
        return {
          ok: true,
          outcome: 'queued',
          version:
            typeof json.version === 'string' && VERSION_RE.test(json.version)
              ? json.version
              : undefined,
          speaking: json.hablando === true,
          phraseVolume: json.volumen_frase === true,
        };
      }
      const outcome = code === 200 ? 'rejected' : outcomeOf(code, json);
      return { ok: false, outcome };
    } catch {
      return { ok: false, outcome: 'offline' };
    }
  }

  async say(line: NovaLine): Promise<SayOutcome> {
    if (!NOVA_ID_RE.test(line.id) || !NOVA_KIND_RE.test(line.kind)) return 'rejected';
    const volume = line.volume ?? 100;
    if (!Number.isInteger(volume) || volume < 0 || volume > 100) return 'rejected';
    if (volume !== 100) {
      const status = await this.status();
      if (!status.ok) return status.outcome;
      if (!status.phraseVolume) return 'rejected';
    }
    const text = line.text.slice(0, NOVA_MAX_TEXT);
    try {
      const { code, json } = await this.call('POST', '/quiz/v1/decir', {
        v: NOVA_PROTOCOL,
        id: line.id,
        tipo: line.kind,
        texto: text,
        ...(volume !== 100 ? { volumen: volume } : {}),
      });
      return outcomeOf(code, json);
    } catch {
      return 'offline';
    }
  }

  async silence(): Promise<SayOutcome> {
    try {
      const { code, json } = await this.call('POST', '/quiz/v1/callar', {});
      if (code === 200) return json.ok === true ? 'queued' : 'error';
      return outcomeOf(code, json);
    } catch {
      return 'offline';
    }
  }
}
