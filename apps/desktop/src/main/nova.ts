import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  DEFAULT_NOVA_SETTINGS,
  NovaBridgeClient,
  RaceCommentator,
  type NovaSettings,
  type SayOutcome,
} from '@quantum-race/nova-connector';
import type { SessionHub } from '@quantum-race/overlay-server';
import {
  COMMENT_EVENTS,
  PERSONALITIES,
  type CommentEvent,
  type Personality,
} from '@quantum-race/nova-connector';
import {
  NOVA_EVENT_LIST,
  NOVA_PERSONALITY_LIST,
  novaSettingsSchema,
  type NovaInfoDto,
  type NovaSettingsDto,
} from '../shared/ipc.js';

// The IPC contract keeps literal copies of the connector's lists (the renderer
// cannot compile the Node-only connector): fail the build if they drift apart.
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : never) : never;
const listsInSync: [
  Same<CommentEvent, (typeof NOVA_EVENT_LIST)[number]>,
  Same<Personality, (typeof NOVA_PERSONALITY_LIST)[number]>,
  Same<NovaSettingsDto, NovaSettings>,
] = [true, true, true];
void listsInSync;
if (
  COMMENT_EVENTS.length !== NOVA_EVENT_LIST.length ||
  PERSONALITIES.length !== NOVA_PERSONALITY_LIST.length
)
  throw new Error('NOVA lists out of sync');

/** Seals the pairing key with the OS credential store when it is available. */
export interface KeySealer {
  available(): boolean;
  seal(plain: string): string;
  unseal(sealed: string): string;
}

interface NovaFile {
  settings: NovaSettings;
  /**
   * `ss1:<base64>`: sealed by the OS credential store. Never stored in plain
   * text (QR-038): without secure storage the key lives only in memory for the
   * current session. A `plain:` value left by an older build is migrated or
   * removed on load.
   */
  key: string | null;
}

const TICK_MS = 200;
const POLL_MS = 10_000;

/**
 * Owns the NOVA AI race commentator (QR-018, ADR-0010).
 *
 * It subscribes to the shared race session with the HUD scope only — the same
 * redacted view an untrusted OBS source gets — so nothing NOVA hears can reveal
 * the winner before the race shows it. The pairing key is stored sealed, sent only
 * to 127.0.0.1 and never returned to the renderer or written to logs.
 */
export class NovaRuntime {
  private file: NovaFile;
  /** Session-only key when the OS offers no secure storage (never written to disk). */
  private sessionKey: string | null = null;
  private readonly commentator: RaceCommentator;
  private unsubscribe: (() => void) | null = null;
  private tickTimer: NodeJS.Timeout | null = null;
  private pollTimer: NodeJS.Timeout | null = null;

  constructor(
    private readonly dataDir: string,
    private readonly hub: SessionHub,
    private readonly sealer: KeySealer,
    defaultLang: 'es' | 'en',
  ) {
    this.file = this.load(defaultLang);
    this.migratePlainKey();
    this.commentator = new RaceCommentator(this.makeClient(), this.file.settings, () =>
      performance.now(),
    );
  }

  private get path(): string {
    return join(this.dataDir, 'nova.json');
  }

  private load(defaultLang: 'es' | 'en'): NovaFile {
    const fallback: NovaFile = {
      settings: { ...DEFAULT_NOVA_SETTINGS, lang: defaultLang },
      key: null,
    };
    try {
      if (!existsSync(this.path)) return fallback;
      const raw = JSON.parse(readFileSync(this.path, 'utf8')) as Partial<NovaFile>;
      const parsed = novaSettingsSchema.safeParse({ ...fallback.settings, ...raw.settings });
      return {
        settings: parsed.success ? parsed.data : fallback.settings,
        key: typeof raw.key === 'string' && raw.key.length < 2048 ? raw.key : null,
      };
    } catch {
      return fallback;
    }
  }

  /** Older builds could store `plain:<key>`: seal it now, or keep it in memory only. */
  private migratePlainKey(): void {
    const k = this.file.key;
    if (!k?.startsWith('plain:')) return;
    const plain = k.slice(6);
    if (this.sealer.available()) {
      this.file = { ...this.file, key: `ss1:${this.sealer.seal(plain)}` };
    } else {
      this.sessionKey = plain;
      this.file = { ...this.file, key: null };
    }
    this.persist();
  }

  private persist(): void {
    writeFileSync(this.path, JSON.stringify(this.file), { mode: 0o600 });
    try {
      chmodSync(this.path, 0o600);
    } catch {
      /* not supported on every file system */
    }
  }

  private plainKey(): string | null {
    if (this.sessionKey) return this.sessionKey;
    const k = this.file.key;
    if (!k) return null;
    try {
      if (k.startsWith('ss1:')) return this.sealer.unseal(k.slice(4));
    } catch {
      /* sealed on another machine/user: the owner must paste it again */
    }
    return null;
  }

  private makeClient(): NovaBridgeClient | null {
    const key = this.plainKey();
    if (!key) return null;
    try {
      return new NovaBridgeClient(this.file.settings.port, key);
    } catch {
      return null;
    }
  }

  start(): void {
    this.unsubscribe = this.hub.subscribe('hud', (msg) => this.commentator.handle(msg));
    this.tickTimer = setInterval(() => void this.commentator.tick(), TICK_MS);
    this.pollTimer = setInterval(() => void this.commentator.poll(), POLL_MS);
    void this.commentator.poll();
  }

  stop(): void {
    this.unsubscribe?.();
    this.unsubscribe = null;
    if (this.tickTimer) clearInterval(this.tickTimer);
    if (this.pollTimer) clearInterval(this.pollTimer);
    this.tickTimer = this.pollTimer = null;
  }

  info(): NovaInfoDto {
    return {
      settings: structuredClone(this.file.settings),
      keySet: this.file.key !== null || this.sessionKey !== null,
      keyProtected: this.file.key?.startsWith('ss1:') ?? false,
      keySessionOnly: this.sessionKey !== null,
      status: this.commentator.status,
    };
  }

  async save(settings: NovaSettings): Promise<NovaInfoDto> {
    const portChanged = settings.port !== this.file.settings.port;
    this.file = { ...this.file, settings: structuredClone(settings) };
    this.persist();
    this.commentator.updateSettings(this.file.settings);
    if (portChanged) this.commentator.setClient(this.makeClient());
    await this.commentator.poll();
    return this.info();
  }

  async setKey(key: string): Promise<NovaInfoDto> {
    if (this.sealer.available()) {
      this.sessionKey = null;
      this.file = { ...this.file, key: `ss1:${this.sealer.seal(key)}` };
    } else {
      // No secure storage: pair for this session only, never write the key.
      this.sessionKey = key;
      this.file = { ...this.file, key: null };
    }
    this.persist();
    this.commentator.setClient(this.makeClient());
    await this.commentator.poll();
    return this.info();
  }

  async clearKey(): Promise<NovaInfoDto> {
    this.sessionKey = null;
    this.file = { ...this.file, key: null };
    this.persist();
    this.commentator.setClient(null);
    await this.commentator.poll();
    return this.info();
  }

  /** «Probar voz»: one owner-initiated line through the bridge. */
  async test(text: string): Promise<{ outcome: SayOutcome }> {
    const outcome = await this.commentator.testVoice(text);
    return { outcome };
  }

  async silence(): Promise<{ outcome: SayOutcome }> {
    return { outcome: await this.commentator.callSilence() };
  }
}
