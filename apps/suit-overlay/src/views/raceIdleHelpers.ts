export type RaceOverlayRenderPath = 'unsupported' | '3d_live' | '3d_standby' | '2d_legacy';

export interface RaceOverlayRenderPathInput {
  unsupportedProto: boolean;
  hasLiveSnapshot: boolean;
  want3D: boolean;
  degradationFallback2d: boolean;
  isDemo: boolean;
  hasLegacyNonIdleSnapshot: boolean;
}

/**
 * Resolves the authoritative Quantum Race overlay render path (`SQP-046`).
 *
 * Guarantees that opening the live `/overlay/race` URL with no active race
 * (and without `?mode=2d`) renders the modern Quantum Race 3D Standby view
 * instead of falling back to the legacy flat 2.5D stage.
 */
export function resolveRaceOverlayRenderPath(
  input: RaceOverlayRenderPathInput,
): RaceOverlayRenderPath {
  if (input.unsupportedProto) return 'unsupported';
  if (input.hasLiveSnapshot) return '3d_live';
  if (
    input.want3D &&
    !input.degradationFallback2d &&
    !input.isDemo &&
    !input.hasLegacyNonIdleSnapshot
  ) {
    return '3d_standby';
  }
  return '2d_legacy';
}
