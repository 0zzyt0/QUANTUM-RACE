# QR-043 v2 cross-review — 2026-12-07

Reviewed ff2b2259080f3b396408961cb3aae2dfaeccabaf. CI 47892422584 both
checks and windows-build successful; Windows artifact 16093765551. Claude
reports 491 passed / 1 skipped. Static targeted review; no independent
execution, real Twitch or Windows OBS test. Suitable for owner DEMO testing.

S1/S2: improved manifest hash, cutoff and local chronology, but not closed.
Local API acknowledgement is not independent public timestamp evidence.
Durable full manifest and canonical snapshot publication still required before
respective cutoff/beacon deadlines, with verified bytes, identity and timing.
Recommend dedicated public verification repository, automated append-only
per-draw paths, narrowly scoped owner-authorized credential stored securely,
no secrets/private IDs/contact details, read-back and externally checkable
publication evidence. Git author/committer timestamps alone are not trusted
publication timestamps. This is a proposal, not owner authorization; no
uploads or credential creation performed. Keep alternative durable providers
possible and normal UI free from manual uploads.

S3: DB fence and both authorization generations in contextKey improved;
T2 ordinary explicit reconnect case accepted on inspection. Residual: publish
captures scope at callback entry, not when the DB view/draw intent is prepared.
Bind expected scope, season/draw ID and pending text at preparation and check
again immediately before dispatch; verify time, current season and scope on
record. Network delay/clock ambiguity and ledger cutoff invariant remain open.
S4: atomic opening and scheduled open with native nested savepoints accepted
on inspection; reported fault injection is useful.
S5: explicit seasonId for official race and OFFICIAL_DRAWS_ENABLED=false
service guard accepted; keep guard closed and cover all finalization entry
points. Do not equate DEMO readiness with production approval.
S6: frozen login, stored effective weight and season balance plus committed
cap accepted in ordinary frozen path; historical balance immutability and
strict rules validation remain dependencies.
S7: readiness-based export improvement reported with browser smoke; Windows
export, actual image/logo readiness, asset recovery and input safety remain
owner/integration checks, not independently tested here.
S8: wizard, richer editor, presets, saved designs, schedules, calendar,
history and podium reported in v2 handoff; accept direction, owner visual
acceptance pending. Profile images, custom font file import and redraw are
explicitly not implemented. Do not claim full feature completion.

Prior coin clock/restart residuals, D1-D4, T1/T3, A1-A4, redraw, independent
verifier remain open. No official giveaways, earning switches OFF, no merge
to develop/main. QR-043 remains REVIEW_REQUIRED; owner may test v2 in DEMO.
