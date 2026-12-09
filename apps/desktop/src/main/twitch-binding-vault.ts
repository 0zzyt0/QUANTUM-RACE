import { z } from 'zod';
import type { IdentityBindingsRecord } from '@quantum-race/twitch-sdk';
import { readEncryptedJson, writeEncryptedJson } from './twitch-vault.js';
import { rm } from 'node:fs/promises';

const id = z
  .string()
  .regex(/^[1-9][0-9]{0,31}$/)
  .refine((value) => !/\s/.test(value));
const schema = z
  .object({
    version: z.literal(1),
    clientId: z.string().min(10).max(100),
    broadcaster: id.nullable(),
    bot: id.nullable(),
  })
  .strict();

/** Separate from the token files: revocation, expiry and logout retain pins. */
export class TwitchBindingVault {
  constructor(private readonly path: string) {}

  async load(): Promise<IdentityBindingsRecord | null> {
    const value = await readEncryptedJson(this.path);
    return value === null ? null : schema.parse(value);
  }

  async save(value: IdentityBindingsRecord): Promise<void> {
    await writeEncryptedJson(this.path, schema.parse(value));
  }

  async clear(): Promise<void> {
    await rm(this.path, { force: true });
  }
}
