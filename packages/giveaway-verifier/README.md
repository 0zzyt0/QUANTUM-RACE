# Independent giveaway verifier (QR-006)

Read-only implementation of QR-DRAW-V1, envelope schema v2 (Twitch login).
It does not import the giveaway engine, database, race engine or Electron.
The BLS primitive uses the same pinned noble/curves dependency as the engine;
the protocol framing, parsing, SHA-256, HMAC and selection are independent.

## CLI

```sh
pnpm --filter @quantum-race/giveaway-verifier verify ../../tests/fixtures/draw-v1-real-demo-envelope.json
```

The path is relative to the package working directory. Exit 0 means math and
beacon signature valid; 1 invalid/unverified proof; 2 input/usage error.
Publication is always unconfirmed by this tool.

## Browser

```sh
pnpm --filter @quantum-race/giveaway-verifier dev
pnpm --filter @quantum-race/giveaway-verifier build
```

Serve the built dist from localhost or HTTPS (Web Crypto requires a secure
context). Select the JSON proof. The file is processed in memory; no upload or
external relay request. The UI presents separate math, signature and publication
results. The `-demo` draw ID suffix is a label, not a cryptographic proof of mode.

## Limits

The verifier does not establish that the roster was complete, that public
commitment/snapshot publication happened in time, that eligibility rules were
followed, or that the operator did not abort a draw. Compare the public
commitments and publication records independently. No production authorization
until cross-review and owner approval.

Regression tests include ten independently generated synthetic ADR vectors,
one real signed rehearsal envelope, malformed files and a forged signature
with otherwise consistent draw mathematics. Input is limited to 2 MB,
20,000 rows and 1,024 rejection counters; exceeding a limit fails closed.
