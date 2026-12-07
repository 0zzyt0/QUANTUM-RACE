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
import { TEST_TSA, testResponse, testTimestamp, type SignOptions } from '../helpers/tsa.js';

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

  describe('strict subset (review H1): every deviation fails closed', () => {
    const T = Date.UTC(2024, 1, 1);
    const ok = (o: Partial<SignOptions> = {}) =>
      verifyTimestampToken(testTimestamp(HELLO, { genTimeMs: T, ...o }), HELLO, [TEST_TSA]);
    const der = (tag: number, ...b: number[]) => Buffer.from([tag, b.length, ...b]);
    const seq = (...parts: Buffer[]) => {
      const v = Buffer.concat(parts);
      return Buffer.concat([Buffer.from([0x30, v.length]), v]);
    };

    it('accepts the valid profiles (direct and through a pathLen:0 intermediate)', () => {
      expect(ok().latestMs).toBe(T + 1999);
      expect(ok({ chain: 'viaIntermediate' }).anchor).toBe(TEST_TSA.name);
    });

    it('accuracy: missing only with a pinned policy bound; strict fields', () => {
      expect(() => ok({ accuracyS: null })).toThrow(/accuracy unknown/);
      expect(ok({ accuracyS: null, policy: '2.16.840.1.114412.7.1' }).latestMs).toBe(T + 60_999);
      expect(() => ok({ accuracyRaw: seq(der(0x02, 0xff)) })).toThrow(/negative accuracy/);
      expect(() => ok({ accuracyRaw: seq(der(0x02, 1), der(0x02, 2)) })).toThrow(
        /out of order or duplicated/,
      );
      expect(() => ok({ accuracyRaw: seq(der(0x80, 0x03, 0xe8)) })).toThrow(/out of range/); // 1000 ms
      expect(() => ok({ accuracyRaw: seq(der(0x80, 0)) })).toThrow(/out of range/);
      expect(() => ok({ accuracyS: 61 })).toThrow(/too coarse/);
      expect(ok({ accuracyRaw: seq(der(0x02, 1), der(0x80, 0x01, 0xf4)) }).latestMs).toBe(
        T + 1500 + 999,
      );
    });

    it('genTime: real calendar dates and DER fractions only', () => {
      for (const raw of [
        '20230230120000Z',
        '20240101246000Z',
        '20241301000000Z',
        '20240101000000.50Z',
        '20240101000000.Z',
        '2024010100000Z',
      ]) {
        expect(() => ok({ genTimeRaw: raw })).toThrow(/genTime/);
      }
      expect(
        ok({ genTimeRaw: '20240229000000.5Z', genTimeMs: Date.UTC(2024, 1, 29) }).latestMs,
      ).toBe(Date.UTC(2024, 1, 29) + 500 + 1000 + 99);
    });

    it('signed attributes: ESS required, no duplicates; TSTInfo v1', () => {
      expect(() => ok({ omitEss: true })).toThrow(/ESS/);
      expect(() => ok({ duplicateDigest: true })).toThrow(/duplicate signed attribute/);
      expect(() => ok({ tstVersion: 2n })).toThrow(/TSTInfo version/);
    });

    it('certificate profile and path constraints', () => {
      expect(() => ok({ chain: 'ekuNonCritical' })).toThrow(/critical and exactly timeStamping/);
      expect(() => ok({ chain: 'ekuExtra' })).toThrow(/critical and exactly timeStamping/);
      expect(() => ok({ chain: 'leafCa' })).toThrow(/signer is a CA/);
      expect(() => ok({ chain: 'unknownCritical' })).toThrow(/unknown critical extension/);
      expect(() => ok({ chain: 'pathLen' })).toThrow(/path length/);
    });

    it('malformed DER: non-minimal lengths and integers, trailing bytes', () => {
      expect(() => parseDer(Buffer.from([0x04, 0x81, 0x01, 0x00]))).toThrow(/non-minimal length/);
      expect(() => parseDer(Buffer.from([0x30, 0x00, 0x00]))).toThrow(/trailing/);
      const t = testTimestamp(HELLO, { genTimeMs: T });
      expect(() =>
        verifyTimestampToken(Buffer.concat([t, Buffer.from([0])]), HELLO, [TEST_TSA]),
      ).toThrow(/trailing/);
      expect(() => verifyTimestampToken(t.subarray(0, t.length - 5), HELLO, [TEST_TSA])).toThrow();
    });
  });
});
