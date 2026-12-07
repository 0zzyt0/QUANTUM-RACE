/** QR-045 review G1: RFC 3161 verification against real public TSAs and a TEST-ONLY TSA. */
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  TSA_ANCHORS,
  parseDer,
  timestampRequest,
  tokenFromResponse,
  verifyTimestampToken,
} from '@quantum-race/giveaway-engine';
import { TEST_TSA, testResponse, testTimestamp } from '../helpers/tsa.js';

const HELLO = createHash('sha256').update('hello').digest();
const fixture = (n: string) =>
  tokenFromResponse(readFileSync(join(__dirname, '..', 'fixtures', 'tsa', `${n}.tsr`)));

describe('RFC 3161 timestamps', () => {
  it.each([
    ['digicert', 'DigiCert Trusted Root G4'],
    ['sectigo', 'USERTrust RSA Certification Authority'],
    ['globalsign', 'GlobalSign Root CA - R6'],
    ['sslcom', 'SSL.com Root Certification Authority RSA'], // ECDSA signer
  ])('verifies a real %s response offline against the pinned roots', (name, anchor) => {
    const v = verifyTimestampToken(fixture(name), HELLO);
    expect(v.anchor).toBe(anchor);
    expect(v.genTimeMs).toBeGreaterThan(Date.UTC(2026, 11, 7));
    expect(v.latestMs).toBeGreaterThanOrEqual(v.genTimeMs);
  });

  it('rejects another hash, an unpinned root and a tampered token', () => {
    const tok = fixture('digicert');
    expect(() => verifyTimestampToken(tok, createHash('sha256').update('x').digest())).toThrow(
      /hash/,
    );
    expect(() =>
      verifyTimestampToken(
        tok,
        HELLO,
        TSA_ANCHORS.filter((a) => !a.name.startsWith('DigiCert')),
      ),
    ).toThrow(/trusted/);
    // Flip one byte at many positions: never verifies to the same result silently.
    for (const at of [200, 600, 1200, tok.length - 40]) {
      const bad = Buffer.from(tok);
      bad[at] = bad[at]! ^ 0x01;
      let ok = false;
      try {
        verifyTimestampToken(bad, HELLO);
        ok = true;
      } catch {
        /* expected */
      }
      expect(ok).toBe(false);
    }
  });

  it('TEST-ONLY TSA: trusted only with its explicit anchor; imprint, signature, accuracy checked', () => {
    const t = testTimestamp(HELLO, { genTimeMs: Date.UTC(2024, 1, 1), accuracyS: 2 });
    expect(() => verifyTimestampToken(t, HELLO)).toThrow(/trusted/);
    const v = verifyTimestampToken(t, HELLO, [TEST_TSA]);
    expect(v).toMatchObject({
      genTimeMs: Date.UTC(2024, 1, 1),
      latestMs: Date.UTC(2024, 1, 1) + 2999, // accuracy + whole-second resolution
    });
    expect(() =>
      verifyTimestampToken(
        testTimestamp(HELLO, { genTimeMs: 1, imprint: Buffer.alloc(32) }),
        HELLO,
        [TEST_TSA],
      ),
    ).toThrow(/hash/);
    expect(() =>
      verifyTimestampToken(
        testTimestamp(HELLO, { genTimeMs: Date.UTC(2024, 1, 1), corrupt: true }),
        HELLO,
        [TEST_TSA],
      ),
    ).toThrow(/signature/);
    // Before the TSA certificate was valid.
    expect(() =>
      verifyTimestampToken(testTimestamp(HELLO, { genTimeMs: Date.UTC(2019, 0, 1) }), HELLO, [
        TEST_TSA,
      ]),
    ).toThrow(/not valid at genTime/);
    expect(tokenFromResponse(testResponse(t)).equals(t)).toBe(true);
  });

  it('builds a DER request with SHA-256, nonce and certReq', () => {
    const q = parseDer(timestampRequest(HELLO, 123456789n));
    expect(q.children).toHaveLength(4);
    expect(q.children[1]!.children[1]!.value.equals(HELLO)).toBe(true);
    expect(() => timestampRequest(Buffer.alloc(20), 1n)).toThrow();
  });
});
