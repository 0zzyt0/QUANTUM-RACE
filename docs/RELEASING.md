# Windows release and operator checks

## Install or upgrade

1. Close the running app after recording the current giveaway and game status. Keep a database backup. Export the audio archive separately if you use custom tracks or mixer profiles. Twitch credentials are outside the database backup.
2. Download the Setup or Portable x64 executable and SHA256SUMS.txt from the same build. In PowerShell, run `Get-FileHash .\QUANTUM-PLAY-Setup-1.0.1-x64.exe -Algorithm SHA256` or use the Portable filename. Compare the complete hash to the matching line in the file. The packages are unsigned. Stop if the digest differs.
3. Install or run one copy. Keep the existing application identity and data directory. Windows still uses `QuantumRace.exe` and the existing QUANTUM RACE profile. Verify version 1.0.1, the QUANTUM PLAY emblem in the sidebar, the selected mode and balances. Automatic database upgrades and the optional wallet transition are separate. The interactive database restore targets DEMO.
4. In DEMO, rehearse a reservation, withdrawal and cancellation. Confirm that wallet tickets return and QP is unchanged. Check the banner, leaderboard, selected ship, game controls and speaker output. Use one OBS application audio capture for the desktop mixer. Duplicate desktop capture can cause echo. The visual browser sources are silent.

## Before the first production draw

- Check channel and bot identity, chat and events, system clock and local OBS sources. Treat source URLs as private. Review [rules and limits](giveaway-limitations.md), including subscription-related points. Announce rules and participation commands before entry.
- Production requires the permanent wallet. Resolve any legacy drafts or commitments before the separate transition. Leave the app running for scheduled actions, chat publication and closure. Verify the bot posted the commitment before cutoff and the frozen list hash before the round.
- Wait for readiness and a free race display. Check the profile, draw and totals in the native confirmation. Launch is manual. The retry window ends 24 hours after the committed round. For a failed presentation, use the stored result. Never select another winner to repair a display issue.
- Cancellation before the result returns wallet reservations once. Publish the cancellation record from history. After the reveal, follow the winner and reserve claim deadlines in the app.

## Maintainers

The project uses reviewed changes through develop and an owner-approved release to main. Check the exact tree before tagging. A version tag triggers the Windows workflow, which tests the app, builds both executables and writes SHA-256 checksums to a **draft** GitHub release. Compare downloaded files with the release checksums. Publication is a separate owner action.
