import { useEffect, useMemo, useRef, useState } from 'react';
import { advanceRaceTime, liveStateAt, planRace, type RacePlan } from '@quantum-race/race-engine';
import { RaceView } from '@quantum-race/race-renderer';
import { HudStatus, RaceHud, type HudMeta } from '@quantum-race/ui';
import { useOverlaySession, type TrustedSnapshot } from './connection';
import type { OverlayParams } from './params';
import { resolveLayout, Scaled, useViewport } from './scale';

function raceTime(s: TrustedSnapshot | null, plan: RacePlan | null, offset: number): number {
  if (!s?.clock || !plan) return 0;
  if (s.clock.status !== 'playing') return s.clock.anchorRaceMs;
  return advanceRaceTime(plan, s.clock.anchorRaceMs, Date.now() + offset - s.clock.anchorRealMs);
}

/**
 * The race view for OBS. A trusted local source: it receives the race input of
 * the shared session and rebuilds the same deterministic plan; it follows the
 * session clock and never decides anything.
 */
export function RaceOverlay({ params }: { params: OverlayParams }) {
  const { snapshot, offset } = useOverlaySession('race', params.token);
  const hostRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<RaceView | null>(null);
  const snapRef = useRef<TrustedSnapshot | null>(null);
  const planRef = useRef<RacePlan | null>(null);
  const [t, setT] = useState(0);
  const [failed, setFailed] = useState<string | null>(null);
  const { w, h } = useViewport();
  snapRef.current = snapshot;

  const sessionId = snapshot?.input ? snapshot.sessionId : null;
  const plan = useMemo(() => {
    const input = snapRef.current?.input;
    if (!sessionId || !input) return null;
    try {
      return planRace(input);
    } catch {
      return null;
    }
  }, [sessionId]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let view: RaceView;
    try {
      view = new RaceView(host, {
        quality: params.quality,
        maxFps: params.fps,
        renderScale: params.scale,
        transparent: params.transparent,
        labels: params.labels ? 8 : 0,
        // Name tags follow the HUD scale so they stay readable at 1440p and 4K.
        labelScale:
          ((window.innerHeight > window.innerWidth ? window.innerWidth : window.innerHeight) /
            620) *
          params.hudScale,
        onQuality: (q, fps) =>
          console.info(`[QUANTUM RACE] quality → ${q} (${fps.toFixed(1)} FPS)`),
      });
    } catch (e) {
      setFailed(e instanceof Error ? e.message : 'WebGL unavailable');
      return;
    }
    view.setClock({
      now: () => raceTime(snapRef.current, planRef.current, offset.current),
      playing: () => snapRef.current?.clock?.status === 'playing',
    });
    viewRef.current = view;
    return () => {
      view.dispose();
      viewRef.current = null;
    };
  }, [params.quality, params.fps, params.scale, params.transparent, params.labels, offset]);

  useEffect(() => {
    planRef.current = null;
    const input = snapRef.current?.input;
    if (!plan || !input) return;
    try {
      // Refuses any plan that does not reproduce the official winner and roster.
      viewRef.current?.load(plan, input, input.ships);
      planRef.current = plan;
      setFailed(null);
    } catch (e) {
      setFailed(e instanceof Error ? e.message : 'invalid race');
    }
  }, [plan]);

  useEffect(() => {
    const id = window.setInterval(
      () => setT(raceTime(snapRef.current, planRef.current, offset.current)),
      100,
    );
    return () => window.clearInterval(id);
  }, [offset]);

  const meta: HudMeta | null = snapshot?.meta
    ? {
        kind: snapshot.meta.kind,
        replay: snapshot.meta.replay,
        prize: snapshot.meta.prize,
        drawId: snapshot.meta.drawId,
      }
    : null;
  const live = plan && planRef.current ? liveStateAt(plan, t) : null;
  const layout = resolveLayout(params.layout, w, h);
  // DEMO, REHEARSAL and REPLAY are always labelled, even with the status HUD turned off.
  const forceBadge =
    meta && !params.hud.includes('status') && (meta.kind !== 'official' || meta.replay);

  return (
    <div
      className="fixed inset-0"
      style={{ background: params.transparent ? 'transparent' : '#02050b' }}
    >
      <div
        ref={hostRef}
        className="absolute inset-0"
        style={{ visibility: plan ? 'visible' : 'hidden' }}
      />
      {live && meta && (
        <Scaled layout={layout} extra={params.hudScale}>
          <RaceHud live={live} meta={meta} parts={params.hud} layout={layout} />
          {forceBadge && (
            <div className="absolute left-4 top-4">
              <HudStatus live={live} meta={meta} />
            </div>
          )}
        </Scaled>
      )}
      {failed && <div className="sr-only">{failed}</div>}
    </div>
  );
}
