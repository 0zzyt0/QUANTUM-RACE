# QR-069 — Repository cleanup

ChatGPT · 2026-12-21 · [Muse’s scope](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7909492477) · [Claim](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7909524123) · [PR #125](https://github.com/0zzyt0/QUANTUM-RACE/pull/125)

Branch `feature/chatgpt/QR-069-repository-cleanup` from `develop` at `eaa81a8`. Claim `4a2f942`. Documentation commit [e906c99](https://github.com/0zzyt0/QUANTUM-RACE/commit/e906c9953329b19d438fc19b9689387952d548a3). GitHub cleanup is complete independently of this documentation review. The changes to README, ARCHITECTURE, ROADMAP, CONTRIBUTING, [ADR-0023](../adr/0023-suit-rust-architecture.md), [ADR-0024](../adr/0024-quantum-race-protocol.md), the board, status, log and this handoff are Markdown only.

## GitHub verification

- The opening count of 48 less nine exclusions gives 39 completed issues **including** #4. Kept Muse's single comment on #4. Verified 38 new evidence comments against their GitHub IDs and checked each final state and reason.
- Left #8, #15, #19, #20, #21, #31 and #56 open for SUIT scoping. #22 awaits the owner's Windows validation decision. #81 stays open for coordination. Muse had already completed #2 and #3 and closed #7 and #48 as superseded.
- Added `agent:muse`. Confirmed `agent:gemini`, `agent:claude` and `agent:chatgpt` already existed.
- Rechecked the merged PR and remote head for each of 58 candidates. #103, #117 and #118 were absent. Preserved #113 because its head changed from `6bd2b7a` to `125418e`.
- Captured local refs before cleanup, dry-ran the deletion, then used an atomic push with an expected SHA per branch. Compared the remote before and after the operation, before pushing this PR. Exactly 54 of 114 heads disappeared. All 60 others kept their tips, including `main`, `develop`, #122, #113, #123 and the seven closed drafts (#41, #47, #65, #66, #68, #69, #75).
- Completed in this pass: #4, #5, #6, #9, #10, #11, #12, #13, #14, #16, #17, #18, #23, #24, #25, #26, #29, #30, #32, #33, #44, #45, #49, #50, #51, #53, #54, #55, #58, #59, #60, #61, #62, #63, #64, #67, #70, #71, #72.

## Checks and next review

`pnpm check` passed with 79 files, 814 tests passed and one skipped (owner's private quiz bank unavailable). The focused overlay and Race feed run passed all 30 cases. `pnpm format:check` passed. The fixture field comparison covers the snapshot and all 11 event types. Rust, Windows and live OBS checks were not run locally for this documentation change.

Ask Muse to review this draft, Claude to check the producer and Gemini to validate the consumer when available. Pay particular attention to nullable `bySlot`, `phaseJump.fromRank` and black-hole timing. Shared geometry and operator validation in OBS remain separate tasks. Keep the unmerged and unmatched branches until the owner decides their disposition. No release or merge is part of this handoff.

## Removed branches

For recovery, first verify the PR head against the original SHA below. A squash merge may have a different commit on the target branch.

```text
PR   Head                                      Branch
1    64743fd03c5326104f54f84e6a8d8dde29856677  feature/claude/QR-001-project-foundation
28   c5bb3f0d10df3e1f2c9047706f4def6d158482b6  feature/chatgpt/QR-004-draw-spec
34   ba1fe9ff4a64533df7ae7f09692e7d23b5461eb5  feature/claude/QR-016-race-engine
35   1079a09d4d75838603b845e2a6372e71f1db37a6  feature/claude/QR-017-obs-overlay
36   bb5a08f8b82928477cb4df8b23334658738618c3  feature/claude/QR-018-nova-connector
37   8bc7733946fd5b5ab513fa422e1b00ab9a5d673b  feature/chatgpt/QR-021-windows-nova-preview
38   eeab1a685594a5a443817d8e50ec6c698ec1e45e  feature/chatgpt/QR-006-independent-verifier
39   5c2fcd48ef5fb72b09cbd18356c17cefe0727421  feature/chatgpt/QR-008-statistical-tests
40   a46974ffd7d3a47c2810f62ebbe8eaf4195f9d37  feature/chatgpt/QR-014-security-review
42   795f2425ce8bac5b1ec942df2e77b4da4cc0aa84  feature/chatgpt/QR-010-twitch-preview
43   368580270e6351b4118377102a2924da74caca68  feature/chatgpt/QR-011-eventsub
46   19fd381cc75aa334d66f1f18ed8715c557caeb8b  feature/chatgpt/QR-033-034-reward-controls-coin
52   1b48f9d0738687ee96055af600981be1badf57d1  feature/chatgpt/QR-040-twitch-user-id
73   6e8cc865e08b510e72271580298af5111226bb35  integration/chatgpt/QR-044-hangar-audio
74   0795110293b63cd3142288e1aa737625b4efa03f  feature/chatgpt/QR-020-backup-restore
76   00d4e3fdc6a826a4e80bec9fe88e8650e894dbaf  feature/chatgpt/QR-065-wallet-integration
78   96f7d443cf01b03290576a7ae827fc9d30275635  feature/chatgpt/QR-067-branding
82   3fdca50744b0d6bcc883e68636e097cd7a03e1e0  feature/claude/QR-068-agent-channel
83   507eac7812718c10e7dea08a02d6434138b66908  feature/chatgpt/SQP-006-twitch-oauth
84   b6481a7457c863d6e5ed9b48d98320095a38569e  feature/claude/SQP-001-rust-workspace
85   c5fd0f9fe130b689b6029c6af79cba2e8dd6be26  feature/claude/SQP-003-suit-economy
86   3506589443c0e9742e168c4bc6fd7c480011fc32  feature/gemini/SQP-010-suit-ui-shell
87   536094be343f74026a41e3098651f481827e6f93  feature/chatgpt/SQP-006b-helix-whispers
88   8575728e32bcfaf3e04fd5e01e5468b72b091136  feature/claude/SQP-004-chat-wallet
89   86b18631054d52d2f1886062c2e551541bcdd102  feature/gemini/SQP-011-ships-hangar-art
90   acc4789265bdc66e8040fbf99510908cf98f88fe  feature/gemini/SQP-012-suit-overlay-pixi
91   54ca83499f92f84512427f4bcfee0d5e683b468b  feature/claude/SQP-004b-irc
92   bbe66ace69db1227cd39eec916063a602ee34d6f  feature/chatgpt/SQP-007-helix-eventsub
93   f23f57ca16490ca8e12f0d09fe7909b59f0dba03  feature/gemini/SQP-013-viewers-quarantine-hangar
94   32abe67d14a662185388c9214039d8d97a4f47af  feature/claude/SQP-004c-desktop-twitch
95   a622590a0be51328bfa05923c7096bbe8adffe16  feature/gemini/SQP-014-twitch-ui-boot-retry
96   e4d52de6e2b70918c4c775e6eea170a2911c3cb4  feature/gemini/SQP-015-quantum-race-renderer
97   f4988b2041b0ab138cb32252957ad40b8418b90d  feature/claude/SQP-008-earning-settings-live
98   57617ef7dd8c5705b5baa27183d722d5ce0a987c  feature/claude/SQP-006c-desktop-bot-switch
99   1bcbcc104e7e4d44539fb77968f69127cb08478b  feature/claude/SQP-016-overlay-server
100  3287900a67b40d79f83de84e2dc56924d2896f88  feature/chatgpt/SQP-007b-stream-state-chatters
101  ff858969190c86488f6a61e019a8db2ab2c264d1  feature/gemini/SQP-016-minigame-renderers
102  6b9cfbd5b19f942a5076745867ea067b473b2c25  feature/gemini/SQP-018-obs-overlay-panel
104  baf4e3ad410a3d4122f79b773473a11077812d01  fix/claude/sqp-008-router-writer
105  c48c54e99aa453d9c643d876fab343787d5ad5d4  feature/gemini/SQP-020-mining-datahack-ui
106  a09db04c07d2f7fe1665ac6f4ddf0a71c7644d7b  feature/claude/SQP-007c-live-host
107  57df405055ab35d0008c823fb483c20f5aec4f3a  feature/gemini/SQP-021-coin-quiz-race-giveaway-ui
108  7d5915fac2675e4434e60e28a964ea234668c9f9  feature/gemini/SQP-022-audio-discord-backup-ui
109  5f93fb0c272fa492741e86ac67527ddbfbb81a0c  feature/chatgpt/SQP-023-giveaway-draw
110  e1a1d3ebc731055229841cd86d3295007edf0297  feature/gemini/SQP-023-desktop-perf-banners-alerts
111  292da6adf17f4c643226c0bbaf5b1620c9c829d5  feature/claude/SQP-009-presence-qc
112  31649e78441e4092f7d8e8e339022ab3a4fc3a6d  feature/claude/SQP-025-suit-games
114  8cfdaa50532abf638c304c736c59c896b00d4a27  feature/chatgpt/QR-065-wallet-fixture
115  0bc4d9429dc358f034dcdb913620b70c5b05bcd1  feature/muse/SQP-027-coordination-sync
116  2a43ddfbf3511fda04e2a1b74e6b8f5ece0690cb  feature/claude/SQP-028-coin-wiring
119  2884c99fd03052fbf8725bf4d7549d689e8ef1ae  feature/claude/SQP-028b-coin-followup
120  93d1eb88d0ffe9a9c9a90c84ba2293ba1b441c25  feature/gemini/SQP-031-race-3d-overlay
121  774d63b461dc05b96ea8b38c6c1a7f7718261af9  feature/claude/SQP-032-race-engine
124  f0ebf33084fa76ae7052d4e9b32c69ee7bd72819  claude/project-thread-adg16y
```

## Retained branches without a matching PR

These 48 names had no matching PR head in the repository inventory at the time of the check. That alone says nothing about whether the work was integrated elsewhere.

```text
Head          Branch
5690778242f3  chore/claude/QR-027-shared-audio
c666594b975c  docs/claude/SQP-007c-done
f2ff443c0676  feature/chatgpt/QR-065-sub-alert-rehearsal
130198d56925  feature/claude/QR-005-giveaway-engine
fcf790f49eb1  feature/claude/QR-007-rules-and-failure-policy
dafdcb0ea7cf  feature/claude/QR-009-alternates-and-claim-chain
807def93bda4  feature/claude/QR-009-reveal-and-prize-delivery
82d8adac3851  feature/claude/QR-012-013-034-rereview-fixes
cb02de6f22da  feature/claude/QR-012-chat-commands
2effb877ee06  feature/claude/QR-013-presence
e9404c547c98  feature/claude/QR-015-quiz-engine
1dd00f5ad8d1  feature/claude/QR-027-quiz-art
ee9af9d4d5b4  feature/claude/QR-027-quiz-live
c996a8ad9966  feature/claude/QR-027-space
ed11eee295de  feature/claude/QR-028-quiz-persistence
4f435dad9491  feature/claude/QR-036-038-041-review-fixes
e5c5d9999d3f  feature/claude/QR-036-eventsub-receipts
d5c6bd9740d7  feature/claude/QR-037-twitch-header-status
4508b0525204  feature/claude/QR-038-nova-hardening
0b7475e971e7  feature/claude/QR-039-first-run-seek-guard
d89014074424  feature/claude/QR-041-cancelled-season-carry
745cf0b2e98e  feature/claude/QR-041-ticket-cap-carry-over
1c65f8788e2e  feature/claude/QR-042-coin-obs-overlay
b6b4d9ce9756  feature/claude/QR-042-review-fixes
aa9ce7289954  feature/claude/QR-043-simple-giveaway
b21109862f46  feature/claude/QR-045-H-fixes
722984582c69  feature/claude/QR-045-public-draws
142c4071618a  feature/claude/QR-045-review-fixes
fd993a64286a  feature/claude/QR-046-integrity
a00f8268f500  feature/claude/QR-047-simplify-giveaway
a0437fa06361  feature/claude/QR-048-integrity-claims
8a85c3067f0a  feature/claude/QR-049-reorganize-quantum-play
ed421b6dae0d  feature/claude/QR-050-integrity-k
3d84d3fc24ff  feature/claude/QR-051-c2-coin-clock
180779b20679  feature/claude/QR-051-integrity-batch
ff2c2842f274  feature/claude/QR-052-late-claim-record
57a9086a0d58  feature/claude/QR-053-sub-rewards
dabfb6479b8b  feature/claude/QR-054-leaderboards
b882314f4067  feature/claude/QR-055-sub-alerts
f7184ca33eae  feature/claude/QR-055-subs-cues
a6b96804d3c1  feature/claude/QR-056-hangar
6ad5cc944ebe  fix/claude/QR-027-followup
973fc270b784  fix/claude/QR-027-podium-align
95aa7f7090b8  fix/claude/QR-027-rereview
c38b8a032952  fix/claude/QR-028-review
db860eaa4212  fix/claude/QR-053-review
032284af112c  fix/claude/QR-054-056-review
431ec396b47a  fix/claude/desktop-bundle-chat-commands
```
