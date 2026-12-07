/**
 * QR-045 review G1: independent RFC 3161 timestamps for publication receipts.
 *
 * A timestamp token is a CMS SignedData produced by a public Time-Stamping
 * Authority (TSA, e.g. DigiCert, Sectigo, GlobalSign). It proves that a given
 * hash existed no later than the TSA's `genTime` (+ accuracy), independently of
 * the operator's clock, git dates or GitHub. Anyone can verify it offline with
 * the TSA certificate chain embedded in the token and a pinned trust anchor.
 *
 * Scope of this verifier (deliberately small, no dependencies):
 *  - DER only; TSTInfo with SHA-256/384/512 message imprint;
 *  - SignerInfo with signed attributes (contentType, messageDigest, and the
 *    ESS signing-certificate binding when present);
 *  - RSA PKCS#1 v1.5 and ECDSA signatures (RSASSA-PSS is refused);
 *  - chain from the signer up to a pinned anchor (by SPKI SHA-256), every
 *    certificate valid at genTime, intermediates are CAs, the signer has the
 *    timeStamping extended key usage.
 *  - Revocation (CRL/OCSP) is NOT checked: documented limit.
 */
import { X509Certificate, createHash, createPublicKey, verify as cryptoVerify } from 'node:crypto';
import { rootCertificates } from 'node:tls';
import { DomainError } from '@quantum-race/shared';

// ---------------------------------------------------------------------------
// Minimal DER
// ---------------------------------------------------------------------------

export interface Der {
  tag: number;
  /** Whole element (tag + length + value). */
  raw: Buffer;
  /** Value bytes. */
  value: Buffer;
  children: Der[];
}

const bad = (what: string): never => {
  throw new DomainError('INTEGRITY_ERROR', `timestamp: ${what}`);
};

function readElement(buf: Buffer, at: number, depth: number): Der {
  if (depth > 32) bad('nesting too deep');
  if (at + 2 > buf.length) bad('truncated');
  const tag = buf[at]!;
  if ((tag & 0x1f) === 0x1f) bad('high tag numbers not supported');
  let len = buf[at + 1]!;
  let off = at + 2;
  if (len & 0x80) {
    const n = len & 0x7f;
    if (n === 0 || n > 4 || off + n > buf.length) bad('bad length');
    len = 0;
    for (let i = 0; i < n; i++) len = len * 256 + buf[off + i]!;
    off += n;
  }
  const end = off + len;
  if (end > buf.length) bad('truncated value');
  const value = buf.subarray(off, end);
  const children: Der[] = [];
  if (tag & 0x20) {
    let p = 0;
    while (p < value.length) {
      const child = readElement(value, p, depth + 1);
      children.push(child);
      p += child.raw.length;
    }
  }
  return { tag, raw: buf.subarray(at, end), value, children };
}

export function parseDer(buf: Buffer): Der {
  const el = readElement(buf, 0, 0);
  if (el.raw.length !== buf.length) bad('trailing bytes');
  return el;
}

function oid(el: Der | undefined): string {
  if (!el || el.tag !== 0x06 || el.value.length === 0) return bad('expected an OID');
  const v = el.value;
  const parts: number[] = [];
  let n = 0;
  for (const b of v) {
    n = n * 128 + (b & 0x7f);
    if (!(b & 0x80)) {
      parts.push(n);
      n = 0;
    }
  }
  const first = parts.shift()!;
  return [
    Math.min(2, Math.floor(first / 40)),
    first - 40 * Math.min(2, Math.floor(first / 40)),
    ...parts,
  ].join('.');
}

function int(el: Der | undefined): bigint {
  if (!el || el.tag !== 0x02 || el.value.length === 0) return bad('expected an INTEGER');
  return (
    BigInt('0x' + el.value.toString('hex')) -
    (el.value[0]! & 0x80 ? 1n << BigInt(el.value.length * 8) : 0n)
  );
}

const child = (el: Der | undefined, i: number, tag?: number): Der => {
  const c = el?.children[i];
  if (!c || (tag !== undefined && c.tag !== tag)) return bad('unexpected structure');
  return c;
};

function enc(tag: number, value: Buffer): Buffer {
  const len = value.length;
  const head =
    len < 0x80
      ? Buffer.from([tag, len])
      : len < 0x100
        ? Buffer.from([tag, 0x81, len])
        : Buffer.from([tag, 0x82, len >> 8, len & 0xff]);
  return Buffer.concat([head, value]);
}
const seq = (...items: Buffer[]) => enc(0x30, Buffer.concat(items));
function encOid(dotted: string): Buffer {
  const [a, b, ...rest] = dotted.split('.').map(Number);
  const out = [a! * 40 + b!];
  for (const n of rest) {
    const bytes = [n & 0x7f];
    let x = Math.floor(n / 128);
    while (x > 0) {
      bytes.unshift((x & 0x7f) | 0x80);
      x = Math.floor(x / 128);
    }
    out.push(...bytes);
  }
  return enc(0x06, Buffer.from(out));
}
function encInt(n: bigint): Buffer {
  let hex = n.toString(16);
  if (hex.length % 2) hex = '0' + hex;
  let b = Buffer.from(hex, 'hex');
  if (b[0]! & 0x80) b = Buffer.concat([Buffer.from([0]), b]);
  return enc(0x02, b);
}

// ---------------------------------------------------------------------------
// OIDs and algorithms
// ---------------------------------------------------------------------------

const OID = {
  signedData: '1.2.840.113549.1.7.2',
  tstInfo: '1.2.840.113549.1.9.16.1.4',
  contentType: '1.2.840.113549.1.9.3',
  messageDigest: '1.2.840.113549.1.9.4',
  signingCert: '1.2.840.113549.1.9.16.2.12',
  signingCertV2: '1.2.840.113549.1.9.16.2.47',
  timeStamping: '1.3.6.1.5.5.7.3.8',
  rsa: '1.2.840.113549.1.1.1',
  rsaPss: '1.2.840.113549.1.1.10',
} as const;

const DIGESTS: Record<string, string> = {
  '2.16.840.1.101.3.4.2.1': 'sha256',
  '2.16.840.1.101.3.4.2.2': 'sha384',
  '2.16.840.1.101.3.4.2.3': 'sha512',
  '1.3.14.3.2.26': 'sha1', // only for the ESS v1 certificate hash
};
/** Signature algorithm → digest it implies (RSA PKCS#1 v1.5 and ECDSA). */
const SIG_DIGEST: Record<string, string | null> = {
  [OID.rsa]: null, // digest from the SignerInfo digestAlgorithm
  '1.2.840.113549.1.1.11': 'sha256',
  '1.2.840.113549.1.1.12': 'sha384',
  '1.2.840.113549.1.1.13': 'sha512',
  '1.2.840.10045.4.3.2': 'sha256',
  '1.2.840.10045.4.3.3': 'sha384',
  '1.2.840.10045.4.3.4': 'sha512',
};

const digest = (alg: string, data: Buffer) => createHash(alg).update(data).digest();

// ---------------------------------------------------------------------------
// Trust anchors (pinned by SubjectPublicKeyInfo SHA-256)
// ---------------------------------------------------------------------------

export interface TsaAnchor {
  name: string;
  spkiSha256: string;
}

/**
 * Roots accepted for official publication receipts, pinned by public key and
 * taken from the Mozilla root store shipped with Node/Electron (checked
 * 2026-12-07 against `tls.rootCertificates`). Each anchors a different
 * company's public timestamping hierarchy. Changing this list changes what
 * counts as evidence: reviewed commit only.
 */
export const TSA_ANCHORS: readonly TsaAnchor[] = [
  // DigiCert Trusted G4 TimeStamping CAs
  {
    name: 'DigiCert Trusted Root G4',
    spkiSha256: '59df317bfa9f4f0ab7ca514d7772296aa2c765b87664d08b96e57399e364729c',
  },
  // Sectigo Public Time Stamping Root R46 (cross-signed)
  {
    name: 'USERTrust RSA Certification Authority',
    spkiSha256: 'c784333d20bcd742b9fdc3236f4e509b8937070e73067e254dd3bf9c45bf4dde',
  },
  // GlobalSign Timestamping Root R45 (cross-signed)
  {
    name: 'GlobalSign Root CA - R6',
    spkiSha256: '682747f8ba621b87cdd3bc295ed5cabce722a1c0c0363d1d68b38928d2787f1e',
  },
  // SSL.com Timestamping Issuing RSA CA
  {
    name: 'SSL.com Root Certification Authority RSA',
    spkiSha256: 'd1c45377ebdcd618cd1651dc2e02c21d751e5aa9fcd1b3431ff6ecf6a31348fa',
  },
];

let anchorCertsCache: X509Certificate[] | null = null;
/** The pinned roots' certificates, from the platform's bundled Mozilla store. */
function anchorCerts(anchors: readonly TsaAnchor[]): X509Certificate[] {
  anchorCertsCache ??= rootCertificates.map((pem) => new X509Certificate(pem));
  const pins = new Set(anchors.map((a) => a.spkiSha256));
  return anchorCertsCache.filter((c) => pins.has(spkiSha256(c)));
}

/** Default public TSAs (independent companies), tried in order. */
export const DEFAULT_TSA_URLS: readonly string[] = [
  'http://timestamp.digicert.com',
  'http://timestamp.sectigo.com',
  'http://timestamp.globalsign.com/tsa/r6advanced1',
];

let testAnchors: readonly TsaAnchor[] = [];
/**
 * TEST-ONLY: add anchors for the automated tests. Ignored (and refused) outside
 * Vitest, so a running app only ever trusts {@link TSA_ANCHORS}.
 */
export function setTestTsaAnchors(anchors: readonly TsaAnchor[]): void {
  if (!process.env.VITEST) throw new DomainError('INTEGRITY_ERROR', 'test anchors outside tests');
  testAnchors = anchors;
}
/** Anchors in force: the pinned public roots (+ test anchors under Vitest only). */
export function activeTsaAnchors(): readonly TsaAnchor[] {
  return process.env.VITEST && testAnchors.length ? [...TSA_ANCHORS, ...testAnchors] : TSA_ANCHORS;
}

export const spkiSha256 = (cert: X509Certificate) =>
  createHash('sha256')
    .update(cert.publicKey.export({ type: 'spki', format: 'der' }))
    .digest('hex');

// ---------------------------------------------------------------------------
// Request / response
// ---------------------------------------------------------------------------

/** DER TimeStampReq for a SHA-256 hash, asking for the TSA certificates. */
export function timestampRequest(sha256: Buffer, nonce: bigint): Buffer {
  if (sha256.length !== 32) bad('hash must be SHA-256');
  return seq(
    encInt(1n),
    seq(seq(encOid('2.16.840.1.101.3.4.2.1'), Buffer.from([0x05, 0x00])), enc(0x04, sha256)),
    encInt(nonce),
    Buffer.from([0x01, 0x01, 0xff]), // certReq TRUE
  );
}

/** Extract the token (ContentInfo DER) from a granted TimeStampResp. */
export function tokenFromResponse(resp: Buffer): Buffer {
  const root = parseDer(resp);
  const status = int(child(child(root, 0, 0x30), 0, 0x02));
  if (status !== 0n && status !== 1n) bad(`not granted (status ${status})`);
  return child(root, 1, 0x30).raw;
}

// ---------------------------------------------------------------------------
// Verification
// ---------------------------------------------------------------------------

export interface VerifiedTimestamp {
  /** TSA time (ms since epoch). */
  genTimeMs: number;
  /** genTime + declared accuracy: the latest instant the hash can be dated to. */
  latestMs: number;
  /** TSA signer certificate subject CN. */
  tsa: string;
  /** Matching pinned anchor. */
  anchor: string;
  serial: string;
  nonce: string | null;
  policy: string;
}

/**
 * genTime and the width of its last digit: a TSA that writes whole seconds may
 * have truncated up to 999 ms, so the "latest" bound adds that resolution.
 */
function generalizedTime(el: Der): { ms: number; resolution: number } {
  if (el.tag !== 0x18) bad('genTime');
  const s = el.value.toString('ascii');
  const m = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(?:\.(\d{1,6}))?Z$/.exec(s);
  if (!m) return bad('genTime format');
  const frac = m[7] ?? '';
  const ms = frac ? Math.floor(Number(`0.${frac}`) * 1000) : 0;
  const resolution = frac.length >= 3 ? 1 : 10 ** (3 - frac.length);
  return { ms: Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!, +m[4]!, +m[5]!, +m[6]!, ms), resolution };
}

function accuracyMs(el: Der | undefined): number {
  if (!el || el.tag !== 0x30) return 0;
  let ms = 0;
  for (const c of el.children) {
    if (c.tag === 0x02) ms += Number(int(c)) * 1000;
    else if (c.tag === 0x80) ms += Number(BigInt('0x' + (c.value.toString('hex') || '0')));
    else if (c.tag === 0x81)
      ms += Math.ceil(Number(BigInt('0x' + (c.value.toString('hex') || '0'))) / 1000);
  }
  return ms;
}

const cn = (subject: string) => /(?:^|\n)CN=([^\n]+)/.exec(subject)?.[1] ?? subject;

/**
 * Verify a timestamp token for `expected` (the hashed data's digest, with the
 * algorithm declared in the token — SHA-256 for our receipts).
 */
export function verifyTimestampToken(
  token: Buffer,
  expectedSha256: Buffer,
  anchors: readonly TsaAnchor[] = activeTsaAnchors(),
): VerifiedTimestamp {
  const ci = parseDer(token);
  if (oid(child(ci, 0)) !== OID.signedData) bad('not SignedData');
  const sd = child(child(ci, 1, 0xa0), 0, 0x30);
  const encap = child(sd, 2, 0x30);
  if (oid(child(encap, 0)) !== OID.tstInfo) bad('not a TSTInfo');
  const tstBytes = child(child(encap, 1, 0xa0), 0, 0x04).value;
  const tst = parseDer(Buffer.from(tstBytes));

  // TSTInfo
  const policy = oid(child(tst, 1));
  const imprint = child(tst, 2, 0x30);
  const imprintAlg = DIGESTS[oid(child(child(imprint, 0, 0x30), 0))];
  if (imprintAlg !== 'sha256') bad('message imprint must be SHA-256');
  if (!child(imprint, 1, 0x04).value.equals(expectedSha256)) bad('hash does not match');
  const serial = int(child(tst, 3)).toString(16);
  const gen = generalizedTime(child(tst, 4));
  const genTimeMs = gen.ms;
  let accuracy = 0;
  let nonce: string | null = null;
  for (const c of tst.children.slice(5)) {
    if (c.tag === 0x30) accuracy = accuracyMs(c);
    else if (c.tag === 0x02) nonce = int(c).toString(16);
  }

  // Certificates in the token
  const certs: X509Certificate[] = [];
  let signerInfos: Der | null = null;
  for (const c of sd.children.slice(3)) {
    if (c.tag === 0xa0) for (const x of c.children) certs.push(new X509Certificate(x.raw));
    else if (c.tag === 0x31) signerInfos = c;
  }
  if (!signerInfos || signerInfos.children.length !== 1) bad('exactly one signer expected');
  const si = signerInfos!.children[0]!;
  const sid = child(si, 1);
  const digestAlg = DIGESTS[oid(child(child(si, 2, 0x30), 0))];
  if (!digestAlg || digestAlg === 'sha1') bad('signer digest not accepted');
  const attrs = child(si, 3, 0xa0);
  const sigAlgOid = oid(child(child(si, 4, 0x30), 0));
  if (sigAlgOid === OID.rsaPss || !(sigAlgOid in SIG_DIGEST))
    bad('signature algorithm not accepted');
  const sigDigest = SIG_DIGEST[sigAlgOid] ?? digestAlg!;
  const signature = child(si, 5, 0x04).value;

  // Signer certificate: IssuerAndSerialNumber or [0] SubjectKeyIdentifier.
  let signer: X509Certificate | undefined;
  if (sid.tag === 0x30) {
    const sn = int(child(sid, 1)).toString(16).toUpperCase();
    const issuerDer = child(sid, 0, 0x30).raw;
    signer = certs.find(
      (c) =>
        BigInt('0x' + c.serialNumber)
          .toString(16)
          .toUpperCase() === sn && tbsField(c, 'issuer').raw.equals(issuerDer),
    );
  } else if (sid.tag === 0x80) {
    signer = certs.find((c) => subjectKeyId(c)?.equals(sid.value));
  }
  if (!signer) return bad('signer certificate not in token');

  // Signed attributes
  let contentType = '';
  let md: Buffer | null = null;
  let essHash: { alg: string; hash: Buffer } | null = null;
  for (const a of attrs.children) {
    const type = oid(child(a, 0));
    const val = child(child(a, 1, 0x31), 0);
    if (type === OID.contentType) contentType = oid(val);
    else if (type === OID.messageDigest) md = Buffer.from(val.value);
    else if (type === OID.signingCertV2 || type === OID.signingCert) {
      const certId = child(child(val, 0, 0x30), 0, 0x30);
      if (type === OID.signingCert)
        essHash = { alg: 'sha1', hash: Buffer.from(child(certId, 0, 0x04).value) };
      else {
        const first = child(certId, 0);
        essHash =
          first.tag === 0x30
            ? {
                alg: DIGESTS[oid(child(first, 0))] ?? bad('ESS hash algorithm'),
                hash: Buffer.from(child(certId, 1, 0x04).value),
              }
            : { alg: 'sha256', hash: Buffer.from(first.value) };
      }
    }
  }
  if (contentType !== OID.tstInfo) bad('content type attribute');
  if (!md || !md.equals(digest(digestAlg!, Buffer.from(tstBytes)))) bad('message digest attribute');
  if (essHash && !digest(essHash.alg, signer.raw).equals(essHash.hash))
    bad('signing certificate binding');

  // Signature over the DER SET of the signed attributes.
  const signedAttrs = Buffer.from(attrs.raw);
  signedAttrs[0] = 0x31;
  const key = createPublicKey(signer.publicKey.export({ type: 'spki', format: 'pem' }));
  if (!cryptoVerify(sigDigest, signedAttrs, key, signature)) bad('signature');

  // Signer: timestamping EKU, valid at genTime; chain up to a pinned anchor.
  if (!(signer.keyUsage ?? []).includes(OID.timeStamping)) bad('signer is not a TSA certificate');
  const validAt = (c: X509Certificate) =>
    Date.parse(c.validFrom) <= genTimeMs && genTimeMs <= Date.parse(c.validTo);
  const pool = [...certs, ...anchorCerts(anchors)];
  let cur = signer;
  for (let hops = 0; hops < 6; hops++) {
    if (!validAt(cur)) bad('certificate not valid at genTime');
    const pin = anchors.find((a) => a.spkiSha256 === spkiSha256(cur));
    if (pin && cur !== signer) {
      return {
        genTimeMs,
        latestMs: genTimeMs + accuracy + gen.resolution - 1,
        tsa: cn(signer.subject),
        anchor: pin.name,
        serial,
        nonce,
        policy,
      };
    }
    const parent = pool.find(
      (p) =>
        p !== cur &&
        !p.publicKey.equals(cur.publicKey) &&
        cur.checkIssued(p) &&
        cur.verify(p.publicKey),
    );
    if (!parent) bad('chain does not reach a trusted timestamping root');
    if (!parent!.ca) bad('issuer is not a CA');
    cur = parent!;
  }
  return bad('chain too long');
}

/** A field of the TBSCertificate (handles the optional [0] version). */
function tbsField(c: X509Certificate, name: 'issuer' | 'extensions'): Der {
  const tbs = child(parseDer(c.raw), 0, 0x30);
  const off = tbs.children[0]?.tag === 0xa0 ? 1 : 0;
  if (name === 'issuer') return child(tbs, 2 + off, 0x30);
  return tbs.children.find((x) => x.tag === 0xa3) ?? bad('no extensions');
}

/** subjectKeyIdentifier extension value, if present. */
function subjectKeyId(c: X509Certificate): Buffer | null {
  try {
    for (const ext of child(tbsField(c, 'extensions'), 0, 0x30).children) {
      if (oid(child(ext, 0)) === '2.5.29.14') {
        const octets = child(ext, ext.children.length - 1, 0x04).value;
        return Buffer.from(parseDer(Buffer.from(octets)).value);
      }
    }
  } catch {
    /* no extension */
  }
  return null;
}
