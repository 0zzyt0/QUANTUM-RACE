# ADR-0005: Weighted draw protocol v1

Status: PROPOSED — QR-004. Requires Claude review and owner approval before production. QR-005 (engine) and QR-006 (independent verifier) MUST implement independently.

## Invariants

One official draw per drawId; one committed seed, one immutable eligibility snapshot, one preselected beacon round, one persisted outcome. No animation input affects odds. With positive integer weights w, P(i)=w_i/sum(w). No prize draw without verified public beacon. Demo fixtures cannot be accepted as official proof.

## Types and canonical snapshot

All byte strings are bytes, not hex text unless stated. Hash is SHA-256. Hex fields in JSON use lowercase, no 0x prefix, exact lengths. Integers in public JSON are canonical decimal strings (ASCII, no sign, leading zero, exponent, or whitespace; zero allowed only where specified). Draw ID matches [a-z0-9][a-z0-9-]{0,63}; alias matches [A-Z0-9][A-Z0-9-]{0,63}. Require unique aliases and one row per eligible user; reject duplicates rather than combine. No usernames/Twitch IDs in public data. Current alias generator needs uniqueness enforcement before snapshotting (QR-002 finding). Positive weights and total <= 9223372036854775807 (signed SQLite 64-bit max); BigInt/exact SQL integers end-to-end, or refuse values outside the supported exact application range. Never silently convert to Number. Exclude zero weights before locking, reject empty snapshot. Sort aliases by ascending ASCII bytes, not locale. Snapshot UTF-8 bytes exactly:

    QR-SNAPSHOT-V1\n
    drawId\n
    ALIAS<TAB>weight\n
    ...

Here \\n is one LF byte 0a, TAB is byte 09; no BOM, CR, spaces, blank lines, or escaping. Final LF mandatory. snapshotHash=SHA256(snapshot bytes). Example for vector-03: "QR-SNAPSHOT-V1\nvector-03\nPILOT-1\t1\nPILOT-2\t1\n". Snapshot and private alias-user mapping are immutable, transactionally captured from reconciled ledger after cutoff; public hash and alias/weight list published before target beacon release. Participants should be able to check their alias and weight before the draw.

## Commitment and timing

Generate exactly 32 random bytes with node:crypto randomBytes(32). C=SHA256(raw seed), not SHA256(hex). Publish a single manifest before the fixed entry cutoff to Twitch chat, Discord and GitHub (durable public timestamped record); include version, unique drawId, C, rules/eligibility and prize, cutoffUnixMs, scheduled drawUnixMs, chain hash, target round, failure policy, and public alias lookup procedure. Bind these fields in the public record; reject duplicate commitments for a drawId. Store seed securely before publication, not in renderer or OBS, never in the repo before reveal. State ordering: precommit before cutoff; lock snapshot at cutoff, publish snapshot hash and list; DRAW_COMMITTED marks both publications confirmed, not initial seed generation. No backdating, changing cutoff/round/seed, or editing the manifest. Cancel visibly if snapshot publication misses beacon release. Do not select a new round.

## Beacon

Pin League of Entropy quicknet chain hash 52db9ba70e0cc0f6eaf7803dd07447a1f5477735fd3f661792ba94600c84e971; genesis 1692803367 Unix seconds; period 3 seconds; scheme bls-unchained-g1-rfc9380. Pin chain public key 83cf0f2896adee7eb8b5f01fcad3912212c437e0073e911fb90022d3e760183c8c4b450b6a0a6c3ac6a5776a2d1064510d1fec758c921cc22b0e17e63aaf4bcb5ed66304de9cf809bd274ca73bab4af5a6e9c76a4bc09e76eae8991ef5ece45a. QR-007 must cross-check the pinned metadata against official chain-info and add a real signed fixture before release. Reference: https://drand.love/developer and https://docs.drand.love/docs/specification/.
Round 1 is at genesis. Let t=max(cutoffUnixMs+120000, scheduledDrawUnixMs). Select the first round with release time strictly greater than t: r=floor((t-1692803367000)/3000)+2. Reject negative time/r out of uint64 range. Compute at precommit, publish r. Verify exact r and pinned chain's BLS signature with a maintained drand client; verify randomness equals SHA256(raw signature) (32 bytes). Do not trust relay JSON randomness alone. Retry SAME round from independent relays for up to 24h after its scheduled release; no fallback to local-only, alternate round, new seed, or late snapshot. If unavailable, invalid, or missed publication: publicly record failure/cancellation, reveal seed if available, retain commitment and snapshot, no automatic reroll. Owner must resolve under prepublished rules. A dishonest operator can still abort, omit entrants or control the host; public timestamps, ledger reconciliation and participant checks mitigate, not eliminate, this.

## Draw algorithm

Let S be the seed bytes, H the snapshot hash bytes, R verified beacon randomness bytes, CHash the decoded 32-byte chain hash, r the round. U64BE is exactly eight bytes unsigned big-endian. For counter c=0,1,..., derive:

    block = HMAC-SHA256(key=S, message=ASCII("QR-DRAW-V1") || 0x00 || CHash || U64BE(r) || H || R || U64BE(c))
    x = unsigned big-endian integer(block)
    N = sum(weights)
    M = 2^256
    L = M - (M mod N)
    if x >= L: increment counter, retry
    otherwise index = x mod N

Reject counter overflow rather than wrap. Use BigInt or equivalent; no floats and no cosmetic RNG. Iterate canonical rows with cumulative weight; winner is first row whose exclusive upper bound is greater than index. Intervals [lower, upper). Persist official result, snapshot, proof, counter and index atomically, before starting graphics. Crash/replay loads same result. Separate cinematic seed never influences official algorithm.

## Verification envelope (JSON v1)

Required exact fields: schemaVersion ("1"), algorithm ("QR-DRAW-V1"), drawId, commitment, seed, cutoffUnixMs, scheduledDrawUnixMs, snapshotHash, participants (array of objects {alias, weight}, sorted ASCII), totalTickets, beacon (object {chainHash, round, randomness, signature}), counter, index, winnerAlias. All numeric values are decimal strings, hex as above (signature length per pinned scheme, 48 bytes). Add publication records separately: manifest and snapshot public URLs/IDs and observed timestamps; verify against independent public copies, do not trust self-asserted dates. Optional rulesHash (hash of externally published rules bytes) must be checked against the public manifest if used. Reject unknown schema/algorithm versions, malformed or duplicate keys, missing fields, wrong order/duplicates, invalid signature, invalid round, inconsistent total, commitment, snapshot hash, counter/index or winner. Verify independently by recomputing from counter zero, never accept a supplied counter as a starting point. Cap input size and report structural errors distinctly. Return separate statuses: math valid/invalid; beacon signature valid/invalid; publication independently checked/unconfirmed. Never display fully verified if only arithmetic passed. Do not disclose private identifiers. External timestamp verification may require human review in v1.

## Test vectors

See draw-v1-vectors.md (synthetic beacon bytes, core algorithm only). Also reject zero/negative/noncanonical weights, duplicate alias, empty snapshot, unsorted envelope, invalid hex, changed draw ID, modified weight, wrong seed, wrong chain/round/signature, modified index/counter/winner, total overflow and late publication. Verify order invariance when constructing snapshot from unordered source rows; require sorted published envelope. QR-005 and QR-006 must each consume the same fixtures, not import each other's algorithm. Production integration must additionally test a real signed beacon, mismatched proof, publication deadlines, crash recovery and no rerolls.

## Review and next

Claude: review exact bytes and round rule; implement QR-005 after approval. ChatGPT: implement QR-006 separately. Owner approval required. No production authorization from this proposed ADR.
