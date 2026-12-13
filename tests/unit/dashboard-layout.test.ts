import { describe, expect, it } from 'vitest';
import {
  DASHBOARD_WIDGETS,
  moveDashboardWidget,
  normalizeDashboardLayout,
} from '../../apps/desktop/src/renderer/src/lib/dashboardLayout';

describe('QR-019 dashboard layout', () => {
  it('recovers the default order from invalid preferences', () => {
    expect(normalizeDashboardLayout(null)).toEqual(DASHBOARD_WIDGETS);
    expect(normalizeDashboardLayout({ broken: true })).toEqual(DASHBOARD_WIDGETS);
  });

  it('keeps every widget exactly once and preserves valid saved ordering', () => {
    const layout = normalizeDashboardLayout(['latestQuiz', 'banner', 'banner', 'unknown', 12]);
    expect(layout.slice(0, 2)).toEqual(['latestQuiz', 'banner']);
    expect(layout).toHaveLength(DASHBOARD_WIDGETS.length);
    expect(new Set(layout)).toEqual(new Set(DASHBOARD_WIDGETS));
  });

  it('moves widgets without mutating the source or crossing boundaries', () => {
    const original = [...DASHBOARD_WIDGETS];
    expect(moveDashboardWidget(original, 'banner', -1).slice(0, 2)).toEqual([
      'banner',
      'statsSummary',
    ]);
    expect(moveDashboardWidget(original, 'statsSummary', -1)).toEqual(original);
    expect(moveDashboardWidget(original, 'latestQuiz', 1)).toEqual(original);
    expect(original).toEqual(DASHBOARD_WIDGETS);
  });
});
