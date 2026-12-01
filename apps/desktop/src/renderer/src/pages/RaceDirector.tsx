import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Expand, FlaskConical, Pause, Play, RotateCcw, ShieldCheck, Video } from 'lucide-react';
import { planRace, type RacePlan } from '@quantum-race/race-engine';
import { RaceView, type CameraMode, type Quality } from '@quantum-race/race-renderer';
import { Panel } from '../components/Panel';
import { api, ApiError } from '../lib/api';
import { useUi } from '../lib/store';
import type { RaceStartDto } from '../../../shared/ipc';
import { RaceHud } from './RaceHud';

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

interface LoadedRace {
  dto: RaceStartDto;
  plan: RacePlan;
  replay: boolean;
}

function storedQuality(): Quality {
  try {
    const q = localStorage.getItem('qr.race.quality');
    return q === 'low' || q === 'high' ? q : 'medium';
  } catch {
    return 'medium';
  }
}

function playedKey(dto: RaceStartDto): string | null {
  return dto.drawId ? `qr.race.played.${dto.drawId}` : null;
}

function wasPlayed(dto: RaceStartDto): boolean {
  const key = playedKey(dto);
  if (!key) return false;
  try {
    return localStorage.getItem(key) !== null;
  } catch {
    return false;
  }
}

export function RaceDirector() {
  const { t } = useTranslation();
  const mode = useUi((s) => s.mode);
  const motion = useUi((s) => s.motion);
  const toast = useUi((s) => s.toast);
  const frameRef = useRef<HTMLDivElement>(null);
  const hostRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<RaceView | null>(null);
  const timeRef = useRef(0);
  const raceRef = useRef<LoadedRace | null>(null);
  const [race, setRace] = useState<LoadedRace | null>(null);
  const [now, setNow] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [camera, setCamera] = useState<CameraMode>('auto');
  const [quality, setQuality] = useState<Quality>(storedQuality);
  const [labels, setLabels] = useState(true);
  const [duration, setDuration] = useState(100_000);
  const [size, setSize] = useState(50);
  const [source, setSource] = useState<'season' | 'synthetic'>('season');
  const [winner, setWinner] = useState<'weighted' | 'oneTicket' | 'favorite'>('weighted');
  const [busy, setBusy] = useState(false);
  const [noWebgl, setNoWebgl] = useState(false);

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
        onFrame: (ms) => {
          timeRef.current = ms;
        },
        onEnd: () => setPlaying(false),
      });
    } catch {
      // No GPU / WebGL: keep the rest of the app usable and say so.
      setNoWebgl(true);
      return;
    }
    setNoWebgl(false);
    viewRef.current = view;
    const current = raceRef.current;
    if (current) {
      view.load(current.plan, current.dto.input.winnerName);
      view.seek(timeRef.current);
    }
    return () => {
      view.dispose();
      viewRef.current = null;
    };
  }, [quality, labels]);

  useEffect(() => viewRef.current?.setReducedMotion(motion === 'reduced'), [motion]);

  useEffect(() => {
    const id = window.setInterval(() => setNow(timeRef.current), 100);
    return () => window.clearInterval(id);
  }, []);

  const load = (dto: RaceStartDto, ms = duration) => {
    const plan = planRace({ ...dto.input, durationMs: ms });
    const loaded: LoadedRace = { dto, plan, replay: wasPlayed(dto) };
    viewRef.current?.load(plan, dto.input.winnerName);
    viewRef.current?.setCameraMode('auto');
    timeRef.current = 0;
    raceRef.current = loaded;
    setRace(loaded);
    setNow(0);
    setPlaying(false);
    setCamera('auto');
    toast('ok', t('race.loaded', { n: plan.ships.length }));
  };

  const fetchRace = async (method: 'race.official' | 'race.demo') => {
    setBusy(true);
    try {
      const dto =
        method === 'race.official'
          ? await api<RaceStartDto>('race.official', {})
          : await api<RaceStartDto>('race.demo', { size, source, winner });
      load(dto);
    } catch (e) {
      const code = e instanceof ApiError ? e.code : 'INTERNAL';
      toast('error', t(`errors.${code}`, { defaultValue: code }));
    } finally {
      setBusy(false);
    }
  };

  const play = () => {
    const view = viewRef.current;
    const current = raceRef.current;
    if (!view || !current) return;
    const key = playedKey(current.dto);
    if (key) {
      try {
        localStorage.setItem(key, String(Date.now()));
      } catch {
        /* storage unavailable: replay marker is best-effort */
      }
    }
    view.play();
    setPlaying(true);
  };

  const pause = () => {
    viewRef.current?.pause();
    setPlaying(false);
  };

  const restart = () => {
    const current = raceRef.current;
    if (!current || !viewRef.current) return;
    // Same plan, same result: only the presentation starts again.
    const again = { ...current, replay: current.dto.drawId !== null || current.replay };
    raceRef.current = again;
    setRace(again);
    viewRef.current.seek(0);
    play();
  };

  const changeDuration = (ms: number) => {
    setDuration(ms);
    if (raceRef.current && !playing) load(raceRef.current.dto, ms);
  };

  const pickCamera = (c: CameraMode) => {
    setCamera(c);
    viewRef.current?.setCameraMode(c);
  };

  const pickQuality = (q: Quality) => {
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
            ) : race ? (
              <RaceHud plan={race.plan} dto={race.dto} t={now} replay={race.replay} />
            ) : (
              <div className="absolute inset-0 flex items-center justify-center text-[14px] text-ink-dim">
                {t('race.empty')}
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {playing ? (
              <button type="button" className="qr-btn" onClick={pause} disabled={!race}>
                <Pause size={15} /> {t('race.pause')}
              </button>
            ) : (
              <button
                type="button"
                className="qr-btn qr-btn-violet"
                onClick={play}
                disabled={!race}
              >
                <Play size={15} /> {t('race.play')}
              </button>
            )}
            <button type="button" className="qr-btn" onClick={restart} disabled={!race}>
              <RotateCcw size={15} /> {t('race.restart')}
            </button>
            <button type="button" className="qr-btn" onClick={fullscreen} disabled={!race}>
              <Expand size={15} /> {t('race.fullscreen')}
            </button>
            {race && (
              <input
                type="range"
                className="ml-2 min-w-[160px] flex-1 accent-cyan"
                min={0}
                max={race.plan.durationMs}
                step={100}
                value={now}
                aria-label="timeline"
                onChange={(e) => {
                  const ms = Number(e.target.value);
                  viewRef.current?.seek(ms);
                  timeRef.current = ms;
                  setNow(ms);
                }}
              />
            )}
          </div>
          <p className="text-[12px] leading-relaxed text-ink-faint">{t('race.disclaimer')}</p>
        </div>

        <div className="flex flex-col gap-4">
          <Panel title={t('race.source.title')}>
            <button
              type="button"
              className="qr-btn w-full justify-center"
              disabled={busy}
              onClick={() => fetchRace('race.official')}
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
                onChange={(e) => changeDuration(Number(e.target.value))}
              >
                {DURATIONS.map((d) => (
                  <option key={d} value={d}>
                    {d / 1000} s
                  </option>
                ))}
              </select>
            </label>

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
                      onChange={(e) => setSource(e.target.value as 'season' | 'synthetic')}
                    >
                      <option value="season">{t('race.source.fromSeason')}</option>
                      <option value="synthetic">{t('race.source.fromSynthetic')}</option>
                    </select>
                  </label>
                </div>
                <label className="mt-2 block text-[11.5px] text-ink-dim">
                  {t('race.source.winner')}
                  <select
                    className="qr-input mt-1"
                    value={winner}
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
                  onClick={() => fetchRace('race.demo')}
                >
                  <FlaskConical size={15} /> {t('race.source.generate')}
                </button>
              </div>
            )}
          </Panel>

          <Panel title={t('race.camera.title')}>
            <div className="grid grid-cols-2 gap-1.5">
              {CAMERAS.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => pickCamera(c)}
                  disabled={!race}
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
              {(['low', 'medium', 'high'] as Quality[]).map((q) => (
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
