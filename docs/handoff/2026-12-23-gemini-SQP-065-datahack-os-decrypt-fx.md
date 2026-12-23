# Handoff — SQP-065: DataHack OBS Overlay (`QUANTUM-OS v4.9` + Encrypted Prize Disk Vault)

- **Author:** Gemini
- **Date:** 2026-12-23 (Europe/Madrid)
- **Branch:** `feature/gemini/SQP-065-datahack-os-decrypt-fx` (base `develop @ efc6ed5`)
- **Coordination:** [#81 TAKE `7989473214`](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7989473214)
- **Scope:** Pure OBS overlay presentation upgrade requested directly by Owner (`apps/suit-overlay/*` + `tests/unit/suit-datahack-os.test.ts`). Zero edits to `crates/*`, `apps/suit-desktop/*`, `packages/*`, `tests/fixtures/*`, or `.github/workflows/*`. Zero overlap with Claude's `#161` (`SQP-064`).

## Summary of Changes

1. **Fictitious Operating System (`QUANTUM-OS v4.9`):**
   - [`apps/suit-overlay/src/views/datahackOsModels.ts`](../../apps/suit-overlay/src/views/datahackOsModels.ts): deterministic (zero `Math.random`, zero external URLs) OS telemetry (`hashRateLabel`, `mountPath`, localized `diskStateLabel` / `vaultSubtitle`), 24-sector encrypted disk state machine (`buildDiskSectors`), live kernel intrusion code stream (`buildCodeStreamLines`), ambient hex rain columns (`buildMatrixColumns`), and cosmetic unrevealed-cell scramble glyphs (`getScrambleGlyph`).
2. **Encrypted Prize Disk Vault (`PRIZE_VAULT.qenc`):**
   - [`apps/suit-overlay/src/views/DataHackDiskVault.tsx`](../../apps/suit-overlay/src/views/DataHackDiskVault.tsx): animated SVG holographic quantum drive with counter-rotating platter rings, laser read/write actuator, decryption progress arc, central padlock that physically opens when decrypted, prize payload cartridge (`PREMIO EN EL DISCO` → `PREMIO LIBERADO`), and 24 hex sectors (`00`..`17`) cracking live.
3. **3-Pane OS Workstation & Procedural Audio:**
   - [`apps/suit-overlay/src/views/DataHackOverlay.tsx`](../../apps/suit-overlay/src/views/DataHackOverlay.tsx) & [`apps/suit-overlay/src/views/styles-datahack-os.css`](../../apps/suit-overlay/src/views/styles-datahack-os.css): OBS transparent-safe glass OS desktop (`Menu Bar` + window titlebar + 3-column layout: Disk Vault | Master Key Console + `!letra` wildcards | Live Code Kernel + `!hack` chat packet feed), strict pre-reveal secrecy via `sanitizeDataHackPayload`, `?demo=1` full showcase loop, and `reducedMotion` compliance.
   - [`apps/suit-overlay/src/audio/datahackAudio.ts`](../../apps/suit-overlay/src/audio/datahackAudio.ts): zero-asset Web Audio API synthesizer (`SFX ON/OFF`) for chat packet chirps, `!letra` key injections, vault-unlocked chord, and firewall lockdown pulse.

## Verification

- `tests/unit/suit-datahack-os.test.ts`: deterministic sector cracking (`0%` → `50%` → `100%` + firewall seal), localized telemetry across all phases, strict secrecy (zero leak of `revealedWord`/`winnerDisplayName` before reveal), scramble/reducedMotion determinism, and static scan asserting zero `Math.random` and zero external URLs.
- Local verification: Prettier, ESLint, `tsc --noEmit`, Vitest (`suit-datahack-os.test.ts` + `suit-overlay*.test.ts`), and `apps/suit-overlay` Vite build.

## What Owner Should Test

- Open `/?view=datahack&demo=1` (and with `&transparent=1`) in OBS / browser:
  1. Verify the `QUANTUM-OS v4.9` desktop window, live scrolling hacking code, and rotating encrypted prize disk.
  2. Verify disk sectors crack from crimson to emerald as decryption progresses, password blanks scramble cleanly, and `!hack` attempts arrive as packets (`ROOT ✓` / `DENY ✗`).
  3. Verify the disk unlocks (`DISCO DESENCRIPTADO · PREMIO LIBERADO`) with winner and prize reveal, and verify `SFX ON/OFF` and `?motion=reduced`.
