# QR-043 — Simple monthly giveaway workflow and OBS announcement banner

Owner request, 2026-12-07. Proposed owner Claude; claim on board before coding.
The owner wants to eliminate the technical commitment, lock, snapshot and publication
workflow from the normal UI. User-facing workflow must be simple. Design decision
proposed by ChatGPT: retain existing cryptographic integrity and audit requirements
internally, automate them, and expose optional technical details in a collapsed
advanced/history panel. Do not remove protections or silently bypass pending
QR-007 gates. If external publication cannot be automated with configured permissions,
offer one clear actionable status and a safe retry; do not falsely mark it published.
A change to the actual cryptographic protocol needs separate ADR and cross-review.

## User workflow (Spanish first, English localization)

1. "Abrir sorteo mensual": choose title, prize description, upload a screenshot or
   prize image from local disk, choose entry cutoff and draw date/time on a calendar
   (Europe/Madrid default, UTC storage). Default suggestion: cutoff on selected
   draw day, with enough time for automatic publication and future beacon. Keep
   entry cutoff and actual draw time distinguishable, but avoid technical terminology.
   Show preview, then a single explicit open action. Automatically generate banner.
2. "Sorteo abierto": prize card/banner, date and countdown, participant count, total
   tickets, searchable sortable list (Twitch login, tickets, effective draw tickets
   if applicable, probability optional), refresh automatically. Allow export of
   public list; never expose private IDs, QP or contacts. Preserve existing controls
   and rules for edits after commitment; cosmetic banner edits may be allowed if
   they cannot misrepresent published prize/rules/date. Preview changes and audit.
3. "Cerrar participaciones": owner closes manually or scheduled cutoff closes
   automatically while application is running. Trusted native confirmation for manual
   early closure where allowed by published rules; never silently change committed
   cutoff. Freeze list and prepare the draw internally, including safe atomic
   snapshot, publication verification, and same committed future beacon protocol.
   If app was closed at cutoff, recover safely; never construct a late snapshot
   after beacon release. Surface clear actionable failures, no hidden fallback draw.
4. "Lanzar sorteo": owner explicitly starts public draw on/after chosen date and
   readiness. Automatically run existing verified selection once, persist result,
   load existing cinematic race and synchronize existing OBS and NOVA when enabled.
   No automatic finalization without owner. No choice of seed, round, winner or
   participants after cutoff. Disable repeated clicks; crash recovery/replay must
   reuse persisted result. Show countdown/readiness, not manual cryptographic steps.
5. Result/history: winner + up to two reserves, prize claim management, seven-day
   total and manual advancement under published rules, approved later redraw design,
   all original results immutable. Cancellation preserves all tickets under QR-041;
   completed seasons use existing surplus policy. Do not change earning switches.

## Banner editor and OBS integration

- Native file picker for image, copy imported image into managed local assets; validate
  actual format, bounded bytes and decoded dimensions, PNG/JPEG/WebP; no remote
  arbitrary URLs, SVG scripts, HTML or executable font content. Support safe built-in
  font presets and locally installed fonts or validated licensed font import if
  practical; fallback when missing. Do not distribute proprietary fonts.
- Customizable title/prize/date typography, font size, weight, text color, accent,
  background, alignment, image fit/crop, layout presets (futuristic Star Citizen,
  clean, compact). Live preview. Save template per giveaway and optionally reuse.
- Generate announcement banner automatically on opening; optionally export PNG.
  Responsive transparent 1920x1080 OBS Browser Source with banner card, image,
  prize, draw date/time, participation status and countdown, optional totals and
  brief participation instructions. Add dedicated "Anuncio del sorteo" row to
  existing OBS section with actual local URL, Copy URL, Preview, status and
  show/hide control from trusted desktop only. Reuse scoped authenticated
  read-only server; only sanitized public metadata and approved asset bytes.
  No private data, arbitrary file reads, control messages or economy mutations.
- Banner stays available during open period; owner can show/hide it without
  affecting draw. At launch allow hide banner and show existing race source.
  No interference with race/HUD/coin overlays. On disconnect/mode switch hide
  stale banner; reconnect to latest state. Demo distinctly labeled.

## Integrity / implementation constraints

Coordinate QR-007 publication automation (D1–D4), QR-009 claim chain, QR-041
chronology and QR-017/042 overlay. Keep existing immutable draw rules, published
cutoff and eligible roster guarantees; manual technical actions become internal
service operations, not removed safeguards. No external publication to a new
destination without owner configuration/authorization. Show public verification
link/file as optional result action; no prerequisite copying JSON by operator.
If current architecture cannot satisfy automatic publication, implement UI and
clearly gated demo first; do not claim official readiness. Preserve old DB records,
migrate safely and avoid modifying finalized draws. Maintain actual source scopes.
No official giveaway authorization, real earning switches remain OFF by default,
no merges to develop/main. 

## Acceptance tests

Open with uploaded image and template, calendar/timezone/DST validation, restart
and scheduled cutoff, exact roster/ticket totals, repeated click and crash recovery,
late cutoff/publication failure refusal, public launch and race replay, banner
preview/export and OBS reconnect, mode isolation, malicious image/path/font inputs,
existing race and coin regression, prize and cancellation policy regression,
Windows packaging startup and owner OBS validation. Actual implementation pending.
