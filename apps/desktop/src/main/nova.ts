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

/**
 * Why a stored pairing key cannot be used as-is (QR-038 N3), for the UI:
 * - `unusable`: sealed key that this machine/user cannot open: pair again.
 * - `weak_removed`: a sealed record found while the OS offers NO secure storage
 *   (it may have been written with Linux basic_text): removed; pair again and
 *   create a new key in NOVA.
 * - `rotate`: an older build had stored the key in plain text; it is now sealed
 *   or session-only, but it was readable on disk: create a new key in NOVA.
 * - `plain_left_on_disk`: the old plain key could NOT be removed from disk
 *   (write failed): it is used for this session only; create a new key in NOVA.
 */
export type NovaKeyIssue = 'unusable' | 'weak_removed' | 'rotate' | 'plain_left_on_disk';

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
  private keyIssue: NovaKeyIssue | null = null;
  /** The sealed key on disk was opened with secure storage in this session. */
  private keyUsable = false;
  private readonly commentator: RaceCommentator;
  private unsubscribe: (() => void) | null = null;
  private tickTimer: NodeJS.Timeout | null = null;
  private pollTimer: NodeJS.Timeout | null = null;
  private speechEpoch = 0;
  private speechPending = false;
  private speechNextAt = 0;
  private speechObservedAt = -Infinity;
  private speechActive = false;

  constructor(
    private readonly dataDir: string,
    private readonly hub: SessionHub,
    private readonly sealer: KeySealer,
    defaultLang: 'es' | 'en',
  ) {
    this.file = this.load(defaultLang);
    this.migratePlainKey();
    this.checkSealedKey();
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

  /**
   * Older builds could store `plain:<key>`: seal it now, or keep it in memory
   * only. Never crashes; if the file cannot be rewritten the plain key is used
   * for this session only and the UI says it is still on disk (N3).
   */
  private migratePlainKey(): void {
    const k = this.file.key;
    if (!k?.startsWith('plain:')) return;
    const plain = k.slice(6);
    try {
      const sealed = this.sealer.available() ? `ss1:${this.sealer.seal(plain)}` : null;
      this.persist({ ...this.file, key: sealed });
      this.file = { ...this.file, key: sealed };
      this.sessionKey = sealed ? null : plain;
      this.keyIssue = 'rotate';
    } catch {
      this.sessionKey = plain;
      this.file = { ...this.file, key: null };
      this.keyIssue = 'plain_left_on_disk';
    }
  }

  /**
   * A sealed record is only opened through secure storage. Without it the record
   * may be a weak (Linux basic_text) one from an older build: removed, no weak
   * fallback; the owner pairs again (N3).
   */
  private checkSealedKey(): void {
    const k = this.file.key;
    this.keyUsable = false;
    if (!k?.startsWith('ss1:')) return;
    if (!this.sealer.available()) {
      try {
        this.persist({ ...this.file, key: null });
      } catch {
        /* cannot rewrite: still never used below */
      }
      this.file = { ...this.file, key: null };
      this.keyIssue = 'weak_removed';
      return;
    }
    try {
      this.sealer.unseal(k.slice(4));
      this.keyUsable = true;
    } catch {
      // Sealed on another machine/user: the owner must paste it again.
      this.keyIssue = 'unusable';
    }
  }

  /** Write `next` to disk; throws on failure (callers change memory only after). */
  private persist(next: NovaFile): void {
    writeFileSync(this.path, JSON.stringify(next), { mode: 0o600 });
    try {
      chmodSync(this.path, 0o600);
    } catch {
      /* not supported on every file system */
    }
  }

  private plainKey(): string | null {
    if (this.sessionKey) return this.sessionKey;
    const k = this.file.key;
    if (!k?.startsWith('ss1:') || !this.keyUsable || !this.sealer.available()) return null;
    try {
      return this.sealer.unseal(k.slice(4));
    } catch {
      return null;
    }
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

  private resetSpeech(): void {
    this.speechEpoch++;
    this.speechPending = false;
    this.speechNextAt = 0;
    this.speechObservedAt = -Infinity;
    this.speechActive = false;
  }

  /** Nonblocking, bounded status sampling on demand by the audio consumer. */
  audioSpeaking(): boolean {
    const now = performance.now();
    if (!this.file.settings.enabled) return false;
    if (!this.speechPending && now >= this.speechNextAt) {
      this.speechNextAt = now + 750;
      const client = this.makeClient();
      if (client) {
        this.speechPending = true;
        const epoch = this.speechEpoch;
        void client
          .status()
          .then((status) => {
            if (epoch !== this.speechEpoch) return;
            this.speechActive = status.ok && status.speaking === true;
            this.speechObservedAt = now;
          })
          .catch(() => {
            if (epoch === this.speechEpoch) this.speechActive = false;
          })
          .finally(() => {
            if (epoch === this.speechEpoch) this.speechPending = false;
          });
      } else {
        this.speechActive = false;
      }
    }
    return this.speechActive && now - this.speechObservedAt <= 2500;
  }

  stop(): void {
    this.resetSpeech();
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
      keyProtected: this.sessionKey === null && this.keyUsable && this.sealer.available(),
      keySessionOnly: this.sessionKey !== null,
      keyIssue: this.keyIssue,
      status: this.commentator.status,
    };
  }

  async save(settings: NovaSettings): Promise<NovaInfoDto> {
    const portChanged = settings.port !== this.file.settings.port;
    const next = { ...this.file, settings: structuredClone(settings) };
    this.persist(next);
    this.file = next;
    this.resetSpeech();
    this.commentator.updateSettings(this.file.settings);
    if (portChanged) this.commentator.setClient(this.makeClient());
    await this.commentator.poll();
    return this.info();
  }

  async setKey(key: string): Promise<NovaInfoDto> {
    // No secure storage: pair for this session only, never write the key.
    const sealed = this.sealer.available() ? `ss1:${this.sealer.seal(key)}` : null;
    const next = { ...this.file, key: sealed };
    this.persist(next); // throws before anything changes in memory
    this.file = next;
    this.resetSpeech();
    this.sessionKey = sealed ? null : key;
    this.keyUsable = sealed !== null;
    this.keyIssue = null;
    this.commentator.setClient(this.makeClient());
    await this.commentator.poll();
    return this.info();
  }

  async clearKey(): Promise<NovaInfoDto> {
    const next = { ...this.file, key: null };
    this.persist(next);
    this.file = next;
    this.resetSpeech();
    this.sessionKey = null;
    this.keyUsable = false;
    this.keyIssue = null;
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
