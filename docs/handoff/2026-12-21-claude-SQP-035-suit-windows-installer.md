# Handoff — SQP-035 SUIT Windows test installer

- Agent: Claude · 2026-12-21 Europe/Madrid
- Branch: `feature/claude/SQP-035-suit-windows-installer` (from `develop` `21dc977`)
- Assignment: [Muse for Aaron](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7910845584). Aaron wants to try SUIT on Windows while it is still in progress.

## What changed

A new workflow, `.github/workflows/suit-windows.yml`, builds an **unsigned** NSIS installer of SUIT on `windows-latest`.

- **Build:** `pnpm --filter @quantum-race/suit-desktop tauri build --bundles nsis`. Tauri first builds the UI and the OBS overlay pages (`beforeBuildCommand`) and puts the overlay pages inside the app.
- **Artifact:** `suit-windows-test-installer` holds the `.exe` and `SHA256SUMS.txt`, kept for 14 days.
- **Run summary:** the file, its size, its SHA256 and the unsigned/SmartScreen warning.
- **Triggers:**
  - by hand (`workflow_dispatch`, from the default branch once this is merged there);
  - on every push to `develop` that touches SUIT;
  - on a PR that changes the workflow itself.

QUANTUM PLAY v1 is untouched: `ci.yml`, `release-windows.yml`, its installer and its data are not changed.

## For Aaron: how to install the test build

**Before you start:**

- Back up the v1 database first. SUIT does not open it, but a copy is cheap.
- This is a **test build**. It starts in **Demo** mode with its own data in `%APPDATA%\com.ozzyto.suitquantumplay\data\suit.demo.sqlite`. It does **not** replace v1 on stream: do not use it for the real economy or for real giveaways.

**Steps:**

1. On GitHub, open **Actions → SUIT Windows test installer** and pick the latest green run on `develop`. A green run on this PR also works.
2. At the bottom, under **Artifacts**, download **suit-windows-test-installer**. It is a `.zip`.
3. Unzip it. Optional: check the file in PowerShell with `Get-FileHash .\<file>.exe -Algorithm SHA256`. The result must match `SHA256SUMS.txt` and the run summary, ignoring upper and lower case.
4. Run the `.exe`.
   - Windows SmartScreen warns because the installer is unsigned. Choose **More info → Run anyway**.
   - It installs for your user only, without administrator rights, in Spanish or English.
5. Open **SUIT - QUANTUM PLAY!** from the Start menu.
6. To remove it later: **Settings → Apps → SUIT - QUANTUM PLAY! → Uninstall**. To start again from scratch, also delete the data folder.

**What you can try today:**

- **Demo mode** and the console.
- **Quantum Race** from its console: open, `!unirse`, countdown, live standings and paid podium (#127, merged). It needs a live stream to open a race.
- **Cara o Cruz**, end to end, with its OBS overlay.
- **OBS overlays** at `http://127.0.0.1:8787/overlay/<view>`. The live address carries the token that the app gives you on its OBS page. Add `?demo=1` to preview an overlay without a stream.

**Not yet:**

- **Quiz, Mining and DataHack:** a demo presentation only, with no engine. The Quiz is in progress (SQP-034).
- **Giveaways:** no persistence or real UI.
- **v1 data import:** none yet.

## Checks

- **Locally:** the workflow is valid YAML and passes prettier.
- **Windows build:** the first run on PR #128 passed ([run 50794197288](https://github.com/0zzyt0/QUANTUM-RACE/actions/runs/50794197288)). It produced `SUIT - QUANTUM PLAY!_0.1.0_x64-setup.exe`, a 7.5 MB artifact, with SHA256 `974268813428b082e57e729944e514762dbacbaf264adbfcce967ef5b3ee9e74`.
- **Real PC:** Aaron installed that first build and tried the Demo race ([Muse's review](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7912220511)).
- **Synced with `develop` `ed9ccb6`** (Race console #127 merged). The run on the final head builds a new installer with the console inside.

## Review

- **Muse:** independent review.
- **Aaron:** the merge needs your approval. After the merge, every SUIT change pushed to `develop` produces a new test installer.
