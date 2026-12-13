# ADR-0022 — Manual production launch for permanent wallet giveaways

On 2026-12-13 the owner reported that independent giveaways worked and explicitly authorized enabling official launch under the disclosed trust limits. This supersedes the earlier hold on launch for the permanent wallet flow only. It authorizes the feature. Each real giveaway and each launch still require separate operator actions.

## Eligibility

Only a production profile with an audited permanent wallet activation and a version 6 commitment created at or after that activation can launch. Earlier profiles retain their records and cancellation rules. Installing this build cannot perform a wallet transition. No configuration value, test override or renderer input grants approval.

The entry and cancellation rules in [ADR-0021](0021-independent-wallet-giveaways.md) apply. The only production launch action is the confirmed giveaway dashboard action. The native prompt identifies the profile, draw, participant count, ticket weight and banner choice. The older standalone finalization command is unavailable for production. Scheduling an opening does not schedule winner selection.

## Validation and trust

The main process checks the selected database and draw, connected channel, two ordered bot publications, committed rules, pause and race state, clock and original drand window. It repeats checks after the confirmation and the network wait. The verified beacon must match the committed round. The retry window ends 24 hours after release. A change of connection or database invalidates the request. The stored result determines the OBS presentation and cannot be rerolled if presentation fails.

The owner accepts the [published limits](../giveaway-limitations.md). Local evidence and Twitch chat provide no independent timestamp or guarantee that the list is complete. There is no independent verifier or certification. The operator should disclose these limits and participation rules before opening a real giveaway.
