import { OAuthError, type DeviceGrant, type Identity, type Role, type Tokens } from './oauth.js';
import type { TwitchOAuth } from './oauth.js';

/** The adapter must encrypt the entire record at rest and atomically replace it. */
export interface CredentialStore {
  load(): Promise<StoredSession | null>;
  save(value: StoredSession): Promise<void>;
  clear(): Promise<void>;
}

export interface StoredSession {
  tokens: Tokens;
  identity: Identity;
}

export type AuthView =
  | { state: 'disconnected' }
  | { state: 'pending'; code: string; url: string; expiresInMs: number }
  | { state: 'connected'; login: string; userId: string; scopes: string[] }
  | { state: 'unavailable' };

const VALIDATION_INTERVAL = 55 * 60_000;

type Pending = { grant: DeviceGrant; deadline: number; nextPoll: number; interval: number };

/**
 * One instance per role, kept in the main process. Serial operations prevent
 * concurrent consumption of Twitch's one-use public-client refresh tokens.
 * Never expose this object or its credential store via renderer IPC.
 */
export class AuthSession {
  private pending: Pending | null = null;
  private active: StoredSession | null = null;
  private tail: Promise<unknown> = Promise.resolve();
  private validatedAt = -Infinity;
  private expiresAt = -Infinity;
  private unavailable = false;
  private restoreBlocked = false;

  constructor(
    private readonly oauth: TwitchOAuth,
    private readonly role: Role,
    private readonly store: CredentialStore,
    private readonly acceptsIdentity: (identity: Identity) => boolean | Promise<boolean>,
    private readonly now: () => number = () => performance.now(),
  ) {}

  private serial<T>(work: () => Promise<T>): Promise<T> {
    const next = this.tail.then(work, work);
    this.tail = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  hasPending(): boolean {
    return this.pending !== null;
  }

  view(): AuthView {
    if (this.pending && this.now() < this.pending.deadline) {
      return {
        state: 'pending',
        code: this.pending.grant.code,
        url: this.pending.grant.url,
        expiresInMs: Math.max(0, this.pending.deadline - this.now()),
      };
    }
    if (this.unavailable) return { state: 'unavailable' };
    if (this.active && this.isUsable()) {
      const { login, userId, scopes } = this.active.identity;
      return { state: 'connected', login, userId, scopes: [...scopes] };
    }
    return { state: 'disconnected' };
  }

  private isUsable(): boolean {
    const now = this.now();
    return now < this.expiresAt && now - this.validatedAt < VALIDATION_INTERVAL;
  }

  private async assertIdentity(identity: Identity, expected?: Identity): Promise<void> {
    if (
      (expected && identity.userId !== expected.userId) ||
      !(await this.acceptsIdentity(identity))
    ) {
      throw new OAuthError('denied');
    }
  }

  private async forget(): Promise<void> {
    this.active = null;
    this.validatedAt = -Infinity;
    this.expiresAt = -Infinity;
    await this.store.clear();
  }

  private async accept(tokens: Tokens, expected?: Identity): Promise<void> {
    const identity = await this.oauth.validate(tokens.access, this.role);
    await this.assertIdentity(identity, expected);
    const next = { tokens, identity };
    await this.store.save(next);
    this.active = next;
    this.validatedAt = this.now();
    this.expiresAt = this.validatedAt + identity.expiresIn * 1000;
    this.unavailable = false;
  }

  start(): Promise<AuthView> {
    return this.serial(async () => {
      if (this.active || this.restoreBlocked) throw new OAuthError('denied');
      if (this.pending && this.now() < this.pending.deadline) return this.view();
      const grant = await this.oauth.start(this.role);
      const now = this.now();
      this.pending = {
        grant,
        deadline: now + grant.expiresIn * 1000,
        nextPoll: now + grant.intervalMs,
        interval: grant.intervalMs,
      };
      this.unavailable = false;
      return this.view();
    });
  }

  poll(): Promise<AuthView> {
    return this.serial(async () => {
      const p = this.pending;
      if (!p) return this.view();
      if (this.now() >= p.deadline) {
        this.pending = null;
        throw new OAuthError('expired');
      }
      if (this.now() < p.nextPoll) return this.view();
      p.nextPoll = this.now() + p.interval;
      try {
        const result = await this.oauth.poll(this.role, p.grant.secret);
        if (result.status === 'authorized') {
          this.pending = null;
          try {
            await this.accept(result.tokens);
          } catch (error) {
            await this.oauth.revoke(result.tokens.access).catch(() => undefined);
            await this.forget();
            throw error;
          }
        } else {
          if (result.status === 'slow_down') p.interval += 5000;
          p.nextPoll = this.now() + p.interval;
        }
      } catch (error) {
        if (error instanceof OAuthError && error.code === 'network') {
          p.nextPoll = this.now() + Math.max(p.interval, 10_000);
        } else {
          this.pending = null;
        }
        throw error;
      }
      return this.view();
    });
  }

  cancel(): Promise<void> {
    return this.serial(async () => {
      this.pending = null;
    });
  }

  restore(): Promise<AuthView> {
    return this.serial(async () => {
      this.active = null;
      this.validatedAt = -Infinity;
      this.expiresAt = -Infinity;
      // A legacy encrypted session was already accepted by QR-010. Pin its
      // stored identity before contacting Twitch, so revocation or expiry
      // cannot cause a previously authorized account to be silently rebound.
      // The token still needs fresh provider validation before use.
      try {
        const previous = await this.store.load();
        if (previous) await this.assertIdentity(previous.identity);
        this.active = previous;
        this.restoreBlocked = false;
        this.unavailable = false;
      } catch (error) {
        this.restoreBlocked = true;
        this.unavailable = true;
        throw error;
      }
      if (!this.active) return this.view();
      await this.validateActive();
      return this.view();
    });
  }

  private async validateActive(): Promise<void> {
    const previous = this.active;
    if (!previous) return;
    try {
      const identity = await this.oauth.validate(previous.tokens.access, this.role);
      await this.assertIdentity(identity, previous.identity);
      await this.store.save({ ...previous, identity });
      this.active = { ...previous, identity };
      this.validatedAt = this.now();
      this.expiresAt = this.validatedAt + identity.expiresIn * 1000;
      this.unavailable = false;
    } catch (error) {
      // A revoked session must not silently resurrect with a refresh token.
      this.validatedAt = -Infinity;
      this.unavailable = true;
      if (error instanceof OAuthError && ['unauthorized', 'denied'].includes(error.code)) {
        await this.forget();
        this.unavailable = false;
      }
      throw error;
    }
  }

  /** Call on startup and at least every minute from a lifecycle-owned timer. */
  maintain(): Promise<AuthView> {
    return this.serial(async () => {
      if (this.active && this.now() >= this.expiresAt && Number.isFinite(this.expiresAt)) {
        // Expiration was observed from a validated provider response, not an
        // arbitrary 401. Rotate once; do not resurrect a revoked session.
        const previous = this.active;
        this.validatedAt = -Infinity;
        try {
          await this.accept(await this.oauth.refresh(previous.tokens.refresh), previous.identity);
        } catch (error) {
          await this.forget();
          throw error;
        }
      } else if (this.active && this.now() - this.validatedAt >= VALIDATION_INTERVAL) {
        await this.validateActive();
      }
      return this.view();
    });
  }

  /**
   * Only a main-process Helix client may call this following a token-expiry
   * response. Callers must never retry arbitrary/revoked sessions indefinitely.
   * Each rotated token pair is persisted before it becomes usable.
   */
  refreshAfterExpiry(rejectedAccess: string): Promise<void> {
    return this.serial(async () => {
      const previous = this.active;
      if (!previous) throw new OAuthError('unauthorized');
      if (previous.tokens.access !== rejectedAccess) return;
      if (this.now() < this.expiresAt) {
        await this.forget();
        throw new OAuthError('unauthorized');
      }
      this.validatedAt = -Infinity;
      try {
        const tokens = await this.oauth.refresh(previous.tokens.refresh);
        await this.accept(tokens, previous.identity);
      } catch (error) {
        // A timeout may already have consumed the single-use refresh token.
        // Fail closed; require a fresh device authorization.
        await this.forget();
        throw error;
      }
    });
  }

  /** Main-process only. Never return in a DTO or log. */
  accessToken(): string {
    if (!this.active || !this.isUsable()) {
      throw new OAuthError('unauthorized');
    }
    return this.active.tokens.access;
  }

  disconnect(): Promise<void> {
    return this.serial(async () => {
      // Do not discard an unreadable/unmigrated legacy identity on ordinary logout.
      // The trusted full configuration reset owns destructive recovery.
      if (this.restoreBlocked) throw new Error('Twitch identity recovery requires full reset');
      this.pending = null;
      const access = this.active?.tokens.access;
      await this.forget();
      this.unavailable = false;
      if (access) await this.oauth.revoke(access);
    });
  }
}
