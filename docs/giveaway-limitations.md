# Monthly giveaway — what the app guarantees and what it does not

_Plain-language disclosure (review of QR-048/049, ADR-0018 and ADR-0019). The
operator should include the Spanish summary below in the official rules
before any real-prize giveaway._

## What the app does

- Every **eligible ticket counted for the draw** is one chance (up to the
  published per-viewer cap, if one is set): the winner is chosen by integer,
  ticket-weighted selection (QR-DRAW-V1), never by the race, the operator or the
  viewer's subscription status.
- The secret seed is fixed and its SHA-256 commitment is posted in Twitch chat
  by the bot **before** entries close; the frozen entry list's hash is posted
  when entries close; the winner then depends on a public drand quicknet round
  that did not exist yet at either moment.
- The 2nd and 3rd candidates come from the same draw (QR-ALT-V1).
- After the draw the seed is revealed, so the commitment can be compared.
- The app keeps an internal hash-chained audit log and the draw's verification
  envelope, and refuses to change a finalized result.

## What it does not guarantee

- **Records are kept by the operator.** The database, the audit log and the
  envelope live on the streamer's PC. A hash chain shows accidental or naive
  tampering; it cannot stop someone who controls the whole machine.
- **Chat is not an archive.** Twitch chat messages can be deleted and their
  timing cannot be checked later by third parties. Chat posts show what was
  announced to viewers present at the time, not durable public proof of when
  or what was published, nor that the list was complete.
- **No independent verification tool.** The project no longer ships a verifier
  (ADR-0019). The published algorithm can in principle be re-implemented, but
  the project does not provide or certify that check.
- **Not certified.** Do not describe the giveaway as "independently verified",
  "audited" or "certified".
- A local-only commitment cannot fully prevent a dishonest operator from
  abandoning an unfavourable draw. Every cancellation is recorded locally, can
  be exported from History (QR-051) and the app shows the text to post with the
  revealed seed — but posting it is up to the operator; the app does not
  publish it anywhere durable by itself.
- Presence is estimated from chat snapshots, not verified watch time.

## When a ticket counts (exact cutoff)

- A ticket counts for a giveaway only if the action that earned it happened
  **before the published closing time**: the chat message's send time
  (`!reclamar`), Twitch's event time, the end of a presence interval, or the
  moment a Heads-or-Tails vote closed. Exactly at the closing time it no longer
  counts. Times come from Twitch or this PC; they are not independently
  authenticated.
- A message sent before the closing time but processed by the app **after the
  entry list was frozen** is refused (the list never changes once frozen), and
  no QP is spent. If the app is closed around the cutoff, such late messages
  can be lost; the app does not catch up or backdate them.
- Manual corrections are never backdated: after the closing time no correction
  can change that giveaway's tickets.
- If a draw is cancelled while the next giveaway is still open but already past
  its own closing time, its tickets are not added to that giveaway; they wait
  and move in full to the giveaway after it when it opens (audited).

## Suggested text for the official rules (Spanish)

> El ganador se elige con un sorteo ponderado por tickets: cada ticket que cuenta
> para el sorteo es una oportunidad (con el tope por espectador publicado, si lo
> hay). Antes de cerrar las participaciones, el bot publica en el chat la
> huella de una semilla secreta; al cerrar, la huella de la lista; el resultado
> depende además de una ronda pública de drand posterior. Tras el sorteo se
> revela la semilla. Los registros los guarda el organizador en su equipo, los
> mensajes del chat no son un archivo permanente y no se ofrece una herramienta
> de verificación independiente. Si un sorteo se cancela, el organizador lo
> anuncia con su semilla y los tickets pasan al mes siguiente.

Official draws stay disabled (`OFFICIAL_DRAWS_ENABLED = false`) until the
remaining integrity work, real Twitch and Windows tests, and the owner's
explicit acceptance of this limited trust model.
