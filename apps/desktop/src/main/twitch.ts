import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { shell } from 'electron';
import {
  AuthSession,
  IdentityBindings,
  OAuthError,
  TwitchOAuth,
  type IdentityBindingsRecord,
  type Role,
} from '@quantum-race/twitch-sdk';
import { twitchConfigSchema, type TwitchConfigDto, type TwitchInfoDto } from '../shared/ipc.js';
import { TwitchVault } from './twitch-vault.js';
import { TwitchBindingVault } from './twitch-binding-vault.js';

const ROLES = ['broadcaster', 'bot'] as const;
const OWNER_CHANNEL = '0zzyt0';

/** OAuth only. No chat, EventSub, rewards, or giveaway mutations in QR-010. */
export class TwitchRuntime {
  private config: TwitchConfigDto | null = null;
  private sessions: Record<Role, AuthSession> | null = null;
  private errors: Record<Role, string | null> = { broadcaster: null, bot: null };
  private configError = false;
  private timer: ReturnType<typeof setInterval> | null = null;
  private tail: Promise<unknown> = Promise.resolve();
  private busy = 0;
  private lastMaintain = -Infinity;
  /**
   * Authorization generation per role (QR-042 review O3, coordinates T2). It
   * changes on every configure, sign-in start, disconnect and reset, and when a
   * session is seen losing its connection, so work fenced on an older sign-in
   * (even of the same account) is never sent in the new one.
   */
  private readonly gen: Record<Role, number> = { broadcaster: 0, bot: 0 };
  private readonly seenConnected: Record<Role, boolean> = { broadcaster: false, bot: false };

  constructor(private readonly dir: string) {}

  private get file(): string {
    return join(this.dir, 'twitch.json');
  }

  private serial<T>(work: () => Promise<T>): Promise<T> {
    this.busy++;
    const next = this.tail.then(work, work).finally(() => {
      this.busy--;
    });
    this.tail = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  private vault(role: Role): TwitchVault {
    return new TwitchVault(join(this.dir, `twitch-${role}.sealed`));
  }

  private bindingVault(): TwitchBindingVault {
    return new TwitchBindingVault(join(this.dir, 'twitch-identities.sealed'));
  }

  private install(config: TwitchConfigDto, stored: IdentityBindingsRecord | null): void {
    const oauth = new TwitchOAuth(config.clientId);
    const bindings = new IdentityBindings(
      config.clientId,
      { broadcaster: OWNER_CHANNEL, bot: config.botLogin },
      stored,
      (record) => this.bindingVault().save(record),
    );
    this.config = config;
    for (const role of ROLES) this.bump(role);
    this.sessions = {
      broadcaster: new AuthSession(oauth, 'broadcaster', this.vault('broadcaster'), (identity) =>
        bindings.accept('broadcaster', identity),
      ),
      bot: new AuthSession(oauth, 'bot', this.vault('bot'), (identity) =>
        bindings.accept('bot', identity),
      ),
    };
  }

  private async attempt(role: Role, work: () => Promise<unknown>): Promise<boolean> {
    try {
      await work();
      this.errors[role] = null;
      return true;
    } catch (error) {
      this.errors[role] = error instanceof OAuthError ? error.code : 'storage';
      return false;
    }
  }

  async initialize(): Promise<void> {
    await this.serial(async () => {
      let stored: IdentityBindingsRecord | null = null;
      try {
        stored = await this.bindingVault().load();
        this.install(
          twitchConfigSchema.parse(JSON.parse(await readFile(this.file, 'utf8'))),
          stored,
        );
        for (const role of ROLES) {
          await this.attempt(role, () => this.sessions![role].restore());
        }
      } catch (error) {
        if (stored || (error as NodeJS.ErrnoException).code !== 'ENOENT') this.configError = true;
      }
    });
    this.timer = setInterval(() => {
      if (this.busy || !this.sessions) return;
      void this.serial(async () => {
        const maintain = performance.now() - this.lastMaintain >= 60_000;
        if (maintain) this.lastMaintain = performance.now();
        for (const role of ROLES) {
          const s = this.sessions![role];
          if (s.hasPending()) {
            await this.attempt(role, () => s.poll());
          } else if (maintain) {
            // Keep the last meaningful error when no active session exists.
            try {
              await s.maintain();
              if (s.view().state === 'connected') this.errors[role] = null;
            } catch (error) {
              this.errors[role] = error instanceof OAuthError ? error.code : 'storage';
            }
          }
        }
      });
    }, 1000);
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  info(): TwitchInfoDto {
    const describe = (role: Role): TwitchInfoDto['bot'] => {
      const view = this.sessions?.[role].view();
      if (view?.state === 'connected') {
        return {
          state: view.state,
          login: view.login,
          scopes: view.scopes,
          error: this.errors[role],
        };
      }
      if (view?.state === 'pending') {
        return {
          state: view.state,
          code: view.code,
          expiresInMs: view.expiresInMs,
          error: this.errors[role],
        };
      }
      return { state: view?.state ?? 'disconnected', error: this.errors[role] };
    };
    const broadcaster = describe('broadcaster');
    return {
      config: this.config,
      configError: this.configError,
      channel: broadcaster.login ?? OWNER_CHANNEL,
      broadcaster,
      bot: describe('bot'),
      events: this.eventsInfo(),
    };
  }

  private eventsSource: (() => TwitchInfoDto['events']) | null = null;

  /** The EventSub feed (QR-036) reports its own state; OAuth alone never implies live events. */
  attachEvents(source: () => TwitchInfoDto['events']): void {
    this.eventsSource = source;
  }

  private eventsInfo(): TwitchInfoDto['events'] {
    return (
      this.eventsSource?.() ?? {
        state: 'off',
        stream: 'unknown',
        error: null,
        chat: 'off',
        presence: { state: 'off', viewers: null, lastRewarded: null },
      }
    );
  }

  /**
   * Main-process only (QR-036): what the EventSub feed needs for one role, or
   * null if that role is not connected. The token getter throws once the
   * session is no longer usable; it is never put in a DTO or a log.
   */
  /** Current authorization generation of a role (see `gen`). */
  generation(role: Role): number {
    this.eventsContext(role); // observes a lost connection
    return this.gen[role];
  }

  private bump(role: Role): void {
    this.gen[role]++;
    this.seenConnected[role] = false;
  }

  eventsContext(
    role: Role,
  ): { clientId: string; channelId: string; userId: string; token: () => string } | null {
    const session = this.sessions?.[role];
    const view = session?.view();
    // The channel is always the connected broadcaster's id (QR-040 binding).
    const owner = this.sessions?.broadcaster.view();
    if (!this.config || !session || view?.state !== 'connected' || owner?.state !== 'connected') {
      // A connection seen lost: whatever comes next is a new authorization.
      if (this.seenConnected[role]) this.bump(role);
      return null;
    }
    this.seenConnected[role] = true;
    return {
      clientId: this.config.clientId,
      channelId: owner.userId,
      userId: view.userId,
      token: () => session.accessToken(),
    };
  }

  configure(config: TwitchConfigDto): Promise<TwitchInfoDto> {
    return this.serial(async () => {
      if (this.config || this.configError) throw new Error('Reset Twitch configuration first');
      if (await this.bindingVault().load()) {
        this.configError = true;
        throw new Error('Reset Twitch identity bindings first');
      }
      // Client ID and expected bot login are public configuration, not tokens.
      // Refuse to adopt orphaned credential files from another configuration.
      for (const role of ROLES) await this.vault(role).clear();
      await mkdir(this.dir, { recursive: true, mode: 0o700 });
      const tmp = this.file + '.' + randomUUID() + '.tmp';
      try {
        await writeFile(tmp, JSON.stringify(config), { flag: 'wx', mode: 0o600 });
        await rename(tmp, this.file);
      } finally {
        await rm(tmp, { force: true });
      }
      this.install(config, null);
      return this.info();
    });
  }

  start(role: Role): Promise<TwitchInfoDto> {
    return this.serial(async () => {
      if (!this.sessions) throw new Error('Twitch configuration required');
      this.bump(role);
      const started = await this.attempt(role, () => this.sessions![role].start());
      const view = this.sessions[role].view();
      if (started && view.state === 'pending') {
        // The SDK constructs the fixed Twitch URL from a validated public code.
        await shell.openExternal(view.url).catch(() => undefined);
      }
      return this.info();
    });
  }

  openActivation(role: Role): Promise<TwitchInfoDto> {
    return this.serial(async () => {
      const view = this.sessions?.[role].view();
      if (view?.state === 'pending') await shell.openExternal(view.url);
      return this.info();
    });
  }

  cancel(role: Role): Promise<TwitchInfoDto> {
    return this.serial(async () => {
      await this.sessions?.[role].cancel();
      this.errors[role] = null;
      return this.info();
    });
  }

  disconnect(role: Role): Promise<TwitchInfoDto> {
    return this.serial(async () => {
      this.bump(role);
      if (this.sessions) {
        await this.attempt(role, () => this.sessions![role].disconnect());
      } else {
        await this.vault(role).clear();
      }
      return this.info();
    });
  }

  reset(): Promise<TwitchInfoDto> {
    return this.serial(async () => {
      // Local logout succeeds even if Twitch is unreachable; the UI warns
      // the owner to revoke access at Twitch if remote revocation failed.
      for (const role of ROLES) {
        this.bump(role);
        if (this.sessions) await this.attempt(role, () => this.sessions![role].disconnect());
        await this.vault(role).clear();
      }
      await rm(this.file, { force: true });
      this.sessions = null;
      this.config = null;
      this.configError = true;
      // Only this native-confirmed full reset may remove the durable bindings.
      await this.bindingVault().clear();
      this.configError = false;
      return this.info();
    });
  }
}
