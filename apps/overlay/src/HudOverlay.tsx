import {
  HudCountdown,
  HudPrize,
  HudStandings,
  HudStatus,
  HudTicker,
  HudVictory,
  type HudMeta,
} from '@quantum-race/ui';
import { useEffect, useState, type ReactNode } from 'react';
import { useOverlaySession } from './connection';
import type { OverlayParams, View } from './params';
import { resolveLayout, Scaled, useViewport } from './scale';

const ALERT_MS = 8000;
/** Released events that drive commentary but are not shown as alerts. */
const NOT_ALERTS = new Set(['phase', 'countdown', 'launch']);

/**
 * HUD-only overlays. They receive the REDACTED live state and events whose time
 * has come — never the race input, plan or a future winner.
 */
export function HudOverlay({
  view,
  params,
}: {
  view: Exclude<View, 'race'>;
  params: OverlayParams;
}) {
  const { snapshot, released } = useOverlaySession('hud', params.token);
  const { w, h } = useViewport();
  const [, force] = useState(0);
  useEffect(() => {
    const id = window.setInterval(() => force((x) => x + 1), 500);
    return () => window.clearInterval(id);
  }, []);
  const live = snapshot?.live ?? null;
  const meta: HudMeta | null = snapshot?.meta
    ? {
        kind: snapshot.meta.kind,
        replay: snapshot.meta.replay,
        prize: snapshot.meta.prize,
        drawId: snapshot.meta.drawId,
      }
    : null;
  if (!meta) return null;
  const layout = resolveLayout(params.layout, w, h);
  const labelled = meta.kind !== 'official' || meta.replay;

  let body: ReactNode = null;
  if (view === 'standings' && live)
    body = <HudStandings live={live} className="absolute left-4 top-4 w-[260px]" />;
  if (view === 'countdown' && live)
    body = (
      <div className="absolute inset-0 flex items-center justify-center">
        <HudCountdown live={live} />
      </div>
    );
  if (view === 'winner' && live?.victory)
    body = (
      <div className="absolute inset-x-0 bottom-[6%] mx-auto w-[min(600px,92%)]">
        <HudVictory live={live} meta={meta} />
      </div>
    );
  if (view === 'alerts') {
    const recent = released
      .filter(
        (r) =>
          r.sessionId === snapshot?.sessionId &&
          !NOT_ALERTS.has(r.event.type) &&
          Date.now() - r.receivedAt < ALERT_MS,
      )
      .map((r) => r.event)
      .slice(-3)
      .reverse();
    body = (
      <div className="absolute bottom-4 left-4 right-4">
        <HudTicker events={recent} />
      </div>
    );
  }
  if (view === 'prize')
    body = (
      <div className="absolute left-4 top-4">
        <HudPrize meta={meta} seasonName={snapshot?.meta?.seasonName} />
      </div>
    );

  return (
    <Scaled layout={layout} extra={params.hudScale}>
      {body}
      {labelled && live && view !== 'prize' && (
        <div className="absolute right-4 top-4">
          <HudStatus live={live} meta={meta} />
        </div>
      )}
    </Scaled>
  );
}
