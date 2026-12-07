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

## v2 — owner redesign spec (2026-12-07, 19:11)

The owner then sent a fuller specification. It is implemented on the same branch.

- **Three actions:**
  - «Abrir sorteo» opens a 4-step wizard: prize, dates, announcement, review.
  - «Cerrar participaciones» has a native confirmation showing participants and tickets. It is
    enabled only from the **published** closing time; closing earlier would change the published
    rules, so it is refused (`ENTRIES_STILL_OPEN`). Scheduled closing stays automatic.
  - «LANZAR SORTEO» works as before.
- **Prize fields:** name, description, optional value and instructions. The frozen
  `season.prizeSummary` is «name — description (value)».
- **Opening date:**
  - «now», or scheduled: the season waits as `DRAFT`, and the autopilot opens it and makes the
    commitment at its time.
  - If the app is closed through the whole window, the giveaway is never opened late; the note is
    `opening_missed`.
- **Dashboard** shows: image, name, prize, description, value, a user-facing status badge, opening,
  closing and draw dates, countdown, participants, tickets, OBS status, the main buttons and a
  friendly checklist. It shows no hashes, rounds or identifiers.
- **Podium (winner, 2nd, 3rd)** appears only once the race revealed the winner (the claim chain
  exists). Before that: «carrera en curso».
- **Banner template v2:**
  - Text: font, installed font, size, weight, colour, alignment, position, letter spacing,
    outline, shadow, glow.
  - Image: side or full background, fit, zoom and framing (crop), brightness, contrast, gradient.
  - Visual: primary, secondary and background colours, opacity, frame (corners, HUD, simple, none),
    border, radius, hologram, light effects, channel logo, QUANTUM RACE mark.
  - Each element can be shown or hidden.
  - Every field has a default, so v1 templates still parse.
- **7 presets** (Star Citizen Cinematic, Holographic, mobiGlas, Industrial, Gold, Cyberpunk Neon,
  Minimal) plus custom. **Saved designs** can be saved, overwritten, duplicated, deleted and used;
  the history can reuse a previous giveaway's design. No results or balances are copied.
- **Preview modes:** transparent OBS, 16:9 poster, compact. PNG export as a transparent overlay or
  as a poster.
- **OBS display modes:** permanent, temporary (N s after «Mostrar»), periodic (N s every M min).
  Entrance and exit animations: hologram, fade, slide or none.
  - Disconnect and stale still blank at once.
  - This is presentation only (`bannerSchedule`, pure and tested).
- **Participants:** sort by chance, tickets or name; pages of 50; integer-exact chance bars.
- **Public exports:** CSV and JSON with login, name, tickets and chance only.
- **Calendar tab:** month grid of openings, closings, draws and prize-claim deadlines, coloured by
  status. **History tab:** image, prize, dates, totals, winner, reserves, prize status, private
  contacts on demand, «usar este diseño».
- **«Transparencia y verificación»:** the former technical page, collapsed; it opens automatically
  for prize delivery.

**Not done:**

- **Twitch profile images:** not stored (they would need a Helix users call); the list shows
  initials.
- **Custom font file import:** left out for safety; installed fonts can be used by name.
- **Later redraw (ADR-0016 §4):** still pending; the history shows 0 redraws.

**Tests:** `tests/integration/simple-giveaway-v2.test.ts` (11) covers scheduled opening and missed
opening, closing by hand before and after the time and production publication, prize text, display
modes, template v1 compatibility, presets, schema refusals, saved designs, exact JSON chances
(including 1 ticket) without ids, history and calendar. The full suite is 38 files, 487 passed,
1 skipped. The banner browser smoke passes against the built bundle. A visual check (Linux, demo)
covered the dashboard, calendar and wizard with the Gold preset.
