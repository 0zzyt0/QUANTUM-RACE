/** Local presentation preference: no widgets are removed or economic controls changed. */
export const DASHBOARD_WIDGETS = [
  'statsSummary',
  'banner',
  'prize',
  'charts',
  'topPilots',
  'health',
  'demo',
  'latestSubs',
  'latestGifts',
  'latestQuiz',
] as const;
export type DashboardWidget = (typeof DASHBOARD_WIDGETS)[number];

export function normalizeDashboardLayout(value: unknown): DashboardWidget[] {
  const valid = new Set<string>(DASHBOARD_WIDGETS);
  const seen = new Set<DashboardWidget>();
  if (Array.isArray(value)) {
    for (const id of value) {
      if (typeof id === 'string' && valid.has(id)) seen.add(id as DashboardWidget);
    }
  }
  for (const id of DASHBOARD_WIDGETS) seen.add(id);
  return [...seen];
}

export function moveDashboardWidget(
  layout: readonly DashboardWidget[],
  id: DashboardWidget,
  direction: -1 | 1,
): DashboardWidget[] {
  const next = normalizeDashboardLayout(layout);
  const index = next.indexOf(id);
  const target = index + direction;
  if (index >= 0 && target >= 0 && target < next.length) {
    [next[index], next[target]] = [next[target]!, next[index]!];
  }
  return next;
}
