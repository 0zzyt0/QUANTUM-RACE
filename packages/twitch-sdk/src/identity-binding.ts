import type { Identity, Role } from './oauth.js';

export interface IdentityBindingsRecord {
  version: 1;
  clientId: string;
  broadcaster: string | null;
  bot: string | null;
}

function validId(id: string): boolean {
  return /^[1-9][0-9]{0,31}$/.test(id) && !/\s/.test(id);
}

/**
 * Main-process identity policy. The first binding uses the configured login;
 * all later authorizations use the permanent user ID. Persist the pin before
 * allowing a session to become usable. Disconnect never clears a pin.
 */
export class IdentityBindings {
  private record: IdentityBindingsRecord;
  private tail: Promise<unknown> = Promise.resolve();

  constructor(
    clientId: string,
    private readonly expected: Readonly<Record<Role, string>>,
    stored: IdentityBindingsRecord | null,
    private readonly persist: (record: IdentityBindingsRecord) => Promise<void>,
  ) {
    if (
      stored &&
      (stored.version !== 1 ||
        stored.clientId !== clientId ||
        (stored.broadcaster !== null && !validId(stored.broadcaster)) ||
        (stored.bot !== null && !validId(stored.bot)) ||
        (stored.broadcaster !== null && stored.broadcaster === stored.bot))
    ) {
      throw new Error('Invalid Twitch identity bindings');
    }
    this.record = stored
      ? { ...stored }
      : { version: 1, clientId, broadcaster: null, bot: null };
  }

  accept(role: Role, identity: Identity): Promise<boolean> {
    const next = this.tail.then(async () => {
      const other = role === 'bot' ? 'broadcaster' : 'bot';
      const id = identity.userId;
      if (!validId(id) || this.record[other] === id) return false;
      const bound = this.record[role];
      if (bound !== null) return bound === id;
      if (identity.login !== this.expected[role]) return false;
      const updated = { ...this.record, [role]: id };
      await this.persist({ ...updated });
      this.record = updated;
      return true;
    });
    this.tail = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }
}
