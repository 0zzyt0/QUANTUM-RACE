/**
 * TEST-ONLY RFC 3161 timestamp authority (QR-045 review G1). Signs tokens with
 * the throwaway CA in tests/helpers/tsa.ts (in-memory TEST-ONLY CA). Its own DER encoder on purpose,
 * so the verifier is not tested against itself.
 */
import {
  X509Certificate,
  createHash,
  generateKeyPairSync,
  sign,
  type KeyObject,
} from 'node:crypto';
import { spkiSha256, type TsaAnchor } from '@quantum-race/giveaway-engine';

// The TEST-ONLY CA is generated in memory for every test run: no private key
// is ever written to disk or committed (the repository is public).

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
const RSA_SHA256 = SEQ(OID('1.2.840.113549.1.1.11'), NULL);
const NAME = (cn: string) => SEQ(SET(SEQ(OID('2.5.4.3'), tlv(0x0c, Buffer.from(cn)))));
const EXT = (oid: string, critical: boolean, value: Buffer) =>
  SEQ(OID(oid), ...(critical ? [Buffer.from([1, 1, 0xff])] : []), OCT(value));

/** A minimal X.509 v3 certificate signed by `issuerKey`. */
function makeCert(o: {
  serial: bigint;
  issuer: string;
  subject: string;
  publicKey: KeyObject;
  issuerKey: KeyObject;
  ca: boolean;
}): X509Certificate {
  const exts = o.ca
    ? [
        EXT('2.5.29.19', true, SEQ(Buffer.from([1, 1, 0xff]))), // CA:TRUE
        EXT('2.5.29.15', true, tlv(3, Buffer.from([1, 0x06]))), // keyCertSign, cRLSign
      ]
    : [
        EXT('2.5.29.19', true, SEQ()),
        EXT('2.5.29.15', true, tlv(3, Buffer.from([7, 0x80]))), // digitalSignature
        EXT('2.5.29.37', true, SEQ(OID('1.3.6.1.5.5.7.3.8'))), // timeStamping
      ];
  const tbs = SEQ(
    tlv(0xa0, INT(2n)),
    INT(o.serial),
    RSA_SHA256,
    NAME(o.issuer),
    SEQ(TIME(Date.UTC(2020, 0, 1)), TIME(Date.UTC(2045, 11, 31))),
    NAME(o.subject),
    o.publicKey.export({ type: 'spki', format: 'der' }),
    tlv(0xa3, SEQ(...exts)),
  );
  const sig = sign('sha256', tbs, o.issuerKey);
  return new X509Certificate(SEQ(tbs, RSA_SHA256, tlv(3, Buffer.concat([Buffer.from([0]), sig]))));
}

const rootKeys = generateKeyPairSync('rsa', { modulusLength: 2048 });
const tsaKeys = generateKeyPairSync('rsa', { modulusLength: 2048 });
const ROOT_CN = 'QUANTUM RACE TEST-ONLY TSA Root';
const root = makeCert({
  serial: 1n,
  issuer: ROOT_CN,
  subject: ROOT_CN,
  publicKey: rootKeys.publicKey,
  issuerKey: rootKeys.privateKey,
  ca: true,
});
const tsa = makeCert({
  serial: 2n,
  issuer: ROOT_CN,
  subject: 'QUANTUM RACE TEST-ONLY TSA',
  publicKey: tsaKeys.publicKey,
  issuerKey: rootKeys.privateKey,
  ca: false,
});
const tsaKey = tsaKeys.privateKey;

/** Anchor for the TEST-ONLY root (only honoured under Vitest). */
export const TEST_TSA: TsaAnchor = {
  name: ROOT_CN,
  spkiSha256: spkiSha256(root),
};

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
