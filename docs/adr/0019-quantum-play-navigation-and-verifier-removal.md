# ADR-0019 — QUANTUM PLAY: grouped navigation, merged sections, verifier removed

- Status: Accepted (owner decision, 2026-12-08 09:03)
- Task: QR-049
- Supersedes: the 20-module sidebar of the master specification §6; the
  independent verifier requirement of §15 ("Public verification tool").

## Decision

1. **Visible name «QUANTUM PLAY».** Window title, sidebar, HTML titles,
   installer shortcut and uninstall name, installer file names, the banner mark
   and the localized texts. **Unchanged on purpose:** `appId`, `productName`
   and `executableName` (the data folder is derived from `productName`; changing
   it would hide the owner's existing data), package and repository names, and
   the bot's draw chat texts (`QUANTUM RACE · draw …`), which are rebuilt and
   compared at finalization (review J1), so draws already in progress keep
   verifying.
2. **Navigation in five groups, nine sections:**
   - Inicio: Centro de Mando (earning switches, the active giveaway's OBS
     announcement with show/hide, totals, statistics: 30-day giveaway-QP and
     ticket charts).
   - Sorteo: Sorteo Mensual (tabs Sorteo · Quantum Points · Tickets ·
     Calendario · Historial). Prize data lives in the wizard and the delivery
     under the podium, so «Gestor de Premios» has no tab of its own.
   - Juegos: Cara o Cruz · Quantum Race (former «Director de Carrera») · Star
     Citizen QUIZ!.
   - Comunidad: Pilotos (Espectadores · Clasificaciones · Hangar de Naves) ·
     Recompensas de Sub (subs and gifted subs together).
   - Sistema: Ajustes y Conexiones (General y reglas · Twitch · Overlays de OBS
     · NOVA AI) · Copias de seguridad y Auditoría.
3. **Backups and audit:** one section. The backup file stays the database copy,
   which already contains the hash-chained audit log (owner: "solo unir las
   pestañas").
4. **«Verificación de Justicia» removed from the app and from development:**
   `packages/giveaway-verifier` (browser and CLI, written by ChatGPT, QR-006)
   and its CI steps are deleted. The draw itself is unchanged (QR-DRAW-V1,
   commitment, drand beacon, QR-ALT-V1, verification envelope and its tests).

## Consequences

- Nobody outside the app can check a draw with a tool of ours any more. The
  revealed seed, the commitment and the envelope are still produced, so a
  third party could re-implement the published algorithm, but the project no
  longer provides that. This weakens the transparency story further on top of
  ADR-0018; `OFFICIAL_DRAWS_ENABLED` stays **false** and the trust model needs a
  fresh review by ChatGPT and explicit owner acceptance before any official
  real-prize draw.
- The verifier-extension task (QR-ALT-V1 reserves in the verifier) is
  cancelled.

## Addendum — QR-050 (ChatGPT review of QR-048/049)

The limits are written in plain language in `docs/giveaway-limitations.md`,
with a Spanish paragraph for the official rules. User-facing texts no longer
call the giveaway "verifiable". Any future change of the bot's draw chat text
(e.g. to the new brand) must be a new, versioned canonical message format;
historic messages are never rewritten.
