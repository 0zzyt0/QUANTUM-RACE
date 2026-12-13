# QR-065 — Manual official launch

Patch edd9a76 in [draft PR #76](https://github.com/0zzyt0/QUANTUM-RACE/pull/76) implements the owner's 2026-12-13 decision. See [ADR-0022](../adr/0022-official-wallet-launch.md) and [viewer disclosure](../giveaway-limitations.md). This supersedes the earlier hold on the permanent wallet flow only.

## Changes

- Desktop main services, IPC, confirmation and autopilot require a permanent wallet for new production giveaways, hold old unactivated drafts and keep cancellation available. Production selection uses the single confirmed launch path. The standalone command is refused. No migration runs on install.
- SimpleGiveaway, Dashboard, Tickets, ScheduleControls and the ES/EN locales explain the current status. The native prompt identifies the draw, profile, totals and banner choice. Twitch records, the original beacon window, pause, connection and race checks still apply.
- The two simple-giveaway integration suites exercise the shipping gate with temporary databases, recorded signed beacons and synthetic Twitch receipts. The test override was removed. The weighted draw, ledger and settlement algorithms were unchanged.

## Evidence and operator use

Independent static review approved the updated scope after the legacy rescheduling fix. Seven targeted suites passed 114 tests. Mocked React checks in both languages covered the wallet requirement, manual launch payload, invalid states, cancellation and DEMO. See PR #76 for full checks and Windows build evidence.

On the intended production profile check for the enabled notice in the giveaway tab. If the wallet is inactive, resolve earlier giveaways and review the separate wallet transition before activation. Publish the rules and limits before accepting real entries. Launch only after both chat records and the committed round are available, within the original 24-hour window and when the shared race display is free. If OBS fails after the result is stored, use the existing result. No live chat post, prize selection, viewer database access, installation or broadcast was performed in this review.
