# QUANTUM PLAY roadmap

## SUIT — in development on `develop`

The Rust/Tauri 2 app has Twitch integration, a wallet, OBS sources, a playable coin game and a Rust race simulation with a 3D overlay. The desktop Race console still shows a preview. The [status report](DEVELOPMENT_STATUS.md) tracks completed work.

- Connect the Race console to the host and share track geometry between simulation and rendering.
- Verify the live Quiz with Twitch and OBS, including the winner announcement and deferred prizes.
- Verify Mining and DataHack (#143) with Twitch and OBS.
- Verify the live giveaway flow (#144) with Twitch and OBS, including registration, cancellation refunds and the manual draw.
- Review the [read-only v1 source inspector](docs/handoff/2026-12-22-chatgpt-SQP-054-v1-inspector.md) (SQP-054). Validate the target, rehearse migration and test Windows recovery before enabling [profile changes](docs/adr/0025-suit-profiles-and-v1-import.md).
- Build and test a SUIT Windows installer before migration.

## QUANTUM PLAY v1 — stable Electron app

### 1.0.1

The application and Windows installer use the updated branding. See the [tagged source](https://github.com/0zzyt0/QUANTUM-RACE/tree/v1.0.1).

### 1.0.0

The first integrated Windows version covers the desktop console, Twitch accounts and commands, wallet, independent giveaways, OBS sources, race presentation, coin voting, QUIZ!, hangar, rankings, subscription alerts, audio mixer, backup and audit. See [release notes](CHANGELOG.md), [operator checks](docs/RELEASING.md) and [project status](DEVELOPMENT_STATUS.md).

### v1 follow-up work

- Validate the operator's audio device, OBS capture and real GPU with the installed version.
- Review the owner's private quiz bank locally, including SCQ-200. Keep answers outside the repository.
- Consider a Windows signing certificate, dedicated OBS audio output and further accessibility testing.

Ideas such as a viewer portal or tournaments require separate scoping. The historical task board and dated handoffs record individual reviews and limitations.
