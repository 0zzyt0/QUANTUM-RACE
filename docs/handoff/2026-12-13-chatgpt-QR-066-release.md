# QR-066 — Windows 1.0.0 consolidation

[Integration PR #76](https://github.com/0zzyt0/QUANTUM-RACE/pull/76) includes patch 1aace4d. The owner authorized develop, main and v1.0.0 after successful checks and review, with the download left in draft.

## Changes and evidence

- Compared the current tree with divergent preview branches. Retained the integrated Twitch, backup, audio and OBS implementations. Independent static review identified no missing critical patches in those branches.
- Desktop leaderboards and the OBS projection include both historical and wallet quiz podiums. Recreational races pass the frozen cosmetic ship map. Desktop and overlay banner views use the active reserve and withdraw commands unless the owner supplies instructions. Chat preserves the requested alias on invalid input. Tickets refreshes while open and respects the wallet cutoff. ES and EN updated.
- Nine focused suites passed 116 tests. Both static reviews are recorded in WORK_LOG.md. The new browser assertion checks custom entry aliases. An isolated Chromium run measured signal in the race, coin, quiz, banner, interface and subscription channels. Imported a generated MP3 and measured master level, mute, a single continuing loop, attenuation and recovery using a simulated NOVA signal.
- Updated workspace versions, README, CHANGELOG, ROADMAP and release instructions. Windows identity is unchanged. See the PR for final local, Linux, Windows and package checks.

## Scope

Read the [operator checks](../RELEASING.md) and [giveaway limits](../giveaway-limitations.md). The optional private question bank, live prize selection, physical speaker and GPU performance and real OBS audio capture were outside the build tests. No production profile is needed to verify the binaries. The release is unsigned. Leave publication to the owner.
