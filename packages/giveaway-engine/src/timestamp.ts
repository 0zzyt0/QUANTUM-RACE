/**
 * QR-045 review G1/H1: RFC 3161 timestamps for publication receipts.
 *
 * A timestamp token is a CMS SignedData produced by a public Time-Stamping
 * Authority (TSA). It is evidence that a hash EXISTED no later than the TSA's
 * `genTime` (+ accuracy), independently of the operator's clock, git dates or
 * GitHub. It is NOT evidence that anything was publicly visible at that time.
 *
 * This is a deliberately small, strict SUBSET validator — not a complete
 * RFC 3161 / RFC 5652 / RFC 5280 implementation. It fails closed on anything
 * outside the subset:
 *  - strict DER (minimal lengths and integers, no trailing bytes);
 *  - TSTInfo v1 with fields in order and no extensions, SHA-256 imprint,
 *    a valid calendar genTime, accuracy either declared (0 ≤ s, 1–999 ms/µs,
 *    no duplicates) or bounded by a pinned TSA policy ({@link POLICY_ACCURACY_MS});
 *  - SignedData v1/v3, exactly one SignerInfo with signed attributes, each of
 *    contentType, messageDigest and ESS signing-certificate (v1 or v2)
 *    present exactly once with exactly one value;
 *  - RSA PKCS#1 v1.5 or ECDSA with SHA-256/384/512 (PSS and SHA-1 refused);
 *  - signer: EKU extension critical and exactly {timeStamping}, keyUsage
 *    (if present) digitalSignature/nonRepudiation only, not a CA;
 *  - path: each issuer verified, CA:TRUE with keyCertSign, pathLenConstraint
 *    respected, EKU (if present) allows timeStamping, no unknown critical
 *    extension, every certificate valid at genTime (point-in-time validation),
 *    ending at a pinned anchor (SPKI SHA-256).
 *  - NOT done: revocation (CRL/OCSP), name constraints (a certificate that
 *    carries them is refused), policy processing. Anchors change only by a
 *    reviewed release; receipts list the anchors used so old records can be
 *    re-verified with the release that produced them.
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
    if (buf[off] === 0) bad('non-minimal length');
    len = 0;
    for (let i = 0; i < n; i++) len = len * 256 + buf[off + i]!;
    if (len < 0x80) bad('non-minimal length');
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

function int(el: Der | undefined, tag = 0x02): bigint {
  if (!el || el.tag !== tag || el.value.length === 0) return bad('expected an INTEGER');
  const v = el.value;
  if (v.length > 1 && ((v[0] === 0 && !(v[1]! & 0x80)) || (v[0] === 0xff && v[1]! & 0x80))) {
    bad('non-minimal INTEGER');
  }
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

/**
 * Accuracy assumed when a token does not declare one, per pinned TSA policy
 * (RFC 3161 §2.4.2 lets the policy define it). Deliberately conservative —
 * NOT the vendors' own figures: our own bound, so a token is only accepted
 * when genTime + this bound is still before the deadline. Unknown policy
 * without a declared accuracy → refused.
 */
export const POLICY_ACCURACY_MS: Readonly<Record<string, number>> = {
  '2.16.840.1.114412.7.1': 60_000, // DigiCert
  '1.3.6.1.4.1.6449.2.1.1': 60_000, // Sectigo
};
/** Declared accuracies above this are refused (nonsense for our deadlines). */
export const MAX_ACCURACY_MS = 60_000;

export interface VerifiedTimestamp {
  /** TSA time (ms since epoch). */
  genTimeMs: number;
  /** genTime + accuracy (declared or policy bound) + truncation resolution. */
  latestMs: number;
  /** TSA signer certificate subject CN. */
  tsa: string;
  /** Matching pinned anchor. */
  anchor: string;
  serial: string;
  nonce: string | null;
  policy: string;
}

const DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
const leap = (y: number) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;

/**
 * genTime (strict DER GeneralizedTime, real calendar date) and the width of
 * its last digit: a TSA writing whole seconds may have truncated up to 999 ms.
 */
function generalizedTime(el: Der): { ms: number; resolution: number } {
  if (el.tag !== 0x18) bad('genTime');
  const s = el.value.toString('ascii');
  const m = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(?:\.(\d*[1-9]))?Z$/.exec(s);
  if (!m) return bad('genTime format');
  const [y, mo, d, h, mi, se] = [1, 2, 3, 4, 5, 6].map((k) => Number(m[k]));
  const dim = mo === 2 && leap(y!) ? 29 : DAYS[mo! - 1];
  if (!dim || d! < 1 || d! > dim || h! > 23 || mi! > 59 || se! > 59 || y! < 2000 || y! > 2100) {
    bad('genTime is not a valid date');
  }
  const frac = m[7] ?? '';
  if (frac.length > 6) bad('genTime precision');
  const ms = frac ? Math.floor(Number(`0.${frac}`) * 1000) : 0;
  const resolution = frac.length >= 3 ? 1 : 10 ** (3 - frac.length);
  return { ms: Date.UTC(y!, mo! - 1, d!, h!, mi!, se!, ms), resolution };
}

/** Declared Accuracy in ms, strictly (RFC 3161 §2.4.2). */
function accuracyMs(el: Der): number {
  let seconds = 0n;
  let millis = 0n;
  let micros = 0n;
  let last = -1;
  for (const c of el.children) {
    const rank = c.tag === 0x02 ? 0 : c.tag === 0x80 ? 1 : c.tag === 0x81 ? 2 : -1;
    if (rank <= last) bad('accuracy fields out of order or duplicated');
    last = rank;
    const v = int(c, c.tag);
    if (rank === 0) {
      if (v < 0n) bad('negative accuracy');
      seconds = v;
    } else if (v < 1n || v > 999n) bad('accuracy millis/micros out of range');
    else if (rank === 1) millis = v;
    else micros = v;
  }
  const total = seconds * 1000n + millis + (micros > 0n ? 1n : 0n);
  if (total > BigInt(MAX_ACCURACY_MS)) bad('accuracy too coarse');
  return Number(total);
}

const cn = (subject: string) => /(?:^|\n)CN=([^\n]+)/.exec(subject)?.[1] ?? subject;

// --- X.509 extension view ---------------------------------------------------

const EXT = {
  basicConstraints: '2.5.29.19',
  keyUsage: '2.5.29.15',
  extKeyUsage: '2.5.29.37',
  anyEku: '2.5.29.37.0',
  nameConstraints: '2.5.29.30',
} as const;
/** Extensions we understand; any other one marked critical is refused. */
const KNOWN_CRITICAL = new Set<string>([EXT.basicConstraints, EXT.keyUsage, EXT.extKeyUsage]);

interface CertView {
  cert: X509Certificate;
  ca: boolean;
  pathLen: number | null;
  /** KeyUsage bits as a number (bit 0 = digitalSignature … bit 8), or null if absent. */
  keyUsage: number | null;
  eku: { critical: boolean; oids: string[] } | null;
}

function viewOf(cert: X509Certificate): CertView {
  const tbs = child(parseDer(cert.raw), 0, 0x30);
  const extsEl = tbs.children.find((x) => x.tag === 0xa3);
  const seen = new Set<string>();
  const v: CertView = { cert, ca: false, pathLen: null, keyUsage: null, eku: null };
  for (const ext of extsEl ? child(extsEl, 0, 0x30).children : []) {
    const id = oid(child(ext, 0));
    if (seen.has(id)) bad('duplicate certificate extension');
    seen.add(id);
    const critical =
      ext.children.length === 3 && ext.children[1]!.tag === 0x01 && ext.children[1]!.value[0] !== 0;
    const value = parseDer(Buffer.from(child(ext, ext.children.length - 1, 0x04).value));
    if (critical && !KNOWN_CRITICAL.has(id)) bad(`unknown critical extension ${id}`);
    if (id === EXT.nameConstraints) bad('name constraints not supported');
    if (id === EXT.basicConstraints) {
      for (const c of value.children) {
        if (c.tag === 0x01) v.ca = c.value[0] !== 0;
        else if (c.tag === 0x02) v.pathLen = Number(int(c));
      }
    } else if (id === EXT.keyUsage) {
      if (value.tag !== 0x03 || value.value.length < 1) bad('keyUsage');
      let bits = 0;
      for (let i = 1; i < value.value.length && i <= 2; i++)
        bits |= value.value[i]! << (8 * (i - 1));
      // bit k of the BIT STRING (MSB first) → mask with 0x80 >> k on byte 1, etc.
      v.keyUsage = bits;
    } else if (id === EXT.extKeyUsage) {
      v.eku = { critical, oids: value.children.map((c) => oid(c)) };
    }
  }
  return v;
}
const KU_DIGITAL_SIGNATURE = 0x80;
const KU_NON_REPUDIATION = 0x40;
const KU_KEY_CERT_SIGN = 0x04;

/**
 * Verify a timestamp token over `expectedSha256` (strict subset, see header).
 */
export function verifyTimestampToken(
  token: Buffer,
  expectedSha256: Buffer,
  anchors: readonly TsaAnchor[] = activeTsaAnchors(),
): VerifiedTimestamp {
  const ci = parseDer(token);
  if (ci.tag !== 0x30 || ci.children.length !== 2) bad('ContentInfo');
  if (oid(child(ci, 0)) !== OID.signedData) bad('not SignedData');
  const wrapper = child(ci, 1, 0xa0);
  if (wrapper.children.length !== 1) bad('SignedData wrapper');
  const sd = child(wrapper, 0, 0x30);
  const sdVersion = int(child(sd, 0));
  if (sdVersion !== 1n && sdVersion !== 3n) bad('SignedData version');
  const digestAlgs = child(sd, 1, 0x31).children.map((a) => DIGESTS[oid(child(a, 0))]);
  const encap = child(sd, 2, 0x30);
  if (encap.children.length !== 2 || oid(child(encap, 0)) !== OID.tstInfo) bad('not a TSTInfo');
  const eContent = child(encap, 1, 0xa0);
  if (eContent.children.length !== 1) bad('eContent');
  const tstBytes = Buffer.from(child(eContent, 0, 0x04).value);
  const tst = parseDer(tstBytes);

  // TSTInfo: version, policy, imprint, serial, genTime, then optional fields in order.
  if (tst.tag !== 0x30 || int(child(tst, 0)) !== 1n) bad('TSTInfo version');
  const policy = oid(child(tst, 1));
  const imprint = child(tst, 2, 0x30);
  const imprintAlg = child(imprint, 0, 0x30);
  if (DIGESTS[oid(child(imprintAlg, 0))] !== 'sha256') bad('message imprint must be SHA-256');
  if (
    imprintAlg.children.length > 2 ||
    (imprintAlg.children[1] && imprintAlg.children[1].tag !== 0x05)
  ) {
    bad('imprint algorithm parameters');
  }
  if (!child(imprint, 1, 0x04).value.equals(expectedSha256)) bad('hash does not match');
  const serialInt = int(child(tst, 3));
  if (serialInt <= 0n) bad('serial number');
  const serial = serialInt.toString(16);
  const gen = generalizedTime(child(tst, 4));
  const genTimeMs = gen.ms;
  let accuracy: number | null = null;
  let nonce: string | null = null;
  const order = [0x30, 0x01, 0x02, 0xa0, 0xa1];
  let pos = -1;
  for (const c of tst.children.slice(5)) {
    const at = order.indexOf(c.tag);
    if (at <= pos) bad('TSTInfo optional fields out of order or duplicated');
    pos = at;
    if (c.tag === 0x30) accuracy = accuracyMs(c);
    else if (c.tag === 0x01) {
      if (c.value.length !== 1 || c.value[0] === 0)
        bad('ordering must be absent (DER default FALSE)');
    } else if (c.tag === 0x02) nonce = int(c).toString(16);
    else if (c.tag === 0xa1) bad('TSTInfo extensions not supported');
  }
  if (accuracy === null) {
    const bound = POLICY_ACCURACY_MS[policy];
    if (bound === undefined) bad('accuracy unknown for this TSA policy');
    accuracy = bound!;
  }

  // Certificates and the single signer.
  const certs: X509Certificate[] = [];
  let signerInfos: Der | null = null;
  for (const c of sd.children.slice(3)) {
    if (c.tag === 0xa0) for (const x of c.children) certs.push(new X509Certificate(x.raw));
    else if (c.tag === 0xa1)
      continue; // CRLs: carried, not used (no revocation checking)
    else if (c.tag === 0x31 && !signerInfos) signerInfos = c;
    else bad('SignedData structure');
  }
  if (!signerInfos || signerInfos.children.length !== 1) bad('exactly one signer expected');
  const si = signerInfos!.children[0]!;
  const siVersion = int(child(si, 0));
  const sid = child(si, 1);
  if ((siVersion === 1n) !== (sid.tag === 0x30) || (siVersion === 3n) !== (sid.tag === 0x80)) {
    bad('SignerInfo version / identifier');
  }
  const digestAlg = DIGESTS[oid(child(child(si, 2, 0x30), 0))];
  if (!digestAlg || digestAlg === 'sha1') bad('signer digest not accepted');
  if (!digestAlgs.includes(digestAlg)) bad('signer digest not declared in SignedData');
  const attrs = child(si, 3, 0xa0);
  const sigAlgOid = oid(child(child(si, 4, 0x30), 0));
  if (sigAlgOid === OID.rsaPss || !(sigAlgOid in SIG_DIGEST))
    bad('signature algorithm not accepted');
  const sigDigest = SIG_DIGEST[sigAlgOid] ?? digestAlg!;
  const signature = child(si, 5, 0x04).value;
  if (si.children.length > 7 || (si.children[6] && si.children[6].tag !== 0xa1)) bad('SignerInfo');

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
  } else {
    signer = certs.find((c) => subjectKeyId(c)?.equals(sid.value));
  }
  if (!signer) return bad('signer certificate not in token');

  // Signed attributes: each required attribute exactly once, with one value.
  const byType = new Map<string, Der>();
  for (const a of attrs.children) {
    const type = oid(child(a, 0));
    if (byType.has(type)) bad('duplicate signed attribute');
    const values = child(a, 1, 0x31);
    if (values.children.length !== 1) bad('signed attribute must have exactly one value');
    byType.set(type, values.children[0]!);
  }
  const ct = byType.get(OID.contentType);
  const md = byType.get(OID.messageDigest);
  const essV2 = byType.get(OID.signingCertV2);
  const essV1 = byType.get(OID.signingCert);
  if (!ct || oid(ct) !== OID.tstInfo) bad('content type attribute');
  if (!md || md.tag !== 0x04 || !Buffer.from(md.value).equals(digest(digestAlg!, tstBytes))) {
    bad('message digest attribute');
  }
  // ESS signing-certificate: at least one of v1/v2; every one present must bind the signer.
  if (!essV1 && !essV2) bad('ESS signing-certificate attribute required');
  const essHashes: Array<{ alg: string; hash: Buffer }> = [];
  if (essV1) {
    const certId = child(child(essV1, 0, 0x30), 0, 0x30);
    essHashes.push({ alg: 'sha1', hash: Buffer.from(child(certId, 0, 0x04).value) });
  }
  if (essV2) {
    const certId = child(child(essV2, 0, 0x30), 0, 0x30);
    const first = child(certId, 0);
    essHashes.push(
      first.tag === 0x30
        ? {
            alg: DIGESTS[oid(child(first, 0))] ?? bad('ESS hash algorithm'),
            hash: Buffer.from(child(certId, 1, 0x04).value),
          }
        : { alg: 'sha256', hash: Buffer.from(first.value) },
    );
  }
  for (const e of essHashes) {
    if (!digest(e.alg, signer.raw).equals(e.hash)) bad('signing certificate binding');
  }

  // Signature over the DER SET of the signed attributes.
  const signedAttrs = Buffer.from(attrs.raw);
  signedAttrs[0] = 0x31;
  const key = createPublicKey(signer.publicKey.export({ type: 'spki', format: 'pem' }));
  if (!cryptoVerify(sigDigest, signedAttrs, key, signature)) bad('signature');

  // Signer certificate profile (RFC 3161 §2.3).
  const leaf = viewOf(signer);
  if (leaf.ca) bad('signer is a CA');
  if (
    !leaf.eku ||
    !leaf.eku.critical ||
    leaf.eku.oids.length !== 1 ||
    leaf.eku.oids[0] !== OID.timeStamping
  ) {
    bad('signer EKU must be critical and exactly timeStamping');
  }
  if (
    leaf.keyUsage !== null &&
    (leaf.keyUsage & (KU_DIGITAL_SIGNATURE | KU_NON_REPUDIATION)) === 0
  ) {
    bad('signer keyUsage');
  }

  // Path up to a pinned anchor.
  const validAt = (c: X509Certificate) =>
    Date.parse(c.validFrom) <= genTimeMs && genTimeMs <= Date.parse(c.validTo);
  const pool = [...certs, ...anchorCerts(anchors)];
  let cur = signer;
  let intermediates = 0;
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
    // CA certificates strictly between `parent` and the signer (RFC 5280 pathLen).
    if (cur !== signer) intermediates++;
    const pv = viewOf(parent!);
    const parentIsAnchor = anchors.some((a) => a.spkiSha256 === spkiSha256(parent!));
    if (!pv.ca) bad('issuer is not a CA');
    if (pv.keyUsage !== null && (pv.keyUsage & KU_KEY_CERT_SIGN) === 0)
      bad('issuer cannot sign certificates');
    if (pv.pathLen !== null && intermediates > pv.pathLen) bad('path length constraint');
    if (
      !parentIsAnchor &&
      pv.eku &&
      !pv.eku.oids.some((o) => o === OID.timeStamping || o === EXT.anyEku)
    ) {
      bad('issuer EKU does not allow timestamping');
    }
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
