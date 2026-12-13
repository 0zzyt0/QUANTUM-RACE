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

## Ticket eligibility with the permanent wallet (production rules v6)

- With the default aliases, `!reclamar 1` spends QP to add one available ticket.
  This can happen outside a giveaway. Earning tickets or buying them with QP
  does not enter a viewer. QP from subscriptions and gifts can increase the
  number of tickets a viewer can reserve and therefore their chances.
- `!participar 1` reserves an available ticket and `!retirar 1` releases one.
  Check the channel's configured aliases. The application must process the
  movement while entries are open, strictly before the published cutoff.
  Sending a message earlier does not guarantee its inclusion. The app does
  not backdate an entry after a delay or outage.
- Only eligible reservations in the frozen list count, subject to the
  published cap. The draw consumes the counted weight. Unused excess and
  cancelled reservations return to the wallet once. Future entry requires
  a new reservation.

Earlier commitments retain their own published rules. In particular, legacy
season tickets could be credited directly by redemption or rewards before
cutoff and carried to a later season on cancellation. Wallet activation does
not reinterpret those draws.

## Suggested rules for a wallet giveaway (Spanish)

> Con los comandos predeterminados, `!reclamar 1` convierte QP en un ticket del
> monedero. Para entrar en este sorteo usa `!participar 1`. Puedes recuperar un
> ticket con `!retirar 1`. El sistema tiene que procesar la reserva o retirada
> antes del cierre. Puedes reservar durante todo el período de inscripción,
> aunque se pause la obtención de tickets o el lanzamiento del sorteo.
> Participar solo usa tickets disponibles. Si te faltan, la reserva se rechaza
> sin gastar QP. Comprueba tu saldo con `!tickets`. Los QP de suscripciones
> y regalos también se pueden canjear y pueden aumentar tus probabilidades.
>
> Cada ticket reservado que cuente según las reglas y el límite publicado da
> una oportunidad. Los tickets que cuentan se consumen. El exceso y las
> reservas de sorteos cancelados vuelven al monedero. Para entrar en otro
> sorteo tendrás que reservar de nuevo. El organizador puede cancelar hasta
> que se guarde el resultado, incluso después de cerrar las inscripciones.
> La cancelación no interrumpe otras partidas.
>
> Antes del cierre, el bot publica en el chat la huella de una semilla secreta.
> Al cerrar, publica la huella de la lista. El resultado depende también de una
> ronda posterior de drand. Se revela la semilla al finalizar. La carrera
> muestra el resultado ya calculado. El ganador tiene tres días para responder
> y cada reserva tiene dos desde que empieza su turno. Si acepta a tiempo, su
> plazo se detiene aunque la entrega sea posterior.
>
> El organizador conserva los registros en su equipo y anuncia las cancelaciones
> en el chat, con la semilla cuando exista un compromiso. Los mensajes pueden
> desaparecer. No hay una prueba independiente de cuándo se publicó la lista
> ni de que incluya a todos los participantes. El proyecto no proporciona un
> verificador independiente.

The owner authorized [manual official launch](adr/0022-official-wallet-launch.md)
on 2026-12-13 for production wallet giveaways with version 6 rules. Updating
the app never activates a wallet or starts a draw. The operator must confirm
the launch after the committed round becomes available.
