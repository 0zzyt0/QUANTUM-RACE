# Live validation checklist — Mining, DataHack and giveaways (SQP-052)

- **Author:** Claude · 2026-12-22 Europe/Madrid
- **Build:** the SUIT Windows test installer from `develop` `1d09cea` (#141–#144).
- **Profile:** DEMO. Every QC and Ticket here is demo money, in its own database file.
- **Goal:** what Aaron checks once in a real Twitch stream with OBS open. Each line is pass or fail; note the time of any failure.

## Before starting

1. Install the test build, open SUIT, connect Twitch and the bot, and go live.
2. In OBS, add the **Mining**, **DataHack** and **Giveaway** browser sources. Copy their URLs from the "Overlay OBS" page.
3. Use a second Twitch account that **follows** the channel, as the test viewer. It needs some QC: let it watch a few minutes, or raise "QC per minute" in Settings for the test.
4. Optional: a third account that does **not** follow, for the public giveaway.
5. **Prices:** keep the fees and prizes small (for example a 100 QC fee and a 1,000 QC prize).

## A. Minería Loca (Mining page)

1. Open a game with a 100 QC fee and a lobby of 30 s. → Pass if OBS shows the lobby.
2. The viewer types `!unirse` twice. → Pass if the bot answers once and 100 QC are charged once (`!cartera`).
3. Once the round starts, the viewer types `3` (without `!`). → Pass if nothing happens.
4. The viewer types `!3`, then `!5`. → Pass if only the first pick counts (the console shows 1 miner on AST-03).
5. Wait for the reveal. → Pass if OBS shows the rocks only now, and the result matches the rules (nugget: prize; Quantanium: out and a penalty; empty: next round).
6. Open another game, join, and **cancel** it from the console. → Pass if the fee is returned once.
7. Open another game, join, and **end the stream** during the round. → Pass if the game is cancelled and the fee is returned once when you come back.

## B. DataHack (DataHack page)

1. Open a game with a test word, a 100 QC fee and a 30 s lobby. The viewer types `!unirse` twice. → Pass if 100 QC are charged once.
2. After 90 s, `!letra` with a letter that is **not** in the word. → Pass if a hint is spent, no life is lost, and OBS shows no letter.
3. `!hack` with two wrong words. → Pass if each costs one life and the viewer is out after the second.
4. Let the time run out. → Pass if there is no winner and the fee is not returned.
5. Repeat with a TXT word bank and one correct `!hack`. → Pass if the prize is paid once and OBS shows the word only at the end.
6. Cancel a game, and then do it again with the stream ending. → Pass if each entry is refunded once.

## C. Giveaways (Home → "Sorteo activo")

1. Before opening anything, the viewer types `!registrar`. → Pass if the bot says there is no open giveaway.
2. Open a **monthly** giveaway that closes in 10 minutes. The viewer runs `!canjear 3`, then `!registrar 2`, then `!registrar`. → Pass if the bot says 2 and then 3 in total, and `!cartera` shows the Tickets gone.
3. `!registrar 50` with too few Tickets. → Pass if the bot refuses and nothing moves.
4. **End the stream** for a minute, try `!registrar` while offline, then go live again. → Pass if the bot says it works only live, and the giveaway is still open.
5. Press "Cerrar inscripción", then "Lanzar sorteo". → Pass if the winner appears in the console and in OBS only after the draw.
6. Open another monthly giveaway, register, and **cancel** it with a reason. → Pass if every Ticket is returned once.
7. Open a **public** giveaway. The non-follower types `!registrar` twice. → Pass if they get one free entry and the second answer says they were already in.

## What to send back

- Any failed line, with its time and a screenshot of the console and OBS.
- The SUIT log folder, if something failed. It has no tokens or passwords.
