import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Copy, Eye, EyeOff, KeyRound, MonitorPlay, RefreshCw } from 'lucide-react';
import { ALL_HUD_PARTS, type HudPart } from '@quantum-race/ui';
import { Panel } from '../components/Panel';
import { api, ApiError } from '../lib/api';
import { useUi } from '../lib/store';
import type { OverlayInfoDto, SimpleGiveawayDto } from '../../../shared/ipc';

const VIEWS = [
  'race',
  'standings',
  'countdown',
  'winner',
  'alerts',
  'prize',
  'coin',
  'banner',
  'quiz',
  'leaderboard',
  'subalerts',
] as const;
type View = (typeof VIEWS)[number];

interface Options {
  layout: 'auto' | 'landscape' | 'portrait';
  transparent: boolean;
  quality: 'auto' | 'high' | 'medium' | 'low';
  fps: 60 | 30;
  scale: 1 | 0.75 | 0.5;
  lang: 'es' | 'en';
  hud: HudPart[];
}

/** Starting points for the owner's PC (RX 7900 XT + OBS). Targets, not measured results. */
const PRESETS: Record<string, { size: string; options: Partial<Options> }> = {
  p1080: {
    size: '1920 × 1080',
    options: { layout: 'landscape', quality: 'auto', fps: 60, scale: 1 },
  },
  p1440: {
    size: '2560 × 1440',
    options: { layout: 'landscape', quality: 'auto', fps: 60, scale: 1 },
  },
  p2160: {
    size: '3840 × 2160',
    options: { layout: 'landscape', quality: 'auto', fps: 60, scale: 0.75 },
  },
  vertical: {
    size: '1080 × 1920',
    options: { layout: 'portrait', quality: 'auto', fps: 60, scale: 1 },
  },
};

function buildUrl(info: OverlayInfoDto, view: View, o: Options): string {
  // Each kind of source gets only its own key: a HUD key cannot open the race scope.
  const q = new URLSearchParams({
    token:
      view === 'race'
        ? info.raceToken
        : view === 'coin'
          ? info.coinToken
          : view === 'banner'
            ? info.bannerToken
            : view === 'quiz'
              ? info.quizToken
              : view === 'leaderboard'
                ? info.boardToken
                : view === 'subalerts'
                  ? info.alertToken
                  : info.hudToken,
    lang: o.lang,
  });
  // QR-042/043: the coin and banner sources have their own fixed 1920×1080 composition.
  // QR-027: the quiz source has its own fixed 1920×1080 composition too.
  // The quiz paints a moving space background unless "transparent" is ticked.
  // QR-054: the leaderboard source uses the same composition and background.
  if ((view === 'quiz' || view === 'leaderboard') && o.transparent) q.set('transparent', '1');
  if (
    view === 'coin' ||
    view === 'banner' ||
    view === 'quiz' ||
    view === 'leaderboard' ||
    view === 'subalerts'
  )
    return `${info.baseUrl}/overlay/${view}?${q}`;
  if (o.layout !== 'auto') q.set('layout', o.layout);
  if (view === 'race') {
    if (o.transparent) q.set('transparent', '1');
    if (o.quality !== 'auto') q.set('quality', o.quality);
    if (o.fps !== 60) q.set('fps', String(o.fps));
    if (o.scale !== 1) q.set('scale', String(o.scale));
    if (o.hud.length !== ALL_HUD_PARTS.length)
      q.set('hud', o.hud.length ? o.hud.join(',') : 'none');
  }
  return `${info.baseUrl}/overlay/${view}?${q}`;
}

export function Overlays() {
  const { t, i18n } = useTranslation();
  const toast = useUi((s) => s.toast);
  const [info, setInfo] = useState<OverlayInfoDto | null>(null);
  const [giveaway, setGiveaway] = useState<SimpleGiveawayDto | null>(null);
  const [reveal, setReveal] = useState(false);
  const [saved] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem('qr.overlay.options.v1') ?? 'null') as {
        preset?: string;
        options?: Partial<Options>;
      } | null;
    } catch {
      return null;
    }
  });
  const [preset, setPreset] = useState(
    saved?.preset && Object.hasOwn(PRESETS, saved.preset) ? saved.preset : 'p1080',
  );
  const [o, setO] = useState<Options>(() => {
    const v = saved?.options;
    return {
      layout: v?.layout === 'auto' || v?.layout === 'portrait' ? v.layout : 'landscape',
      transparent: v?.transparent === true,
      quality:
        v?.quality === 'high' || v?.quality === 'medium' || v?.quality === 'low'
          ? v.quality
          : 'auto',
      fps: v?.fps === 30 ? 30 : 60,
      scale: v?.scale === 0.75 || v?.scale === 0.5 ? v.scale : 1,
      lang: v?.lang === 'en' || v?.lang === 'es' ? v.lang : i18n.language === 'en' ? 'en' : 'es',
      hud: Array.isArray(v?.hud)
        ? ALL_HUD_PARTS.filter((p) => v.hud!.includes(p))
        : [...ALL_HUD_PARTS],
    };
  });

  useEffect(() => {
    try {
      localStorage.setItem('qr.overlay.options.v1', JSON.stringify({ preset, options: o }));
    } catch {
      // The current configuration remains usable if local storage is unavailable.
    }
  }, [preset, o]);

  useEffect(() => {
    const load = () => {
      void api<OverlayInfoDto>('overlay.info', {}).then(setInfo);
      void api<SimpleGiveawayDto>('giveaway.simple', {})
        .then(setGiveaway)
        .catch(() => setGiveaway(null));
    };
    load();
    // Refresh the connected-source status (QR-042) while the page is open.
    const id = setInterval(load, 3000);
    return () => clearInterval(id);
  }, []);

  const urls = useMemo(
    () => (info ? VIEWS.map((v) => ({ view: v, url: buildUrl(info, v, o) })) : []),
    [info, o],
  );

  const applyPreset = (key: string) => {
    setPreset(key);
    setO((x) => ({ ...x, ...PRESETS[key]?.options }));
  };

  const copy = (url: string) =>
    navigator.clipboard.writeText(url).then(() => toast('ok', t('overlays.copied')));

  const rotate = async () => {
    try {
      setInfo(await api<OverlayInfoDto>('overlay.rotateToken', {}));
      toast('ok', t('overlays.rotated'));
    } catch (e) {
      const code = e instanceof ApiError ? e.code : 'INTERNAL';
      if (code !== 'CANCELLED') toast('error', t(`errors.${code}`, { defaultValue: code }));
    }
  };

  const mask = (url: string) =>
    reveal || !info
      ? url
      : url
          .replace(info.raceToken, '•'.repeat(10))
          .replace(info.hudToken, '•'.repeat(10))
          .replace(info.coinToken, '•'.repeat(10))
          .replace(info.bannerToken, '•'.repeat(10))
          .replace(info.quizToken, '•'.repeat(10))
          .replace(info.boardToken, '•'.repeat(10))
          .replace(info.alertToken, '•'.repeat(10));

  const toggleBanner = async () => {
    if (!giveaway?.seasonId) return;
    try {
      setGiveaway(
        await api<SimpleGiveawayDto>('giveaway.banner', {
          seasonId: giveaway.seasonId,
          visible: !giveaway.bannerVisible,
        }),
      );
    } catch (e) {
      const code = e instanceof ApiError ? e.code : 'INTERNAL';
      toast('error', t(`errors.${code}`, { defaultValue: code }));
    }
  };

  const preview = async (view: 'coin' | 'banner' | 'quiz' | 'leaderboard' | 'subalerts') => {
    try {
      await api('overlay.preview', { view, lang: o.lang });
    } catch (e) {
      const code = e instanceof ApiError ? e.code : 'INTERNAL';
      toast('error', t(`errors.${code}`, { defaultValue: code }));
    }
  };

  return (
    <div className="flex flex-col gap-5">
      <header>
        <h1 className="qr-title text-[18px] text-cyan">{t('overlays.title')}</h1>
        <p className="mt-1 text-[13px] text-ink-dim">{t('overlays.subtitle')}</p>
      </header>

      <Panel title={t('overlays.server')}>
        {info ? (
          <div className="flex flex-wrap items-center gap-3 text-[13px]">
            <span
              className={`flex items-center gap-1.5 rounded border px-2 py-1 ${
                info.running ? 'border-ok/50 text-ok' : 'border-crit/50 text-crit'
              }`}
            >
              <MonitorPlay size={14} />
              {info.running ? t('overlays.running', { url: info.baseUrl }) : t('overlays.stopped')}
            </span>
            {info.error && <span className="text-crit">{info.error}</span>}
            <span className="text-ink-faint">{t('overlays.localOnly')}</span>
          </div>
        ) : (
          <RefreshCw className="animate-spin text-ink-dim" size={16} />
        )}
      </Panel>

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_320px]">
        <Panel title={t('overlays.sources')}>
          <div className="mb-3 flex items-center gap-2 text-[12px] text-ink-dim">
            <button type="button" className="qr-btn" onClick={() => setReveal((r) => !r)}>
              {reveal ? <EyeOff size={14} /> : <Eye size={14} />}{' '}
              {reveal ? t('overlays.hideKey') : t('overlays.showKey')}
            </button>
            <span>{t('overlays.keyWarning')}</span>
          </div>
          <div className="flex flex-col gap-2">
            {urls.map(({ view, url }) => (
              <div key={view} className="rounded border border-cyan/15 p-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="text-[13px] font-semibold text-ink">
                      {t(`overlays.view.${view}`)}
                    </div>
                    <div className="text-[11.5px] text-ink-faint">
                      {t(`overlays.viewHelp.${view}`)}
                    </div>
                    {view === 'coin' && info && (
                      <div
                        className={`mt-0.5 text-[11.5px] ${info.coinClients > 0 ? 'text-ok' : 'text-ink-faint'}`}
                      >
                        {t('overlays.coinClients', { count: info.coinClients })}
                      </div>
                    )}
                    {view === 'quiz' && info && (
                      <div
                        className={`mt-0.5 text-[11.5px] ${info.quizClients > 0 ? 'text-ok' : 'text-ink-faint'}`}
                      >
                        {t('overlays.coinClients', { count: info.quizClients })}
                      </div>
                    )}
                    {view === 'subalerts' && info && (
                      <div
                        className={`mt-0.5 text-[11.5px] ${info.alertClients > 0 ? 'text-ok' : 'text-ink-faint'}`}
                      >
                        {t('overlays.coinClients', { count: info.alertClients })}
                      </div>
                    )}
                    {view === 'leaderboard' && info && (
                      <div
                        className={`mt-0.5 text-[11.5px] ${info.boardClients > 0 ? 'text-ok' : 'text-ink-faint'}`}
                      >
                        {t('overlays.coinClients', { count: info.boardClients })}
                      </div>
                    )}
                    {view === 'banner' && info && (
                      <div className="mt-0.5 text-[11.5px] text-ink-faint">
                        <span className={info.bannerClients > 0 ? 'text-ok' : ''}>
                          {t('overlays.coinClients', { count: info.bannerClients })}
                        </span>
                        {' · '}
                        {giveaway?.seasonId
                          ? t(
                              giveaway.bannerVisible
                                ? 'overlays.bannerShown'
                                : 'overlays.bannerHidden',
                            )
                          : t('overlays.bannerNone')}
                      </div>
                    )}
                  </div>
                  <div className="flex gap-1.5">
                    {view === 'banner' && giveaway?.seasonId && (
                      <button type="button" className="qr-btn" onClick={() => void toggleBanner()}>
                        {giveaway.bannerVisible ? <EyeOff size={14} /> : <Eye size={14} />}{' '}
                        {t(giveaway.bannerVisible ? 'overlays.bannerHide' : 'overlays.bannerShow')}
                      </button>
                    )}
                    {(view === 'coin' ||
                      view === 'banner' ||
                      view === 'quiz' ||
                      view === 'leaderboard' ||
                      view === 'subalerts') && (
                      <button
                        type="button"
                        className="qr-btn"
                        disabled={!info?.running}
                        onClick={() => void preview(view)}
                      >
                        <MonitorPlay size={14} /> {t('overlays.preview')}
                      </button>
                    )}
                    <button type="button" className="qr-btn" onClick={() => void copy(url)}>
                      <Copy size={14} /> {t('overlays.copy')}
                    </button>
                  </div>
                </div>
                <div className="qr-num mt-1.5 break-all text-[11px] text-ink-dim">{mask(url)}</div>
              </div>
            ))}
          </div>
          <ol className="mt-4 list-decimal space-y-1 pl-5 text-[12px] text-ink-dim">
            <li>{t('overlays.howto.1')}</li>
            <li>{t('overlays.howto.2', { size: PRESETS[preset]?.size ?? '' })}</li>
            <li>{t('overlays.howto.3')}</li>
            <li>{t('overlays.howto.4')}</li>
          </ol>
        </Panel>

        <div className="flex flex-col gap-4">
          <Panel title={t('overlays.preset')}>
            <div className="grid grid-cols-2 gap-1.5">
              {Object.entries(PRESETS).map(([key, p]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => applyPreset(key)}
                  className={`rounded border px-2 py-1.5 text-left text-[12px] ${
                    preset === key
                      ? 'border-cyan bg-cyan/15 text-cyan'
                      : 'border-cyan/15 text-ink-dim hover:text-ink'
                  }`}
                >
                  <div className="font-semibold">{t(`overlays.presets.${key}`)}</div>
                  <div className="qr-num text-[11px]">{p.size}</div>
                </button>
              ))}
            </div>
            <p className="mt-2 text-[11.5px] leading-snug text-ink-faint">
              {t('overlays.presetNote')}
            </p>
          </Panel>

          <Panel title={t('overlays.options')}>
            <div className="grid grid-cols-2 gap-2 text-[11.5px] text-ink-dim">
              <label>
                {t('overlays.layout')}
                <select
                  className="qr-input mt-1"
                  value={o.layout}
                  onChange={(e) => setO({ ...o, layout: e.target.value as Options['layout'] })}
                >
                  <option value="landscape">16:9</option>
                  <option value="portrait">9:16</option>
                  <option value="auto">{t('overlays.auto')}</option>
                </select>
              </label>
              <label>
                {t('race.quality.title')}
                <select
                  className="qr-input mt-1"
                  value={o.quality}
                  onChange={(e) => setO({ ...o, quality: e.target.value as Options['quality'] })}
                >
                  {(['auto', 'high', 'medium', 'low'] as const).map((q) => (
                    <option key={q} value={q}>
                      {t(`race.quality.${q}`)}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                FPS
                <select
                  className="qr-input mt-1"
                  value={o.fps}
                  onChange={(e) => setO({ ...o, fps: Number(e.target.value) as Options['fps'] })}
                >
                  <option value={60}>60</option>
                  <option value={30}>30</option>
                </select>
              </label>
              <label>
                {t('overlays.scale')}
                <select
                  className="qr-input mt-1"
                  value={o.scale}
                  onChange={(e) =>
                    setO({ ...o, scale: Number(e.target.value) as Options['scale'] })
                  }
                >
                  <option value={1}>100 %</option>
                  <option value={0.75}>75 %</option>
                  <option value={0.5}>50 %</option>
                </select>
              </label>
              <label className="col-span-2">
                {t('overlays.lang')}
                <select
                  className="qr-input mt-1"
                  value={o.lang}
                  onChange={(e) => setO({ ...o, lang: e.target.value as Options['lang'] })}
                >
                  <option value="es">Español</option>
                  <option value="en">English</option>
                </select>
              </label>
            </div>
            <label className="mt-3 flex items-center gap-2 text-[12.5px] text-ink-dim">
              <input
                type="checkbox"
                checked={o.transparent}
                onChange={(e) => setO({ ...o, transparent: e.target.checked })}
              />
              {t('overlays.transparent')}
            </label>
            <div className="mt-3 text-[11.5px] text-ink-dim">{t('overlays.hudParts')}</div>
            <div className="mt-1 grid grid-cols-2 gap-1 text-[12px] text-ink-dim">
              {ALL_HUD_PARTS.map((p) => (
                <label key={p} className="flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={o.hud.includes(p)}
                    onChange={(e) =>
                      setO({
                        ...o,
                        hud: e.target.checked ? [...o.hud, p] : o.hud.filter((x) => x !== p),
                      })
                    }
                  />
                  {t(`overlays.part.${p}`)}
                </label>
              ))}
            </div>
            <p className="mt-2 text-[11.5px] text-ink-faint">{t('overlays.badgeNote')}</p>
          </Panel>

          <Panel title={t('overlays.key')}>
            <p className="text-[12px] leading-snug text-ink-dim">{t('overlays.keyHelp')}</p>
            <button
              type="button"
              className="qr-btn mt-3 w-full justify-center"
              onClick={() => void rotate()}
            >
              <KeyRound size={14} /> {t('overlays.rotate')}
            </button>
          </Panel>
        </div>
      </div>
    </div>
  );
}
