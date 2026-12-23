import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Music, Play, Repeat, Route, Square, Volume2 } from 'lucide-react';
import {
  RACE_CLOSED_TRACK_IDS,
  RACE_MAX_LAPS,
  RACE_MIN_LAPS,
  RACE_MUSIC_CATALOG,
  RACE_OPEN_TRACK_IDS,
  isClosedRaceTrack,
  resolveRaceTrackTheme,
  type RaceTrackId,
} from '@quantum-race/suit-renderers';
import { QuantumRaceAudioEngine } from '@quantum-race/suit-renderers/race-audio';
import {
  SegmentedControl,
  StatusBadge,
  SuitButton,
  SuitPanel,
  type SegmentedOption,
  type SuitLocale,
} from '@quantum-race/suit-ui';
import { RaceTrackBlueprintCard } from './RaceTrackBlueprintCard';

type CatalogFilter = 'closed' | 'open';

/**
 * Interactive 50-track Quantum Race circuit catalog (25 open + 25 closed) &
 * 10-anthem Hyper-Chiptune audition deck (`SQP-040`).
 *
 * Purely visual/audio preview reusing `@quantum-race/suit-renderers`.
 * Live Rust engine selection of the 5 closed circuits, custom laps, and music track
 * is tracked separately in `SQP-039`.
 */
export function RaceCatalogExplorerPanel() {
  const { t, i18n } = useTranslation();
  const locale: SuitLocale = i18n.language === 'en' ? 'en' : 'es';

  const [group, setGroup] = useState<CatalogFilter>('closed');
  const [selectedSystem, setSelectedSystem] = useState<RaceTrackId>('arccorp');
  const [variant, setVariant] = useState<number>(0);
  const [laps, setLaps] = useState<number>(3);

  const [playingTrack, setPlayingTrack] = useState<RaceTrackId | null>(null);
  const [volumePct, setVolumePct] = useState<number>(55);
  const audioRef = useRef<QuantumRaceAudioEngine | null>(null);

  useEffect(() => {
    return () => {
      audioRef.current?.dispose();
      audioRef.current = null;
    };
  }, []);

  const ensureAudio = (): QuantumRaceAudioEngine => {
    if (!audioRef.current) {
      audioRef.current = new QuantumRaceAudioEngine();
    }
    const engine = audioRef.current;
    engine.unlock();
    engine.setMuted(false);
    engine.setMusicMuted(false);
    engine.setVolume(volumePct / 100);
    return engine;
  };

  const handleToggleMusic = (trackId: RaceTrackId) => {
    if (playingTrack === trackId) {
      audioRef.current?.setMusicState(null, 'off');
      setPlayingTrack(null);
      return;
    }
    const engine = ensureAudio();
    engine.setMusicState(trackId, 'race');
    setPlayingTrack(trackId);
  };

  const handleVolumeChange = (nextPct: number) => {
    const clamped = Math.max(0, Math.min(100, Math.round(nextPct)));
    setVolumePct(clamped);
    audioRef.current?.setVolume(clamped / 100);
  };

  const handleGroupChange = (next: CatalogFilter) => {
    setGroup(next);
    const list = next === 'closed' ? RACE_CLOSED_TRACK_IDS : RACE_OPEN_TRACK_IDS;
    if (!(list as readonly string[]).includes(selectedSystem)) {
      setSelectedSystem(list[0]!);
    }
  };

  const groupOptions: SegmentedOption<CatalogFilter>[] = [
    { value: 'closed', label: t('race.catalog.groupClosed'), icon: Repeat },
    { value: 'open', label: t('race.catalog.groupOpen'), icon: Route },
  ];

  const activeSystems: readonly RaceTrackId[] =
    group === 'closed' ? RACE_CLOSED_TRACK_IDS : RACE_OPEN_TRACK_IDS;

  const systemOptions: SegmentedOption<RaceTrackId>[] = activeSystems.map((id) => ({
    value: id,
    label: resolveRaceTrackTheme(id).name[locale],
  }));

  const variantOptions: SegmentedOption<string>[] = [0, 1, 2, 3, 4].map((v) => ({
    value: String(v),
    label: String(v + 1),
  }));

  const closedSelected = isClosedRaceTrack(selectedSystem);

  return (
    <SuitPanel
      title={t('race.catalog.title')}
      code="RACE-04"
      tone="emerald"
      className="suit-span-2"
      actions={
        <StatusBadge status="info">
          {t('race.catalog.badge', { tracks: 50, anthems: RACE_MUSIC_CATALOG.length })}
        </StatusBadge>
      }
    >
      <div className="suit-race-catalog">
        <p className="suit-hint">{t('race.catalog.desc')}</p>

        <div className="suit-race-catalog-controls">
          <SegmentedControl
            value={group}
            options={groupOptions}
            onChange={handleGroupChange}
            ariaLabel={t('race.catalog.groupLabel')}
          />
          <SegmentedControl
            value={selectedSystem}
            options={systemOptions}
            onChange={setSelectedSystem}
            ariaLabel={t('race.fields.system')}
          />
          <SegmentedControl
            value={String(variant)}
            options={variantOptions}
            onChange={(v) => setVariant(Number(v))}
            ariaLabel={t('race.fields.variant')}
          />
          {closedSelected && (
            <div className="suit-race-lap-stepper" role="group" aria-label={t('race.catalog.laps')}>
              <span className="suit-field-label">{t('race.catalog.laps')}</span>
              <SuitButton
                onClick={() => setLaps((n) => Math.max(RACE_MIN_LAPS, n - 1))}
                disabled={laps <= RACE_MIN_LAPS}
                aria-label={t('race.catalog.decreaseLaps')}
              >
                −
              </SuitButton>
              <span className="suit-cmd-chip suit-num">{laps}</span>
              <SuitButton
                onClick={() => setLaps((n) => Math.min(RACE_MAX_LAPS, n + 1))}
                disabled={laps >= RACE_MAX_LAPS}
                aria-label={t('race.catalog.increaseLaps')}
              >
                +
              </SuitButton>
            </div>
          )}
        </div>

        <RaceTrackBlueprintCard
          system={selectedSystem}
          variant={variant}
          laps={laps}
          locale={locale}
        />

        <div className="suit-race-music-deck">
          <div className="suit-race-music-head">
            <div className="suit-arcade-chips">
              <Music size={15} aria-hidden />
              <span className="suit-title">{t('race.catalog.musicTitle')}</span>
              <StatusBadge
                status={playingTrack ? 'online' : 'standby'}
                showLed
                pulse={Boolean(playingTrack)}
              >
                {playingTrack
                  ? t('race.catalog.nowPlaying', {
                      title:
                        RACE_MUSIC_CATALOG.find((m) => m.id === playingTrack)?.title ??
                        playingTrack,
                    })
                  : t('race.catalog.musicIdle')}
              </StatusBadge>
            </div>
            <label className="suit-race-music-vol">
              <Volume2 size={14} aria-hidden />
              <span className="suit-hint suit-num">{volumePct}%</span>
              <input
                type="range"
                min={0}
                max={100}
                step={5}
                value={volumePct}
                aria-label={t('race.catalog.musicVolume')}
                onChange={(e) => handleVolumeChange(Number(e.target.value))}
              />
            </label>
          </div>

          <div className="suit-race-music-grid">
            {RACE_MUSIC_CATALOG.map((anthem) => {
              const isPlaying = playingTrack === anthem.id;
              const isClosed = isClosedRaceTrack(anthem.id);
              const theme = resolveRaceTrackTheme(anthem.id);
              return (
                <button
                  key={anthem.id}
                  type="button"
                  className={`suit-race-music-tile${isPlaying ? ' is-playing' : ''}`}
                  style={{ ['--track-accent' as string]: theme.accentCss }}
                  onClick={() => handleToggleMusic(anthem.id)}
                  aria-pressed={isPlaying}
                >
                  <span className="suit-race-music-icon" aria-hidden>
                    {isPlaying ? <Square size={12} /> : <Play size={12} />}
                  </span>
                  <span className="suit-race-music-copy">
                    <span className="suit-race-music-name">{anthem.title}</span>
                    <span className="suit-hint suit-num">
                      {anthem.bpm} BPM ·{' '}
                      {isClosed ? t('race.catalog.closedShort') : t('race.catalog.openShort')} ·{' '}
                      {theme.subtitle[locale]}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </SuitPanel>
  );
}
