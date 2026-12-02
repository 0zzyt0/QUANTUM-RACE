// Independent protocol framing; use the audited BLS primitive from noble.
import { bls12_381 } from '@noble/curves/bls12-381.js';
import { bytes, digest, u64 } from './verify.js';

const PUBLIC_KEY =
  '83cf0f2896adee7eb8b5f01fcad3912212c437e0073e911fb90022d3e760183c8c4b450b6a0a6c3ac6a5776a2d1064510d1fec758c921cc22b0e17e63aaf4bcb5ed66304de9cf809bd274ca73bab4af5a6e9c76a4bc09e76eae8991ef5ece45a';
const DST = 'BLS_SIG_BLS12381G1_XMD:SHA-256_SSWU_RO_NUL_';

export async function verifyQuicknet(round: bigint, signature: Uint8Array): Promise<boolean> {
  try {
    const message = await digest(u64(round));
    const bls = bls12_381.shortSignatures;
    return bls.verify(signature, bls.hash(message, DST), bytes(PUBLIC_KEY, 96));
  } catch {
    return false;
  }
}
