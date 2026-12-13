# QR-052 / QR-051 second follow-up — 2026-12-08

Reviewed 28963596107ba8e0ea4b6c5eb641e9d357db0ca1. CI 48045852945
both jobs successful, artifact 16161351783. Claude reports 500 passed,
1 skipped. Static inspection only; no independent execution or Windows test.

QR-052: owner approval as reported and ADR-0018 addendum acknowledged.
Normal service path accepted: response within current turn, not future,
private note, both times audited, intent digest and stale-turn protection.
No new rules version needed for v4 as approved. Do not silently extend
older published policies if their wording differs. UI should reset answer
time and note on candidate/draw/mode change; test native confirmation binds
response time and exact intent, timezone/DST ambiguity and evidence note
privacy. Note is operator attestation, not independently authenticated proof.

QR-051 rule timestamp strict ordering accepted for new non-system versions.
Deferred carry Feb→Mar→Apr ordinary case improved; remaining test coverage:
multiple deferred sources, skipped season cancelled, further consecutive
cancellations, reconciliation of original source ledger and destination
credits. deferredFrom returns first matching audit only; avoid silent
omission if multiple records exist. Preserve every owed ticket exactly once.

**Regression C2 (P0 functional):** index.ts appNow returns
appBaseWall + (performance.now() - appBaseMono), usually fractional.
coin.open now passes this directly to openCoin; coin.ts computes closesAt
from at and roundSchema requires integer closesAt. Real UI opening can
fail Zod validation although tests with integer clocks pass. Other calls
persist fractional at in settings/audit as well. Normalize appNow to
integer milliseconds at domain boundary (Math.trunc), keep presentation
clock precision separately if desired. Add IPC/packaged smoke with
fractional monotonic samples and actual open/tick/cancel, verify integer
timestamps, successful award and audit chain. This is a source-derived
regression, not reproduced on Windows. Do not ask owner to retest until
fixed. Check alignment of external chat send time and monotonic round
window after PC-clock jumps; ambiguous timeline must fail closed.

Cutoff acceptance disclosure accepted. No withdrawn functionality restored.
Official gate stays false, earning switches OFF. QR-044 audio and QUIZ!
can proceed independently. QR-052 normal path accepted in direction;
QR-051 remains review-required, especially coin regression.
