# QR-043 — Simple giveaway and OBS announcement (Claude handoff)

Implements `docs/handoff/2026-12-07-chatgpt-QR-043-simple-giveaway.md`. Status: **REVIEW_REQUIRED**.
Branch `feature/claude/QR-043-simple-giveaway`, merged `--no-ff` into
`integration/QR-035-preview-2026-12`. Design and owner decisions: **ADR-0017** (chat publication,
automatic cutoff). The earning switches, the cap and the official-draw gates are unchanged.

## Owner workflow (page «Sorteo mensual»)

1. **Abrir sorteo mensual**:
   - name, prize, optional prize image (native file picker);
   - entries-close and draw times on calendars in the configured timezone (Europe/Madrid). The
     default is the last day of the month: close at 20:30, draw at 21:00.
   - a banner designer with live preview;
   - one native-confirmed «Abrir sorteo». The commitment is created immediately.
2. **Abierto**:
   - countdown, participants, tickets, and a checklist of the internal steps;
   - autopilot status: waiting for the bot, Twitch refused, too late, error;
   - live banner preview: show/hide, OBS preview, PNG export, cosmetic redesign;
   - participant list: search, sort, provisional %, CSV export with login, name and tickets only;
     spreadsheet formulas neutralised.
3. **Cerrado → Listo**: automatic (autopilot every 3 s). The list is frozen and the bot posts its
   hash.
4. **Lanzar sorteo**:
   - enabled from the committed beacon round, with a native confirmation;
   - runs the existing idempotent `finalizeDraw`, optionally hides the banner, and loads and plays
     the official race (OBS and NOVA follow as before);
   - repeated clicks are blocked, and a crash or a replay reuses the stored result.
5. **Sorteado**: winner, odds and reserves. Prize delivery (7 days, 2nd/3rd) is in the detailed view,
   opened automatically.
6. **Detalles técnicos**: the previous technical page, collapsed. Its manual URL flow, public
   cancellation and verification file are unchanged.

## Pieces

- **Engine:** `packages/giveaway-engine/src/chat-publication.ts`
  - exact texts, `recordChatPublication` (text, reference and timing checks; idempotent; audited);
  - `commitWithChatEvidence`, `pendingChatText`.
- **Twitch:** `sendChatMessageDetailed` returns the message id; `ChatBot.publish()` posts right
  away and returns `twitch-chat:<channel>:<id>`.
- **Desktop:** `apps/desktop/src/main/simple-giveaway.ts`
  - open, cosmetic banner updates, roster and CSV;
  - sanitized banner input;
  - `autopilotStep`: precommit retry, publication, automatic lock, commit; every step re-checks its
    time.
- **Image checks:** `apps/desktop/src/main/banner-image.ts`
  - the header must be a real PNG/JPEG/WebP; size ≤ 8 MB, sides 16–8192, ≤ 40 MP;
  - the main process then decodes it with `nativeImage` and re-encodes it (PNG, or JPEG 90),
    dropping metadata, and scales it to ≤ 2560 px wide;
  - it is stored as `giveaway-assets/<mode>/<sha256>.<ext>`. Demo and production are separate.
  - SVG, HTML, executables and truncated files are refused.
- **OBS:**
  - `BannerHub` plus a new `banner` scope with its own key (≥ 32 characters, distinct, rotated with
    the others), read-only like the coin scope;
  - `/overlay-asset/<sha>.<ext>?token=` serves **only the image of the current banner**, only with
    the banner key, `no-store`, `nosniff`;
  - new view `/overlay/banner` with stale-blank and heartbeat (as QR-042 O1); `export=1` is used
    for the PNG.
  - The «Anuncio del sorteo» row in OBS overlays has a URL, Copy, Preview, a connected-sources count
    and Show/Hide.
- **Shared:**
  - `GiveawayBanner` (packages/ui), used by both the OBS source and the desktop preview;
  - `bannerTemplateSchema`, a strict zod schema: preset fonts Orbitron, Exo 2, JetBrains Mono (all
    OFL, already bundled) and system, plus an optional _installed_ font name (no font files);
  - `parseZonedLocal`, which refuses times that do not exist or happen twice on clock-change days.
- **Overlay config** migrates older `overlay.json` files and keeps every valid distinct key.

## Tests (actual, local)

- `tests/integration/simple-giveaway.test.ts` (16):
  - calendar and DST (Madrid 2027-03-28 02:30 does not exist; 2026-10-25 02:30 is ambiguous);
  - date bounds; image headers: real ones accepted, malicious ones refused;
  - opening and refusing a second one;
  - a full DEMO run with the real drand fixture: close at the cutoff, commit, launch twice gives the
    same winner;
  - PRODUCTION: exact texts posted once, waiting for the bot, commitment late, too late;
  - evidence checks: wrong text, demo reference in production, URL reference, after the cutoff,
    idempotent, both required;
  - demo refuses chat references;
  - roster and CSV sanitising; the banner input carries no identities; the template is strict;
  - overlay route: only the current image, only with the banner key, traversal refused; distinct key;
    hub dedup, `seq` and hide.
- **Full suite:** 37 files, 476 passed, 1 skipped. Typecheck, lint, prettier, build, main-bundle check
  and startup smoke: pass.
- **`scripts/smoke-coin-browser.mts`** (CI) now also renders the BUILT banner source in Chromium and
  checks: empty when nothing is published, card with prize and the served image, hide, blank when the
  app closes.
- **Visual check (Linux, demo DB):** the giveaway page while open, the banner preview, and the OBS
  preview window.

## Not done / for review

- **ChatGPT review of ADR-0017:** is chat evidence enough for an official giveaway? Until then the
  official-draw gates stand.
- **Real Twitch test of the bot posts:** AutoMod could drop a long hex message; that case is reported
  and retried.
- **Owner checks on Windows:** the real OBS banner, PNG export, and opening a demo giveaway with a
  real image.
- **Launch was not run against live drand here** (the network is closed); it uses the existing tested
  finalisation.
- **Previous re-review residuals** (T2 both generations in the bot scope, coin clock consistency,
  fail-closed restart blank) are not part of this change.
