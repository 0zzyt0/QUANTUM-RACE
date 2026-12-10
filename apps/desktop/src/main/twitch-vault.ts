import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { randomUUID } from 'node:crypto';
import { safeStorage } from 'electron';
import { z } from 'zod';
import type { CredentialStore, StoredSession } from '@quantum-race/twitch-sdk';

const storedSessionSchema = z.object({
  tokens: z.object({
    access: z.string().min(1).max(4096),
    refresh: z.string().min(1).max(4096),
    expiresIn: z.number().int().positive(),
  }),
  identity: z.object({
    login: z.string().regex(/^[a-z0-9_]{1,25}$/),
    userId: z.string().regex(/^[0-9]{1,32}$/),
    scopes: z.array(z.string()).max(100),
    expiresIn: z.number().int().positive(),
  }),
});

/** No plaintext fallback. DPAPI/Keychain/secure Linux keyring only. */
function secure(): boolean {
  return (
    safeStorage.isEncryptionAvailable() &&
    (process.platform !== 'linux' || safeStorage.getSelectedStorageBackend() !== 'basic_text')
  );
}

/** Main-process encrypted file helpers; no plaintext fallback. */
export async function readEncryptedJson(path: string): Promise<unknown> {
  let sealed: Buffer;
  try {
    sealed = await readFile(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw new Error('Cannot read Twitch credential store', { cause: error });
  }
  if (!secure()) throw new Error('Secure credential storage unavailable');
  try {
    const value: unknown = JSON.parse(safeStorage.decryptString(sealed));
    if (value === null) throw new Error('Invalid encrypted record');
    return value;
  } catch {
    throw new Error('Cannot decrypt Twitch credentials; reset required');
  }
}

export async function writeEncryptedJson(path: string, value: unknown): Promise<void> {
  if (!secure()) throw new Error('Secure credential storage unavailable');
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const temp = path + '.' + randomUUID() + '.tmp';
  try {
    const sealed = safeStorage.encryptString(JSON.stringify(value));
    await writeFile(temp, sealed, { mode: 0o600, flag: 'wx' });
    await rename(temp, path);
  } finally {
    await rm(temp, { force: true });
  }
}

export class TwitchVault implements CredentialStore {
  constructor(private readonly path: string) {}

  async load(): Promise<StoredSession | null> {
    const value = await readEncryptedJson(this.path);
    return value === null ? null : storedSessionSchema.parse(value);
  }

  async save(value: StoredSession): Promise<void> {
    await writeEncryptedJson(this.path, storedSessionSchema.parse(value));
  }

  async clear(): Promise<void> {
    await rm(this.path, { force: true });
  }
}
