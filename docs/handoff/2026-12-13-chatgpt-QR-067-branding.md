# QR-067 — QUANTUM PLAY artwork for Windows

[Integration PR #78](https://github.com/0zzyt0/QUANTUM-RACE/pull/78) includes 8f73f06. Owner approved adapting the chat image and, after successful checks, integrating into develop and main and preparing a private draft v1.0.1. Leave v1.0.0 and publication unchanged.

## Implementation and evidence

- The adapted image may differ in fine details from the chat reference. The desktop renderer public PNG is copied unchanged by electron-vite. Logo, Sidebar, CSS and HTML use it in both navigation states and as a favicon. The main process uses a local path for the main and OBS preview windows. The OBS pages themselves are unchanged.
- Windows resources under apps/desktop/branding and electron-builder.yml cover the executable, installer and uninstaller icons and the wizard artwork. The workspace manifests, README, changelog and operator guide track 1.0.1. App ID, executable, data folder and databases are unchanged.
- Desktop build and scripts/check-main-bundle.mjs passed, including a byte comparison of the packaged renderer image. Six desktop-packaging tests passed. A Chromium layout check with stubbed IPC showed all nine buttons without scrolling at heights 665 and 865 in Spanish dark mode and 665 in English light mode. Checked collapsed and expanded states.
- Independent static review of 8f73f06 approved the local paths, unchanged Electron security boundaries, ICO directory and bitmap formats. See the PR for full Linux and Windows checks and inspection of the resulting executables.

## Operator check

Use the unsigned Windows x64 build after checking its digest. Confirm the icon in Explorer, installer wizard and taskbar on the target Windows display. Automated inspection of packaged files cannot validate shell icon caches or Windows display scaling.
