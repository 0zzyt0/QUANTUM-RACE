/**
 * TEST-ONLY RFC 3161 timestamp authority (QR-045 review G1). Signs tokens with
 * the throwaway CA in tests/fixtures/tsa-test. Its own DER encoder on purpose,
 * so the verifier is not tested against itself.
 */
import { X509Certificate, createHash, sign } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { spkiSha256, type TsaAnchor } from '@quantum-race/giveaway-engine';

const dir = join(__dirname, '..', 'fixtures', 'tsa-test');
const rootPem = readFileSync(join(dir, 'root.pem'), 'utf8');
const tsaPem = readFileSync(join(dir, 'tsa.pem'), 'utf8');
const tsaKey = readFileSync(join(dir, 'tsa.key'), 'utf8');
const root = new X509Certificate(rootPem);
const tsa = new X509Certificate(tsaPem);

/** Anchor for the TEST-ONLY root (only honoured under Vitest). */
export const TEST_TSA: TsaAnchor & { pem: string } = {
  name: 'QUANTUM RACE TEST-ONLY TSA Root',
  spkiSha256: spkiSha256(root),
  pem: rootPem,
};

function tlv(tag: number, value: Buffer): Buffer {
  const n = value.length;
  const len =
    n < 128
      ? [n]
      : n < 256
        ? [0x81, n]
        : n < 65536
          ? [0x82, n >> 8, n & 255]
          : [0x83, n >> 16, (n >> 8) & 255, n & 255];
  return Buffer.concat([Buffer.from([tag, ...len]), value]);
}
const SEQ = (...x: Buffer[]) => tlv(0x30, Buffer.concat(x));
const SET = (...x: Buffer[]) => tlv(0x31, Buffer.concat(x));
const OCT = (b: Buffer) => tlv(0x04, b);
const NULL = Buffer.from([5, 0]);
function OID(s: string) {
  const p = s.split('.').map(Number);
  const out = [p[0]! * 40 + p[1]!];
  for (const n of p.slice(2)) {
    const b = [n & 127];
    for (let x = n >>> 7; x; x >>>= 7) b.unshift((x & 127) | 128);
    out.push(...b);
  }
  return tlv(6, Buffer.from(out));
}
function INT(n: bigint) {
  let h = n.toString(16);
  if (h.length % 2) h = '0' + h;
  let b = Buffer.from(h, 'hex');
  if (b[0]! & 0x80) b = Buffer.concat([Buffer.from([0]), b]);
  return tlv(2, b);
}
function TIME(ms: number) {
  const d = new Date(ms).toISOString(); // 2024-02-13T05:49:24.000Z
  return tlv(0x18, Buffer.from(d.slice(0, 19).replace(/[-:T]/g, '') + 'Z'));
}
const SHA256 = SEQ(OID('2.16.840.1.101.3.4.2.1'), NULL);

/** The TBSCertificate issuer Name of a certificate, DER. */
function issuerOf(cert: X509Certificate): Buffer {
  // Certificate → TBSCertificate → [0]version, serial, sigAlg, issuer
  const read = (b: Buffer, at: number) => {
    let len = b[at + 1]!;
    let off = at + 2;
    if (len & 0x80) {
      const k = len & 0x7f;
      len = 0;
      for (let i = 0; i < k; i++) len = len * 256 + b[off + i]!;
      off += k;
    }
    return { start: at, off, end: off + len };
  };
  const c = read(cert.raw, 0);
  const tbs = read(cert.raw, c.off);
  let p = tbs.off;
  for (let i = 0; i < 3; i++) p = read(cert.raw, p).end; // version, serial, sigAlg
  const iss = read(cert.raw, p);
  return cert.raw.subarray(iss.start, iss.end);
}

export interface SignOptions {
  genTimeMs: number;
  /** Accuracy in seconds (optional). */
  accuracyS?: number;
  /** Sign with a different hash in the imprint than requested. */
  imprint?: Buffer;
  /** Break the signature after signing. */
  corrupt?: boolean;
  nonce?: bigint;
}

/** A DER timestamp token (ContentInfo) over `hash` (SHA-256). */
export function testTimestamp(hash: Buffer, o: SignOptions): Buffer {
  const tst = SEQ(
    INT(1n),
    OID('1.2.3.4.5'),
    SEQ(SHA256, OCT(o.imprint ?? hash)),
    INT(BigInt(o.genTimeMs)),
    TIME(o.genTimeMs),
    ...(o.accuracyS ? [SEQ(INT(BigInt(o.accuracyS)))] : []),
    ...(o.nonce !== undefined ? [INT(o.nonce)] : []),
  );
  const attrs = [
    SEQ(OID('1.2.840.113549.1.9.3'), SET(OID('1.2.840.113549.1.9.16.1.4'))),
    SEQ(OID('1.2.840.113549.1.9.4'), SET(OCT(createHash('sha256').update(tst).digest()))),
    SEQ(
      OID('1.2.840.113549.1.9.16.2.47'),
      SET(SEQ(SEQ(SEQ(OCT(createHash('sha256').update(tsa.raw).digest()))))),
    ),
  ];
  const signedSet = SET(...attrs);
  const sig = sign('sha256', signedSet, tsaKey);
  if (o.corrupt) sig[sig.length - 1] = sig[sig.length - 1]! ^ 1;
  const signerInfo = SEQ(
    INT(1n),
    SEQ(issuerOf(tsa), INT(BigInt('0x' + tsa.serialNumber))),
    SHA256,
    tlv(0xa0, Buffer.concat(attrs)),
    SEQ(OID('1.2.840.113549.1.1.1'), NULL),
    OCT(sig),
  );
  const signedData = SEQ(
    INT(3n),
    SET(SHA256),
    SEQ(OID('1.2.840.113549.1.9.16.1.4'), tlv(0xa0, OCT(tst))),
    tlv(0xa0, Buffer.concat([tsa.raw, root.raw])),
    SET(signerInfo),
  );
  return SEQ(OID('1.2.840.113549.1.7.2'), tlv(0xa0, signedData));
}

/** Wrap a token in a granted TimeStampResp. */
export const testResponse = (token: Buffer) => SEQ(SEQ(INT(0n)), token);
