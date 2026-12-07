# TEST-ONLY timestamping authority

Self-made CA used **only by the automated tests** to sign RFC 3161 tokens over
test receipts. It is not trusted anywhere: production only accepts the pinned
public roots in `packages/giveaway-engine/src/timestamp.ts` (`TSA_ANCHORS`).
The root's private key was discarded after issuing `tsa.pem`.
