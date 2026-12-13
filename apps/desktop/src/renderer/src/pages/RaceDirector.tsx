import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Expand, FlaskConical, Pause, Play, RotateCcw, ShieldCheck, Video } from 'lucide-react';
import { advanceRaceTime, liveStateAt, planRace, type RacePlan } from '@quantum-race/race-engine';
import { RaceView, type CameraMode, type Quality } from '@quantum-race/race-renderer';
import { RaceHud, type HudMeta } from '@quantum-race/ui';
import { Panel } from '../components/Panel';
import { api, ApiError } from '../lib/api';
import { useAction, useApi } from '../lib/useApi';
import { useUi } from '../lib/store';
import type { RaceSessionDto } from '../../../shared/ipc';

const CAMERAS: CameraMode[] = [
  'auto',
  'overview',
  'chase',
  'front',
  'cockpit',
  'storm',
  'asteroid',
  'finalists',
  'random',
  'gate',
  'winner',
];
const DURATIONS = [90_000, 100_000, 120_000];
type QualityChoice = Quality | 'auto';

function storedQuality(): QualityChoice {
  try {
    const q = localStorage.getItem('qr.race.quality');
    return q === 'low' || q === 'medium' || q === 'high' ? q : 'auto';
  } catch {
    return 'auto';
  }
}

/** Race time of the shared session right now (same formula as every OBS source). */
function sessionTime(s: RaceSessionDto | null, plan: RacePlan | null, offset: number): number {
  if (!s?.clock || !plan) return 0;
  if (s.clock.status !== 'playing') return s.clock.anchorRaceMs;
  return advanceRaceTime(plan, s.clock.anchorRaceMs, Date.now() + offset - s.clock.anchorRealMs);
}

/**
 * Race Director. Controls the ONE shared playback session (QR-017); this view and
 * every OBS source follow the same clock. Nothing here can choose a winner.
 */
export function RaceDirector() {
  const { t } = useTranslation();
  const mode = useUi((s) => s.mode);
  const motion = useUi((s) => s.motion);
  const toast = useUi((s) => s.toast);
  const frameRef = useRef<HTMLDivElement>(null);
  const hostRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<RaceView | null>(null);
  const sessionRef = useRef<RaceSessionDto | null>(null);
  const planRef = useRef<RacePlan | null>(null);
  const offsetRef = useRef(0);
  const [session, setSession] = useState<RaceSessionDto | null>(null);
  const [now, setNow] = useState(0);
  const [fps, setFps] = useState(0);
  const [camera, setCamera] = useState<CameraMode>('auto');
  const [quality, setQuality] = useState<QualityChoice>(storedQuality);
  const [labels, setLabels] = useState(true);
  const [duration, setDuration] = useState(100_000);
  const [size, setSize] = useState(50);
  const [source, setSource] = useState<'season' | 'synthetic' | 'viewers'>('viewers');
  const [winner, setWinner] = useState<'weighted' | 'oneTicket' | 'favorite'>('weighted');
  const [busy, setBusy] = useState(false);
  const [reward, setReward] = useState<'none' | 'qp' | 'tickets'>('none');
  const [rewardAmount, setRewardAmount] = useState(100);
  const [noWebgl, setNoWebgl] = useState(false);

  // The plan is rebuilt locally from the session input (deterministic, same as OBS).
  const sessionId = session?.input ? session.sessionId : null;
  const plan = useMemo(() => {
    const input = sessionRef.current?.input;
    return sessionId && input ? planRace(input) : null;
  }, [sessionId]);

  const accept = (s: RaceSessionDto) => {
    offsetRef.current = s.serverNow - Date.now();
    sessionRef.current = s;
    setSession(s);
  };

  // Follow the shared session: poll its small state; the clock runs locally.
  useEffect(() => {
    let alive = true;
    const poll = () =>
      api<RaceSessionDto>('race.session', {})
        .then((s) => {
          const cur = sessionRef.current;
          if (alive && (s.version !== cur?.version || s.sessionId !== cur?.sessionId)) accept(s);
        })
        .catch(() => undefined);
    void poll();
    const id = window.setInterval(poll, 250);
    return () => {
      alive = false;
      window.clearInterval(id);
    };
  }, []);

  // The 3D view is rebuilt when quality or labels change; the race is kept.
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let view: RaceView;
    try {
      view = new RaceView(host, {
        quality,
        reducedMotion: useUi.getState().motion === 'reduced',
        labels: labels ? 8 : 0,
      });
    } catch {
      // No GPU / WebGL: keep the rest of the app usable and say so.
      setNoWebgl(true);
      return;
    }
    setNoWebgl(false);
    view.setClock({
      now: () => sessionTime(sessionRef.current, planRef.current, offsetRef.current),
      playing: () => sessionRef.current?.clock?.status === 'playing',
    });
    viewRef.current = view;
    const p = planRef.current;
    const input = sessionRef.current?.input;
    if (p && input) view.load(p, input, input.ships);
    return () => {
      view.dispose();
      viewRef.current = null;
    };
  }, [quality, labels]);

  useEffect(() => {
    planRef.current = plan;
    const input = sessionRef.current?.input;
    if (plan && input) {
      viewRef.current?.load(plan, input, input.ships);
      viewRef.current?.setCameraMode('auto');
      setCamera('auto');
    }
  }, [plan]);

  useEffect(() => viewRef.current?.setReducedMotion(motion === 'reduced'), [motion]);

  useEffect(() => {
    const id = window.setInterval(() => {
      setNow(sessionTime(sessionRef.current, planRef.current, offsetRef.current));
      setFps(viewRef.current?.fps ?? 0);
    }, 100);
    return () => window.clearInterval(id);
  }, []);

  const run = async (op: () => Promise<RaceSessionDto>): Promise<boolean> => {
    setBusy(true);
    try {
      accept(await op());
      return true;
    } catch (e) {
      const code = e instanceof ApiError ? e.code : 'INTERNAL';
      toast('error', t(`errors.${code}`, { defaultValue: code }));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const load = async (kind: 'official' | 'demo') => {
    const ok = await run(() =>
      kind === 'official'
        ? api<RaceSessionDto>('race.load', { kind, durationMs: duration })
        : api<RaceSessionDto>('race.load', { kind, durationMs: duration, size, source, winner }),
    );
    if (ok)
      toast('ok', t('race.loaded', { n: sessionRef.current?.input?.participants.length ?? 0 }));
  };

  const loadRecreation = (lobbyId?: string) =>
    void run(() =>
      api<RaceSessionDto>('race.recreation', {
        durationMs: duration,
        size,
        reward,
        amount: reward === 'none' ? 0 : rewardAmount,
        lobbyId,
      }),
    );
  const pendingRecreation = !!session?.meta?.recreationId && !session.meta.revealed;
  const recreationId = session?.meta?.recreationId;
  const cancelRecreation = () => {
    if (!recreationId || !sessionId) return;
    void run(() => api<RaceSessionDto>('race.recreationCancel', { id: recreationId, sessionId }));
  };
  const control = (action: 'play' | 'pause' | 'restart' | 'seek', at?: number) =>
    void run(() =>
      api<RaceSessionDto>('race.control', {
        action,
        ...(at === undefined ? {} : { t: Math.round(at) }),
      }),
    );
  const playing = session?.clock?.status === 'playing';
  const play = () => control('play');
  const pause = () => control('pause');
  const restart = () => control('restart');
  // One seek in flight at a time; while it runs only the latest position is
  // kept. A drag past the finish of a first official run (QR-039) therefore
  // asks for confirmation once, not once per slider step.
  const seekState = useRef<{ busy: boolean; next: number | null }>({ busy: false, next: null });
  const seek = async (ms: number) => {
    const st = seekState.current;
    st.next = ms;
    if (st.busy) return;
    st.busy = true;
    try {
      while (st.next !== null) {
        const at = st.next;
        st.next = null;
        const ok = await run(() =>
          api<RaceSessionDto>('race.control', { action: 'seek', t: Math.round(at) }),
        );
        if (!ok) st.next = null; // cancelled or failed: drop the rest of the drag
      }
    } finally {
      st.busy = false;
    }
  };

  const pickCamera = (c: CameraMode) => {
    setCamera(c);
    viewRef.current?.setCameraMode(c);
  };

  const pickQuality = (q: QualityChoice) => {
    setQuality(q);
    try {
      localStorage.setItem('qr.race.quality', q);
    } catch {
      /* ignore */
    }
  };

  const fullscreen = () => {
    frameRef.current?.requestFullscreen().catch(() => undefined);
  };

  const meta: HudMeta | null = session?.meta
    ? {
        kind: session.meta.kind,
        replay: session.meta.replay,
        prize: session.meta.prize,
        drawId: session.meta.drawId,
      }
    : null;
  const live = plan ? liveStateAt(plan, now) : null;

  return (
    <div className="flex flex-col gap-5">
      <header>
        <h1 className="qr-title text-[18px] text-cyan">{t('race.title')}</h1>
        <p className="mt-1 text-[13px] text-ink-dim">{t('race.subtitle')}</p>
      </header>

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_300px]">
        <div className="flex min-w-0 flex-col gap-3">
          <div
            ref={frameRef}
            className="relative aspect-video w-full overflow-hidden rounded border border-cyan/25 bg-void"
          >
            <div ref={hostRef} className="absolute inset-0" />
            {noWebgl ? (
              <div className="absolute inset-0 flex items-center justify-center p-8 text-center text-[14px] text-crit">
                {t('race.noWebgl')}
              </div>
            ) : live && meta ? (
              <RaceHud live={live} meta={meta} />
            ) : (
              <div className="absolute inset-0 flex items-center justify-center text-[14px] text-ink-dim">
                {t('race.empty')}
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {playing ? (
              <button type="button" className="qr-btn" onClick={pause} disabled={!plan || busy}>
                <Pause size={15} /> {t('race.pause')}
              </button>
            ) : (
              <button
                type="button"
                className="qr-btn qr-btn-violet"
                onClick={play}
                disabled={!plan || busy}
              >
                <Play size={15} /> {t('race.play')}
              </button>
            )}
            <button
              type="button"
              className="qr-btn"
              onClick={restart}
              disabled={!plan || busy || pendingRecreation}
            >
              <RotateCcw size={15} /> {t('race.restart')}
            </button>
            <button type="button" className="qr-btn" onClick={fullscreen} disabled={!plan || busy}>
              <Expand size={15} /> {t('race.fullscreen')}
            </button>
            {plan && (
              <input
                type="range"
                className="ml-2 min-w-[160px] flex-1 accent-cyan"
                min={0}
                max={plan.durationMs}
                step={100}
                value={Math.round(now)}
                disabled={pendingRecreation}
                aria-label="timeline"
                onChange={(e) => void seek(Number(e.target.value))}
              />
            )}
            {plan && fps > 0 && (
              <span className="qr-num text-[11px] text-ink-faint">
                {Math.round(fps)} FPS · {t(`race.quality.${viewRef.current?.quality ?? 'medium'}`)}
              </span>
            )}
          </div>
          <p className="text-[12px] leading-relaxed text-ink-faint">{t('race.disclaimer')}</p>
        </div>

        <div className="flex flex-col gap-4">
          {recreationId && <RecreationStatus key={recreationId} id={recreationId} />}
          {pendingRecreation && (
            <button
              type="button"
              className="qr-btn qr-btn-danger"
              disabled={busy}
              onClick={cancelRecreation}
            >
              {t('coin.cancel')}
            </button>
          )}
          <Panel title={t('race.source.title')}>
            <button
              type="button"
              className="qr-btn w-full justify-center"
              disabled={busy}
              onClick={() => void load('official')}
            >
              <ShieldCheck size={15} /> {t('race.source.official')}
            </button>
            <p className="mt-2 text-[11.5px] leading-snug text-ink-faint">
              {t('race.source.officialHelp')}
            </p>

            <label className="mt-4 block text-[11.5px] text-ink-dim">
              {t('race.source.duration')}
              <select
                className="qr-input mt-1"
                value={duration}
                onChange={(e) => setDuration(Number(e.target.value))}
              >
                {DURATIONS.map((d) => (
                  <option key={d} value={d}>
                    {d / 1000} s
                  </option>
                ))}
              </select>
            </label>

            {mode === 'demo' && (
              <div className="mt-4 border-t border-cyan/25 pt-4 grid gap-2">
                <div className="font-semibold">{t('race.source.recreationTitle')}</div>
                <label>
                  {t('coin.reward')}
                  <select
                    className="qr-input"
                    value={reward}
                    onChange={(e) => setReward(e.target.value as typeof reward)}
                  >
                    <option value="none">{t('race.source.noReward')}</option>
                    <option value="qp">QP</option>
                    <option value="tickets">{t('earning.tickets')}</option>
                  </select>
                </label>
                {reward !== 'none' && (
                  <input
                    className="qr-input"
                    type="number"
                    min={1}
                    max={1000}
                    value={rewardAmount}
                    onChange={(e) => setRewardAmount(Number(e.target.value))}
                    aria-label={t('coin.amount')}
                  />
                )}
                <button
                  type="button"
                  className="qr-btn"
                  disabled={
                    busy ||
                    pendingRecreation ||
                    (reward !== 'none' &&
                      (!Number.isSafeInteger(rewardAmount) ||
                        rewardAmount < 1 ||
                        rewardAmount > 1000))
                  }
                  onClick={() => loadRecreation()}
                >
                  {t('race.source.recreationTitle')}
                </button>
              </div>
            )}
            {mode === 'demo' && (
              <div className="mt-4 border-t border-warn/25 pt-4">
                <div className="mb-2 flex items-center gap-1.5 text-[12px] font-semibold text-warn">
                  <FlaskConical size={14} /> {t('race.source.demoTitle')}
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <label className="text-[11.5px] text-ink-dim">
                    {t('race.source.size')}
                    <select
                      className="qr-input mt-1"
                      value={size}
                      onChange={(e) => setSize(Number(e.target.value))}
                    >
                      {[10, 50, 100, 250, 500, 1000].map((n) => (
                        <option key={n} value={n}>
                          {n}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="text-[11.5px] text-ink-dim">
                    {t('race.source.from')}
                    <select
                      className="qr-input mt-1"
                      value={source}
                      onChange={(e) =>
                        setSource(e.target.value as 'season' | 'synthetic' | 'viewers')
                      }
                    >
                      <option value="viewers">{t('race.source.fromViewers')}</option>
                      <option value="season">{t('race.source.fromSeason')}</option>
                      <option value="synthetic">{t('race.source.fromSynthetic')}</option>
                    </select>
                  </label>
                </div>
                <label className="mt-2 block text-[11.5px] text-ink-dim">
                  {t('race.source.winner')}
                  <select
                    className="qr-input mt-1"
                    value={source === 'viewers' ? 'weighted' : winner}
                    disabled={source === 'viewers'}
                    onChange={(e) =>
                      setWinner(e.target.value as 'weighted' | 'oneTicket' | 'favorite')
                    }
                  >
                    <option value="weighted">{t('race.source.wWeighted')}</option>
                    <option value="oneTicket">{t('race.source.wOneTicket')}</option>
                    <option value="favorite">{t('race.source.wFavorite')}</option>
                  </select>
                </label>
                <button
                  type="button"
                  className="qr-btn mt-3 w-full justify-center"
                  disabled={busy}
                  onClick={() => void load('demo')}
                >
                  <FlaskConical size={15} /> {t('race.source.generate')}
                </button>
              </div>
            )}
          </Panel>

          {mode === 'demo' && (
            <RecreationLobby
              busy={
                busy ||
                pendingRecreation ||
                (reward !== 'none' &&
                  (!Number.isSafeInteger(rewardAmount) || rewardAmount < 1 || rewardAmount > 1000))
              }
              onPrepare={loadRecreation}
            />
          )}
          {mode === 'demo' && <RecreationHistory />}

          <Panel title={t('race.camera.title')}>
            <div className="grid grid-cols-2 gap-1.5">
              {CAMERAS.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => pickCamera(c)}
                  disabled={!plan || busy}
                  className={`flex items-center gap-1.5 rounded border px-2 py-1.5 text-left text-[12px] ${
                    camera === c
                      ? 'border-cyan bg-cyan/15 text-cyan'
                      : 'border-cyan/15 text-ink-dim hover:border-cyan/40 hover:text-ink'
                  }`}
                >
                  <Video size={12} /> {t(`race.camera.${c}`)}
                </button>
              ))}
            </div>
            <p className="mt-2 text-[11.5px] text-ink-faint">{t('race.camera.help')}</p>
          </Panel>

          <Panel title={t('race.quality.title')}>
            <div className="flex gap-1.5">
              {(['auto', 'low', 'medium', 'high'] as QualityChoice[]).map((q) => (
                <button
                  key={q}
                  type="button"
                  onClick={() => pickQuality(q)}
                  className={`flex-1 rounded border px-2 py-1.5 text-[12px] ${
                    quality === q
                      ? 'border-cyan bg-cyan/15 text-cyan'
                      : 'border-cyan/15 text-ink-dim hover:text-ink'
                  }`}
                >
                  {t(`race.quality.${q}`)}
                </button>
              ))}
            </div>
            <label className="mt-3 flex items-center gap-2 text-[12.5px] text-ink-dim">
              <input
                type="checkbox"
                checked={labels}
                onChange={(e) => setLabels(e.target.checked)}
              />
              {t('race.labels')}
            </label>
          </Panel>
        </div>
      </div>
    </div>
  );
}

function RecreationStatus({ id }: { id: string }) {
  const { t } = useTranslation();
  const { data } = useApi<{
    id: string;
    state: 'ready' | 'running' | 'settled' | 'cancelled';
    reward: 'none' | 'qp' | 'tickets';
    amount: number;
    settlementError: boolean;
  }>('race.recreationStatus', { id }, { pollMs: 1000 });
  if (!data || data.id !== id) return null;
  return (
    <Panel title={t('race.source.recreationTitle')}>
      <p role="status" className={data.settlementError ? 'text-crit' : 'text-ink-dim'}>
        {t(
          data.settlementError
            ? 'race.source.payoutFailed'
            : `race.source.recreationState.${data.state}`,
        )}
      </p>
    </Panel>
  );
}

function RecreationHistory() {
  const { t } = useTranslation();
  const act = useAction();
  const [busy, setBusy] = useState(false);
  const { data, error, reload } = useApi<
    Array<{
      id: string;
      state: 'ready' | 'running' | 'settled' | 'cancelled';
      reward: 'none' | 'qp' | 'tickets';
      amount: number;
      participants: number;
      updatedAt: number;
      winner: string | null;
      settlementError: boolean;
      canRetry: boolean;
    }>
  >('race.recreationHistory', { limit: 50 }, { pollMs: 2000 });
  return (
    <Panel title={t('race.source.history')}>
      {error && <p role="alert">{t('earning.unavailable')}</p>}
      <div className="grid gap-2 max-h-96 overflow-auto">
        {(data ?? []).map((r) => (
          <div key={r.id} className="rounded border border-cyan/25 p-2 text-xs">
            <p>
              {new Date(r.updatedAt).toLocaleString()} · {r.participants}{' '}
              {t('race.source.historyPilots')}
            </p>
            <p>
              {r.winner ?? '—'} ·{' '}
              {r.reward === 'none'
                ? t('race.source.noReward')
                : r.amount + ' ' + t('earning.' + r.reward)}
            </p>
            <p className={r.settlementError ? 'text-crit' : 'text-ink-dim'}>
              {t(
                r.settlementError
                  ? 'race.source.payoutFailed'
                  : 'race.source.recreationState.' + r.state,
              )}
            </p>
            {r.canRetry && (
              <button
                type="button"
                className="qr-btn"
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  try {
                    await act('race.recreationRetry', { id: r.id });
                    reload();
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                {t('race.source.retryReward')}
              </button>
            )}
          </div>
        ))}
        {data?.length === 0 && <p>{t('race.source.historyEmpty')}</p>}
      </div>
    </Panel>
  );
}

function RecreationLobby({ busy, onPrepare }: { busy: boolean; onPrepare: (id: string) => void }) {
  const { t } = useTranslation();
  const act = useAction();
  const [capacity, setCapacity] = useState(50);
  const [seconds, setSeconds] = useState(60);
  const [simulated, setSimulated] = useState(10);
  const [working, setWorking] = useState(false);
  const {
    data: lobby,
    error,
    reload,
  } = useApi<{
    id: string;
    state: 'open' | 'closed' | 'consumed' | 'cancelled';
    opensAt: number;
    closesAt: number;
    capacity: number;
    count: number;
  } | null>('race.lobbyInfo', {}, { pollMs: 1000 });
  const pending = lobby?.state === 'open' || lobby?.state === 'closed';
  const open = lobby?.state === 'open' && Date.now() < lobby.closesAt;
  const disabled = busy || working || !!error;
  const execute = async (fn: () => Promise<unknown>) => {
    setWorking(true);
    try {
      await fn();
      reload();
    } finally {
      setWorking(false);
    }
  };
  return (
    <Panel title={t('race.lobby.title')}>
      {error && <p role="alert">{t('earning.unavailable')}</p>}
      <fieldset disabled={disabled} className="grid gap-2">
        {!pending && (
          <>
            <label>
              {t('race.lobby.capacity')}
              <input
                className="qr-input"
                type="number"
                min={2}
                max={1000}
                value={capacity}
                onChange={(e) => setCapacity(Number(e.target.value))}
              />
            </label>
            <label>
              {t('race.lobby.seconds')}
              <input
                className="qr-input"
                type="number"
                min={10}
                max={600}
                value={seconds}
                onChange={(e) => setSeconds(Number(e.target.value))}
              />
            </label>
            <button
              type="button"
              className="qr-btn"
              disabled={
                !Number.isSafeInteger(capacity) ||
                capacity < 2 ||
                capacity > 1000 ||
                !Number.isSafeInteger(seconds) ||
                seconds < 10 ||
                seconds > 600
              }
              onClick={() => void execute(() => act('race.lobbyOpen', { capacity, seconds }))}
            >
              {t('race.lobby.open')}
            </button>
          </>
        )}
        {lobby && pending && (
          <>
            <p role="status">
              {t('race.lobby.count', { count: lobby.count, capacity: lobby.capacity })}
            </p>
            <p>
              {t('race.lobby.remaining', {
                seconds: open ? Math.max(0, Math.ceil((lobby.closesAt - Date.now()) / 1000)) : 0,
              })}
            </p>
            {open && (
              <>
                <input
                  className="qr-input"
                  type="number"
                  min={1}
                  max={1000}
                  value={simulated}
                  onChange={(e) => setSimulated(Number(e.target.value))}
                  aria-label={t('race.lobby.simulate')}
                />
                <button
                  type="button"
                  className="qr-btn"
                  disabled={!Number.isSafeInteger(simulated) || simulated < 1 || simulated > 1000}
                  onClick={() =>
                    void execute(() =>
                      act('race.lobbyDemoJoin', { id: lobby.id, count: simulated }),
                    )
                  }
                >
                  {t('race.lobby.simulate')}
                </button>
              </>
            )}
            {lobby.state === 'open' && (
              <button
                type="button"
                className="qr-btn"
                onClick={() =>
                  void execute(() => act('race.lobbyClose', { id: lobby.id, cancel: false }))
                }
              >
                {t('race.lobby.close')}
              </button>
            )}
            <button
              type="button"
              className="qr-btn"
              onClick={() =>
                void execute(() => act('race.lobbyClose', { id: lobby.id, cancel: true }))
              }
            >
              {t('coin.cancel')}
            </button>
            <button
              type="button"
              className="qr-btn"
              disabled={open || lobby.count < 2}
              onClick={() => onPrepare(lobby.id)}
            >
              {t('race.lobby.prepare')}
            </button>
          </>
        )}
      </fieldset>
    </Panel>
  );
}
