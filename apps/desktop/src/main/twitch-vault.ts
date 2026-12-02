import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { randomUUID } from 'node:crypto';
import { safeStorage } from 'electron';
import type { CredentialStore, StoredSession } from '@quantum-race/twitch-sdk';

/** No plaintext fallback. DPAPI/Keychain/secure Linux keyring only. */
function secure(): boolean {
  return (
    safeStorage.isEncryptionAvailable() &&
    (process.platform !== 'linux' || safeStorage.getSelectedStorageBackend() !== 'basic_text')
  );
}

export class TwitchVault implements CredentialStore {
  constructor(private readonly path: string) {}

  async load(): Promise<StoredSession | null> {
    let sealed: Buffer;
    try {
      sealed = await readFile(this.path);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw new Error('Cannot read Twitch credential store');
    }
    if (!secure()) throw new Error('Secure credential storage unavailable');
    try {
      return JSON.parse(safeStorage.decryptString(sealed)) as StoredSession;
    } catch {
      throw new Error('Cannot decrypt Twitch credentials; reconnect required');
    }
  }

  async save(value: StoredSession): Promise<void> {
    if (!secure()) throw new Error('Secure credential storage unavailable');
    await mkdir(dirname(this.path), { recursive: true, mode: 0o700 });
    const temp = this.path + '.' + randomUUID() + '.tmp';
    try {
      const sealed = safeStorage.encryptString(JSON.stringify(value));
      await writeFile(temp, sealed, { mode: 0o600, flag: 'wx' });
      await rename(temp, this.path);
    } finally {
      await rm(temp, { force: true });
    }
  }

  async clear(): Promise<void> {
    await rm(this.path, { force: true });
  }
}
