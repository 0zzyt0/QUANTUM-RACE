/**
 * ADR-0005 v1 constants (owner-approved 2026-12-01).
 * Quicknet metadata cross-checked against https://api.drand.sh/<hash>/info on 2026-12-01.
 */
export const ALGORITHM = 'QR-DRAW-V1';
/** Envelope/manifest schema. v2 (QR-032): participants are {name, weight}; winnerName. */
export const SCHEMA_VERSION = '2';
export const SNAPSHOT_HEADER = 'QR-SNAPSHOT-V1';

export const QUICKNET = {
  chainHash: '52db9ba70e0cc0f6eaf7803dd07447a1f5477735fd3f661792ba94600c84e971',
  publicKey:
    '83cf0f2896adee7eb8b5f01fcad3912212c437e0073e911fb90022d3e760183c8c4b450b6a0a6c3ac6a5776a2d1064510d1fec758c921cc22b0e17e63aaf4bcb5ed66304de9cf809bd274ca73bab4af5a6e9c76a4bc09e76eae8991ef5ece45a',
  genesisUnixMs: 1_692_803_367_000,
  periodMs: 3_000,
  scheme: 'bls-unchained-g1-rfc9380',
  /** RFC 9380 hash-to-G1 domain separation tag used by drand quicknet. */
  dst: 'BLS_SIG_BLS12381G1_XMD:SHA-256_SSWU_RO_NUL_',
  signatureBytes: 48,
} as const;

/** Independent public relays queried for the SAME round (no fallback round). */
export const QUICKNET_RELAYS = [
  'https://api.drand.sh',
  'https://api2.drand.sh',
  'https://drand.cloudflare.com',
] as const;

/** ADR-0005: target time is at least 2 minutes after the entry cutoff. */
export const MIN_CUTOFF_TO_BEACON_MS = 120_000;

/** Signed 64-bit maximum (ADR bound for the ticket total). */
export const MAX_TOTAL = 9_223_372_036_854_775_807n;

export const U64_MAX = (1n << 64n) - 1n;
