import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import {
  AlertTriangle,
  Ban,
  Coins,
  Flag,
  Flame,
  Gift,
  Lock,
  MonitorPlay,
  Play,
  Radio,
  RefreshCw,
  Rocket,
  ShieldCheck,
  Ticket,
  Timer,
  Trophy,
  Users,
  WifiOff,
} from 'lucide-react';
import {
  EmptyState,
  SegmentedControl,
  StatusBadge,
  SuitButton,
  SuitModal,
  SuitPanel,
  TelemetryStat,
  type SegmentedOption,
  type SuitLocale,
} from '@quantum-race/suit-ui';
import {
  RACE_MUSIC_CATALOG,
  SUIT_SHIPS,
  SuitShipGraphic,
  isSuitShipId,
} from '@quantum-race/suit-renderers';
import { formatTimerSeconds } from '@quantum-race/suit-renderers/minigame-models';
import { HangarPreviewPanel } from '../components/HangarPreviewPanel';
import { RaceCatalogExplorerPanel } from '../components/RaceCatalogExplorerPanel';
import { RaceMusicPanel } from '../components/RaceMusicPanel';
import { RaceTrackBlueprintCard } from '../components/RaceTrackBlueprintCard';
import { arcadeBadgeKind } from '../components/arcadeGiveawayModels';
import {
  DEFAULT_LIVE_RACE_DRAFT,
  LIVE_RACE_BOUNDS,
  RACE_CLOSED_SYSTEMS,
  RACE_MUSIC_TRACKS,
  RACE_OPEN_SYSTEMS,
  RACE_SIZES,
  RACE_SIZE_SECONDS,
  computeRaceRemainingMs,
  customSongId,
  customSongTrack,
  deriveRaceBadge,
  isClosedRaceSystem,
  isRaceInProgress,
  isRaceMusicTrack,
  lapsForSystem,
  mapRaceIpcError,
  raceEndReasonKey,
  raceTargetSeconds,
  validateLiveRaceConfig,
  type LiveRaceDraft,
} from '../components/raceLiveModels';
import {
  raceIpc,
  raceMusicIpc,
  type RaceMusicStatus,
  type RaceMusicTrack,
  type RacePrizeKind,
  type RaceSize,
  type RaceState,
  type RaceSystem,
} from '../ipc/race';

interface RacePageProps {
  onOpenObs?: () => void;
}

const POLL_INTERVAL_MS = 1_000;
const COUNTDOWN_TICK_MS = 250;
const SYSTEM_NAMES: Record<RaceSystem, string> = {
  stanton: 'Stanton',
  pyro: 'Pyro',
  nyx: 'Nyx',
  terra: 'Terra',
  crusader: 'Crusader',
  arccorp: 'ArcCorp',
  microtech: 'microTech',
  hurston: 'Hurston',
  grimhex: 'GrimHEX',
  orison: 'Orison',
};
const MUSIC_TITLES = new Map<string, string>(RACE_MUSIC_CATALOG.map((m) => [m.id, m.title]));

/**
 * Quantum Race live desktop console (SQP-033), on the Rust `raceIpc` (SQP-032):
 * - a race opens only while the stream is live; viewers join with `!unirse`;
 * - the lobby closes into a 10 s countdown, then the Rust simulation runs;
 * - the podium is paid 55/30/15 (or La Caja to 1st) by Rust, never here;
 * - a cancel or a stream drop refunds every entry fee.
 */
export function RacePage({ onOpenObs }: RacePageProps) {
  const { t, i18n } = useTranslation();
  const locale: SuitLocale = i18n.language === 'en' ? 'en' : 'es';

  const [raceState, setRaceState] = useState<RaceState | null>(null);
  const [syncedAtMs, setSyncedAtMs] = useState<number>(() => Date.now());
  const [tickNowMs, setTickNowMs] = useState<number>(() => Date.now());
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busy, setBusy] = useState<'open' | 'cancel' | null>(null);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [draft, setDraft] = useState<LiveRaceDraft>(DEFAULT_LIVE_RACE_DRAFT);
  const [formError, setFormError] = useState<string | null>(null);

  const mountedRef = useRef(true);
  // One `race_get_state` at a time: a slow reply never piles up polls.
  const inFlightRef = useRef(false);

  const refreshState = useCallback(async () => {
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    try {
      const next = await raceIpc.getState();
      if (!mountedRef.current) return;
      const now = Date.now();
      setRaceState(next);
      setSyncedAtMs(now);
      setTickNowMs(now);
      setLoadError(null);
    } catch (err) {
      if (!mountedRef.current) return;
      setLoadError(t(mapRaceIpcError(err, 'load')));
    } finally {
      inFlightRef.current = false;
      if (mountedRef.current) setLoading(false);
    }
  }, [t]);

  // The streamer's own songs (SQP-045), read once.
  const [music, setMusic] = useState<RaceMusicStatus | null>(null);
  const [musicLoadFailed, setMusicLoadFailed] = useState(false);
  useEffect(() => {
    let alive = true;
    raceMusicIpc
      .list()
      .then((s) => alive && setMusic(s))
      .catch(() => alive && setMusicLoadFailed(true));
    return () => {
      alive = false;
    };
  }, []);
  const handleMusic = (next: RaceMusicStatus) => {
    setMusic(next);
    setMusicLoadFailed(false);
    // A removed song is no longer a choice.
    setDraft((p) => {
      const id = customSongId(p.musicTrack);
      return id && !next.songs.some((s) => s.id === id) ? { ...p, musicTrack: 'auto' } : p;
    });
  };

  // 1 s polling while the page is visible (SQP-032 contract).
  useEffect(() => {
    mountedRef.current = true;
    void refreshState();
    const intervalId = window.setInterval(() => {
      if (document.visibilityState === 'visible') void refreshState();
    }, POLL_INTERVAL_MS);
    const onVisibility = () => {
      if (document.visibilityState === 'visible') void refreshState();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      mountedRef.current = false;
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [refreshState]);

  const race = raceState?.race ?? null;
  const inProgress = isRaceInProgress(race);
  const isLive = raceState?.live ?? false;
  const standings = raceState?.standings ?? [];
  const timed = race?.phase === 'lobby' || race?.phase === 'countdown';

  // Smooth local timer between the 1 s polls.
  useEffect(() => {
    if (!timed) return;
    const id = window.setInterval(() => setTickNowMs(Date.now()), COUNTDOWN_TICK_MS);
    return () => window.clearInterval(id);
  }, [timed]);

  const remainingMs = useMemo(
    () =>
      raceState
        ? computeRaceRemainingMs(raceState.race, raceState.serverNow, tickNowMs - syncedAtMs)
        : 0,
    [raceState, tickNowMs, syncedAtMs],
  );

  const shipMetaById = useMemo(() => {
    const map = new Map<string, { name: string; accent: string }>();
    for (const s of SUIT_SHIPS) {
      map.set(s.id, { name: s.name[locale], accent: s.palette.accent });
    }
    return map;
  }, [locale]);

  const number = useMemo(
    () => new Intl.NumberFormat(locale === 'en' ? 'en-US' : 'es-ES'),
    [locale],
  );

  const statusBadge = loadError ? 'error' : deriveRaceBadge(race);
  // Only on a fresh state: live, no race in progress, nothing pending.
  const canOpen = !loading && !loadError && isLive && !inProgress && busy === null;

  const prizeKindOptions: SegmentedOption<RacePrizeKind>[] = [
    { value: 'qc', label: t('arcade.rewardKind.qc'), icon: Coins },
    { value: 'tickets', label: t('arcade.rewardKind.tickets'), icon: Ticket },
    { value: 'caja', label: t('race.prizeKind.caja'), icon: Gift },
  ];
  const draftClosed = isClosedRaceSystem(draft.system);
  const groupOptions: SegmentedOption<'open' | 'closed'>[] = [
    { value: 'open', label: t('race.catalog.groupOpen') },
    { value: 'closed', label: t('race.catalog.groupClosed') },
  ];
  const systemOptions: SegmentedOption<RaceSystem>[] = (
    draftClosed ? RACE_CLOSED_SYSTEMS : RACE_OPEN_SYSTEMS
  ).map((s) => ({
    value: s,
    label: SYSTEM_NAMES[s],
  }));
  const musicLabel = (m: RaceMusicTrack) =>
    m === 'auto' || m === 'off'
      ? t(`race.music.${m}`)
      : (MUSIC_TITLES.get(m) ?? SYSTEM_NAMES[m as RaceSystem] ?? m);
  const variantOptions: SegmentedOption<string>[] = [0, 1, 2, 3, 4].map((v) => ({
    value: String(v),
    label: String(v + 1),
  }));
  const sizeOptions: SegmentedOption<RaceSize>[] = RACE_SIZES.map((s) => ({
    value: s,
    label: t('race.sizes.label', { size: t(`race.sizes.${s}`), seconds: RACE_SIZE_SECONDS[s] }),
  }));

  const prizeBounds =
    draft.prizeKind === 'tickets' ? LIVE_RACE_BOUNDS.prizeTickets : LIVE_RACE_BOUNDS.prizeQc;

  const edit = (patch: Partial<LiveRaceDraft>) => {
    setDraft((p) => {
      const next = { ...p, ...patch };
      // Open routes run once; a circuit keeps a valid lap count.
      return patch.system ? { ...next, laps: lapsForSystem(next.system, p.laps) } : next;
    });
    setFormError(null);
    setActionError(null);
  };

  const handleOpenRace = async (e: FormEvent) => {
    e.preventDefault();
    // Enter in a field submits too: the same guard as the button.
    if (!canOpen) return;
    setActionError(null);
    const check = validateLiveRaceConfig(draft);
    if (!check.ok) {
      const key =
        check.reason === 'notInteger'
          ? 'arcade.errors.notInteger'
          : check.reason === 'required'
            ? 'arcade.errors.required'
            : check.reason === 'tooLong'
              ? 'arcade.errors.tooLong'
              : check.reason === 'feeNotBelowPrize'
                ? 'race.errors.feeNotBelowPrize'
                : 'arcade.errors.outOfRange';
      setFormError(
        t(key, {
          field: t(`race.fields.${check.field}`),
          min: check.min ?? 0,
          max: check.max ?? LIVE_RACE_BOUNDS.cajaLabelMaxLen,
        }),
      );
      return;
    }
    setFormError(null);
    setBusy('open');
    try {
      await raceIpc.open(check.config);
      await refreshState();
    } catch (err) {
      if (mountedRef.current) setActionError(t(mapRaceIpcError(err, 'open')));
    } finally {
      if (mountedRef.current) setBusy(null);
    }
  };

  const handleConfirmCancel = async () => {
    setCancelOpen(false);
    if (!isRaceInProgress(race)) return;
    const targetId = race.id;
    setActionError(null);
    setBusy('cancel');
    try {
      await raceIpc.cancel(targetId);
      await refreshState();
    } catch (err) {
      if (mountedRef.current) setActionError(t(mapRaceIpcError(err, 'cancel')));
    } finally {
      if (mountedRef.current) setBusy(null);
    }
  };

  const prizeOf = (amount: number | null) =>
    race?.config.prizeKind === 'caja'
      ? (race.config.cajaLabel ?? t('race.prizeKind.caja'))
      : amount === null
        ? ''
        : `+${number.format(amount)} ${t(`arcade.rewardKind.${race?.config.prizeKind ?? 'qc'}`)}`;

  return (
    <div className="suit-grid">
      <SuitPanel
        title={t('race.consoleTitle')}
        code="RACE-01"
        tone={loadError || actionError ? 'crimson' : 'violet'}
        className="suit-span-2"
        actions={
          <div className="suit-comms-badges">
            <StatusBadge status={isLive ? 'online' : 'offline'} showLed pulse={isLive}>
              {isLive ? t('race.liveStreamOn') : t('race.liveStreamOff')}
            </StatusBadge>
            <StatusBadge
              status={arcadeBadgeKind(statusBadge)}
              showLed
              pulse={race?.phase === 'running' || race?.phase === 'countdown'}
            >
              {t(`arcade.phase.${statusBadge}`)}
            </StatusBadge>
          </div>
        }
      >
        <div className="suit-arcade-console">
          <div className="suit-earning-banner">
            <div className="suit-earning-banner-copy">
              {isLive ? <Radio size={16} aria-hidden /> : <WifiOff size={16} aria-hidden />}
              <span>{isLive ? t('race.liveNoticeOnline') : t('race.liveNoticeOffline')}</span>
            </div>
            <div className="suit-earning-banner-meta">
              {timed && (
                <span className="suit-cmd-chip suit-num">
                  <Timer size={12} aria-hidden />{' '}
                  {race?.phase === 'lobby' ? t('race.entriesClose') : t('race.startsIn')}{' '}
                  {formatTimerSeconds(remainingMs)}
                </span>
              )}
              {race && (
                <span className="suit-cmd-chip suit-num">
                  <Flag size={12} aria-hidden /> {SYSTEM_NAMES[race.config.system]}{' '}
                  {race.config.variant + 1} · {t(`race.sizes.${race.config.size}`)}
                  {isClosedRaceSystem(race.config.system) &&
                    ` · ${t('race.statusLaps', { laps: race.config.laps })}`}
                </span>
              )}
              {onOpenObs && (
                <SuitButton onClick={onOpenObs}>
                  <MonitorPlay size={14} aria-hidden />
                  {t('nav.obs')}
                </SuitButton>
              )}
              <SuitButton onClick={() => void refreshState()} disabled={busy !== null}>
                <RefreshCw size={14} aria-hidden />
                {t('race.refresh')}
              </SuitButton>
              {inProgress && (
                <SuitButton
                  variant="danger"
                  onClick={() => setCancelOpen(true)}
                  disabled={busy !== null}
                >
                  <Ban size={14} aria-hidden />
                  {t('arcade.cancelSession')}
                </SuitButton>
              )}
            </div>
          </div>

          {(loadError || actionError) && (
            <div className="suit-inline-alert is-error" role="alert">
              <AlertTriangle size={15} aria-hidden />
              <span>{actionError ?? loadError}</span>
            </div>
          )}

          {race?.phase === 'cancelled' && (
            <div className="suit-inline-alert is-warn" role="status">
              <Ban size={15} aria-hidden />
              <span>
                {t(raceEndReasonKey(race.endReason))}{' '}
                {t('race.refundedNotice', { count: race.refunded })}
              </span>
            </div>
          )}

          <div className="suit-stats">
            <TelemetryStat
              label={t('race.stats.prize')}
              value={race ? (race.config.prizeKind === 'caja' ? 1 : race.config.prizeAmount) : 0}
              locale={locale}
              unit={
                race?.config.prizeKind === 'caja'
                  ? t('race.prizeKind.caja')
                  : t(`arcade.rewardKind.${race?.config.prizeKind ?? 'qc'}`)
              }
              sublabel={race?.config.cajaLabel ?? undefined}
              icon={
                race?.config.prizeKind === 'caja'
                  ? Gift
                  : race?.config.prizeKind === 'tickets'
                    ? Ticket
                    : Coins
              }
              tone="amber"
            />
            <TelemetryStat
              label={t('race.stats.pilots')}
              value={race?.pilots.length ?? 0}
              locale={locale}
              icon={Users}
              tone="cyan"
            />
            <TelemetryStat
              label={t('race.stats.entryFee')}
              value={race?.config.entryFeeQc ?? 0}
              locale={locale}
              unit="QC"
              icon={Flame}
              tone="violet"
            />
          </div>

          {!race ? (
            <EmptyState
              icon={Rocket}
              title={t('race.emptyTitle')}
              description={t('race.emptyDesc')}
            />
          ) : race.phase === 'lobby' ? (
            <div className="suit-race-standings">
              <p className="suit-hint">{t('race.lobbyHint')}</p>
              {race.pilots.length === 0 ? (
                <p className="suit-hint">{t('race.lobbyEmpty')}</p>
              ) : (
                <div className="suit-arcade-chips">
                  {race.pilots.map((name, i) => (
                    <span key={`${i}-${name}`} className="suit-cmd-chip">
                      {name}
                    </span>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <div className="suit-race-standings">
              {standings.map((pilot) => {
                const shipMeta = shipMetaById.get(pilot.shipId);
                const rankClass =
                  pilot.place === 1
                    ? ' is-rank-1'
                    : pilot.place === 2
                      ? ' is-rank-2'
                      : pilot.place === 3
                        ? ' is-rank-3'
                        : '';
                return (
                  <div
                    key={pilot.place}
                    className={`suit-race-row${rankClass}`}
                    style={shipMeta ? { ['--ship-accent' as string]: shipMeta.accent } : undefined}
                  >
                    <div className="suit-race-row-head">
                      <div className="suit-arcade-chips">
                        <span className={`suit-cmd-chip suit-num suit-race-rank${rankClass}`}>
                          #{pilot.place}
                        </span>
                        {isSuitShipId(pilot.shipId) && (
                          <span className="suit-race-ship-thumb" aria-hidden>
                            <SuitShipGraphic
                              shipId={pilot.shipId}
                              turbo={pilot.turbo}
                              width={42}
                              height={22}
                            />
                          </span>
                        )}
                        <span className="suit-title">{pilot.displayName}</span>
                        <span className="suit-hint">{shipMeta?.name ?? pilot.shipId}</span>
                      </div>
                      <div className="suit-arcade-chips suit-num">
                        {pilot.turbo && (
                          <StatusBadge status="online" showLed pulse>
                            !turbo
                          </StatusBadge>
                        )}
                        {pilot.shield && (
                          <span className="suit-hint">
                            <ShieldCheck size={12} aria-hidden /> {t('race.shield')}
                          </span>
                        )}
                        {pilot.respawning && (
                          <StatusBadge status="standby">{t('race.respawning')}</StatusBadge>
                        )}
                        {pilot.finishedRank !== null && (
                          <StatusBadge status="online">
                            {t('race.finishedRank', { rank: pilot.finishedRank })}
                          </StatusBadge>
                        )}
                        <span className="suit-hint">
                          {t('race.turbosLeft', { count: pilot.turbosLeft })}
                        </span>
                        <span className="suit-cmd-chip">
                          {Math.floor(pilot.progressPermille / 10)}%
                        </span>
                      </div>
                    </div>
                    <div className="suit-race-track" aria-hidden>
                      <div
                        className={`suit-race-fill${pilot.turbo ? ' is-turbo' : ''}`}
                        style={{ width: `${pilot.progressPermille / 10}%` }}
                      />
                    </div>
                  </div>
                );
              })}

              {race.phase === 'finished' ? (
                <div className="suit-arcade-winners" role="status">
                  <div className="suit-arcade-winners-head">
                    <Trophy size={16} aria-hidden />
                    <span className="suit-title">{t('race.podiumTitle')}</span>
                  </div>
                  <div className="suit-arcade-chips">
                    {race.podium.map((p) => (
                      <span key={p.rank} className="suit-cmd-chip suit-num">
                        #{p.rank} {p.displayName}
                        {p.paid ? ` · ${prizeOf(p.amount)}` : ` · ${t('race.podiumUnpaid')}`}
                      </span>
                    ))}
                  </div>
                </div>
              ) : (
                race.phase !== 'cancelled' && (
                  <div className="suit-arcade-secret-row">
                    <Lock size={14} aria-hidden />
                    <span>{t('race.hiddenPodiumNotice')}</span>
                  </div>
                )
              )}
            </div>
          )}
        </div>
      </SuitPanel>

      <SuitPanel title={t('race.liveConfigTitle')} code="RACE-02" tone="cyan">
        <form className="suit-earning-form" onSubmit={(e) => void handleOpenRace(e)} noValidate>
          <p className="suit-hint">{t('race.liveConfigHint')}</p>
          <div className="suit-earning-grid">
            <div className="suit-field">
              <span className="suit-field-label">{t('race.fields.group')}</span>
              <SegmentedControl
                value={draftClosed ? 'closed' : 'open'}
                options={groupOptions}
                onChange={(g) =>
                  edit({ system: g === 'closed' ? RACE_CLOSED_SYSTEMS[0] : RACE_OPEN_SYSTEMS[0] })
                }
                ariaLabel={t('race.fields.group')}
              />
            </div>
            <div className="suit-field">
              <span className="suit-field-label">{t('race.fields.system')}</span>
              <SegmentedControl
                value={draft.system}
                options={systemOptions}
                onChange={(system) => edit({ system })}
                ariaLabel={t('race.fields.system')}
              />
            </div>
            <div className="suit-field">
              <span className="suit-field-label">{t('race.fields.variant')}</span>
              <SegmentedControl
                value={String(draft.variant)}
                options={variantOptions}
                onChange={(v) => edit({ variant: Number(v) })}
                ariaLabel={t('race.fields.variant')}
              />
            </div>
            <div className="suit-field">
              <span className="suit-field-label">{t('race.fields.size')}</span>
              <SegmentedControl
                value={draft.size}
                options={sizeOptions}
                onChange={(size) => edit({ size })}
                ariaLabel={t('race.fields.size')}
              />
            </div>
            {draftClosed && (
              <div className="suit-field">
                <span className="suit-field-label">
                  {t('race.fields.laps')} ({LIVE_RACE_BOUNDS.laps.min}–{LIVE_RACE_BOUNDS.laps.max})
                </span>
                <div
                  className="suit-race-lap-stepper"
                  role="group"
                  aria-label={t('race.fields.laps')}
                >
                  <SuitButton
                    onClick={() =>
                      edit({ laps: Math.max(LIVE_RACE_BOUNDS.laps.min, draft.laps - 1) })
                    }
                    disabled={busy !== null || draft.laps <= LIVE_RACE_BOUNDS.laps.min}
                    aria-label={t('race.catalog.decreaseLaps')}
                  >
                    −
                  </SuitButton>
                  <span className="suit-cmd-chip suit-num">{draft.laps}</span>
                  <SuitButton
                    onClick={() =>
                      edit({ laps: Math.min(LIVE_RACE_BOUNDS.laps.max, draft.laps + 1) })
                    }
                    disabled={busy !== null || draft.laps >= LIVE_RACE_BOUNDS.laps.max}
                    aria-label={t('race.catalog.increaseLaps')}
                  >
                    +
                  </SuitButton>
                </div>
              </div>
            )}
            <label className="suit-field">
              <span className="suit-field-label">{t('race.fields.musicTrack')}</span>
              <select
                className="suit-input"
                value={draft.musicTrack}
                disabled={busy !== null}
                onChange={(e) => {
                  const m = e.target.value;
                  if (isRaceMusicTrack(m)) edit({ musicTrack: m });
                }}
              >
                <optgroup label={t('race.music.builtinGroup')}>
                  {RACE_MUSIC_TRACKS.map((m) => (
                    <option key={m} value={m}>
                      {musicLabel(m)}
                    </option>
                  ))}
                </optgroup>
                {music && music.songs.length > 0 && (
                  <optgroup label={t('race.music.customGroup')}>
                    {music.songs.map((s) => (
                      <option key={s.id} value={customSongTrack(s.id)}>
                        {s.name}
                      </option>
                    ))}
                  </optgroup>
                )}
              </select>
            </label>
            <div className="suit-field">
              <span className="suit-field-label">{t('race.fields.prizeKind')}</span>
              <SegmentedControl
                value={draft.prizeKind}
                options={prizeKindOptions}
                onChange={(prizeKind) =>
                  edit({
                    prizeKind,
                    prizeAmount:
                      prizeKind === 'tickets'
                        ? '5'
                        : prizeKind === 'qc'
                          ? DEFAULT_LIVE_RACE_DRAFT.prizeAmount
                          : draft.prizeAmount,
                  })
                }
                ariaLabel={t('race.fields.prizeKind')}
              />
            </div>
            {draft.prizeKind === 'caja' ? (
              <label className="suit-field">
                <span className="suit-field-label">
                  {t('race.fields.cajaLabel')} (≤ {LIVE_RACE_BOUNDS.cajaLabelMaxLen})
                </span>
                <input
                  type="text"
                  className="suit-input suit-input-plain"
                  value={draft.cajaLabel}
                  disabled={busy !== null}
                  onChange={(e) => edit({ cajaLabel: e.target.value })}
                  maxLength={LIVE_RACE_BOUNDS.cajaLabelMaxLen + 10}
                />
              </label>
            ) : (
              <label className="suit-field">
                <span className="suit-field-label">
                  {t('race.fields.prizeAmount')} ({prizeBounds.min}–{number.format(prizeBounds.max)}{' '}
                  {t(`arcade.rewardKind.${draft.prizeKind}`)})
                </span>
                <input
                  type="text"
                  inputMode="numeric"
                  className="suit-input suit-num suit-input-plain"
                  value={draft.prizeAmount}
                  disabled={busy !== null}
                  onChange={(e) => edit({ prizeAmount: e.target.value })}
                />
              </label>
            )}
            <label className="suit-field">
              <span className="suit-field-label">
                {t('race.fields.entryFeeQc')} ({LIVE_RACE_BOUNDS.entryFeeQc.min}–
                {number.format(LIVE_RACE_BOUNDS.entryFeeQc.max)})
              </span>
              <input
                type="text"
                inputMode="numeric"
                className="suit-input suit-num suit-input-plain"
                value={draft.entryFeeQc}
                disabled={busy !== null}
                onChange={(e) => edit({ entryFeeQc: e.target.value })}
              />
            </label>
            <label className="suit-field">
              <span className="suit-field-label">
                {t('race.fields.lobbySeconds')} ({LIVE_RACE_BOUNDS.lobbySeconds.min}–
                {LIVE_RACE_BOUNDS.lobbySeconds.max} s)
              </span>
              <input
                type="text"
                inputMode="numeric"
                className="suit-input suit-num suit-input-plain"
                value={draft.lobbySeconds}
                disabled={busy !== null}
                onChange={(e) => edit({ lobbySeconds: e.target.value })}
              />
            </label>
          </div>
          <p className="suit-hint suit-num">
            {draftClosed
              ? t('race.lapsDuration', {
                  laps: draft.laps,
                  seconds: raceTargetSeconds(draft.size, draft.system, draft.laps),
                })
              : t('race.openDuration', { seconds: RACE_SIZE_SECONDS[draft.size] })}
          </p>
          <RaceTrackBlueprintCard
            system={draft.system}
            variant={draft.variant}
            laps={draft.laps}
            locale={locale}
            compact
          />
          {formError && (
            <div className="suit-inline-alert is-error" role="alert">
              <AlertTriangle size={14} aria-hidden />
              <span>{formError}</span>
            </div>
          )}
          <div className="suit-earning-actions">
            <SuitButton type="submit" variant="primary" disabled={!canOpen}>
              <Play size={14} aria-hidden />
              {busy === 'open' ? t('race.openingRace') : t('race.openRace')}
            </SuitButton>
          </div>
        </form>
      </SuitPanel>

      <RaceMusicPanel status={music} loadFailed={musicLoadFailed} onChange={handleMusic} />

      <SuitPanel title={t('race.rulesTitle')} code="RACE-03" tone="amber">
        <div className="suit-arcade-rules">
          <p className="suit-panel-desc">{t('race.liveRulesDesc')}</p>
          <div className="suit-placeholder-cmds">
            <span className="suit-cmd-chip suit-num">!unirse</span>
            <span className="suit-cmd-chip suit-num">!turbo</span>
            <span className="suit-cmd-chip suit-num">/overlay/race</span>
            {onOpenObs && (
              <SuitButton onClick={onOpenObs}>
                <MonitorPlay size={14} aria-hidden />
                {t('home.manageObs')}
              </SuitButton>
            )}
          </div>
        </div>
      </SuitPanel>

      <RaceCatalogExplorerPanel />

      <HangarPreviewPanel />

      <SuitModal
        open={cancelOpen}
        title={t('arcade.cancelModalTitle')}
        code="RACE-ABORT"
        tone="crimson"
        onClose={() => setCancelOpen(false)}
        footer={
          <>
            <SuitButton onClick={() => setCancelOpen(false)}>{t('viewers.cancel')}</SuitButton>
            <SuitButton
              variant="danger"
              disabled={busy !== null}
              onClick={() => void handleConfirmCancel()}
            >
              <Ban size={14} aria-hidden />
              {t('arcade.confirmCancelSession')}
            </SuitButton>
          </>
        }
      >
        <p className="suit-modal-lead">{t('race.liveCancelModalDesc')}</p>
      </SuitModal>
    </div>
  );
}
