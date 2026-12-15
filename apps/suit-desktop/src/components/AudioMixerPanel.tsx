import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, Info, Play, Volume2, VolumeX } from 'lucide-react';
import {
  SegmentedControl,
  StatusBadge,
  SuitButton,
  type SegmentedOption,
} from '@quantum-race/suit-ui';
import {
  AUDIO_BUS_ORDER,
  AUDIO_CUES,
  audioBadgeKind,
  clampAudioLevel,
  clampDuckingDb,
  createAudioPreviewState,
  formatBusDb,
  type AudioBusId,
  type AudioCueId,
  type AudioMixerState,
  type AudioRoutingMode,
  type AudioScenarioId,
} from './settingsModulesModels';

const SCENARIOS: readonly AudioScenarioId[] = ['ready', 'ducking', 'muted', 'error'];

/**
 * Audio Mixer & OBS routing console in Settings (`AUD-03`, SQP-022).
 * Runs in deterministic rehearsal/preview mode until Rust `suit-audio` IPC lands.
 */
export function AudioMixerPanel() {
  const { t } = useTranslation();
  const [state, setState] = useState<AudioMixerState>(() => createAudioPreviewState('ready'));

  const routingOptions: SegmentedOption<AudioRoutingMode>[] = [
    { value: 'desktop', label: t('settingsModules.audio.routing.desktop') },
    { value: 'obs_browser', label: t('settingsModules.audio.routing.obs_browser') },
    { value: 'split', label: t('settingsModules.audio.routing.split') },
  ];

  const handleBusLevel = (bus: AudioBusId, next: number) => {
    setState((prev) => ({
      ...prev,
      buses: {
        ...prev.buses,
        [bus]: { ...prev.buses[bus], levelPct: clampAudioLevel(next) },
      },
    }));
  };

  const handleBusMute = (bus: AudioBusId) => {
    setState((prev) => {
      const nextMuted = !prev.buses[bus].muted;
      return {
        ...prev,
        status: bus === 'master' ? (nextMuted ? 'muted' : 'ready') : prev.status,
        buses: {
          ...prev.buses,
          [bus]: { ...prev.buses[bus], muted: nextMuted },
        },
      };
    });
  };

  const handlePreviewCue = (cue: AudioCueId) => {
    setState((prev) => ({
      ...prev,
      activeCue: prev.activeCue === cue ? null : cue,
    }));
  };

  return (
    <div className="suit-settings-mod">
      <div className="suit-earning-banner">
        <div className="suit-earning-banner-copy">
          <Info size={16} aria-hidden />
          <span>{t('settingsModules.previewNotice')}</span>
        </div>
        <div className="suit-comms-badges">
          <StatusBadge status="info">{t('settingsModules.previewBadge')}</StatusBadge>
          <StatusBadge
            status={audioBadgeKind(state.status)}
            showLed
            pulse={state.status === 'ducking'}
          >
            {t(`settingsModules.audio.scenarios.${state.status}`)}
          </StatusBadge>
        </div>
      </div>

      <div
        className="suit-settings-mod-scenarios"
        role="group"
        aria-label={t('settingsModules.scenarios')}
      >
        {SCENARIOS.map((id) => (
          <SuitButton
            key={id}
            active={state.status === id}
            onClick={() => setState(createAudioPreviewState(id))}
          >
            {t(`settingsModules.audio.scenarios.${id}`)}
          </SuitButton>
        ))}
      </div>

      {state.errorKey && (
        <div className="suit-inline-alert is-error" role="alert">
          <AlertTriangle size={15} aria-hidden />
          <span>{t(state.errorKey)}</span>
        </div>
      )}

      <div className="suit-audio-buses">
        {AUDIO_BUS_ORDER.map((bus) => {
          const item = state.buses[bus];
          const sliderId = `suit-audio-bus-${bus}`;
          return (
            <div key={bus} className={`suit-audio-bus${item.muted ? ' is-muted' : ''}`}>
              <div className="suit-audio-bus-head">
                <label htmlFor={sliderId} className="suit-field-label">
                  {t(`settingsModules.audio.buses.${bus}`)}
                </label>
                <span className="suit-num suit-audio-db">
                  {formatBusDb(item.levelPct, item.muted)}
                </span>
              </div>
              <div className="suit-audio-bus-controls">
                <input
                  id={sliderId}
                  type="range"
                  min={0}
                  max={100}
                  value={item.levelPct}
                  onChange={(e) => handleBusLevel(bus, Number(e.target.value))}
                  className="suit-range"
                />
                <SuitButton
                  onClick={() => handleBusMute(bus)}
                  aria-pressed={item.muted}
                  aria-label={t('settingsModules.audio.muteToggle', {
                    bus: t(`settingsModules.audio.buses.${bus}`),
                  })}
                >
                  {item.muted ? (
                    <VolumeX size={14} aria-hidden />
                  ) : (
                    <Volume2 size={14} aria-hidden />
                  )}
                </SuitButton>
              </div>
            </div>
          );
        })}
      </div>

      <div className="suit-audio-extras">
        <div className="suit-field">
          <span className="suit-field-label">{t('settingsModules.audio.routingLabel')}</span>
          <SegmentedControl
            value={state.routing}
            options={routingOptions}
            onChange={(routing) => setState((prev) => ({ ...prev, routing }))}
            ariaLabel={t('settingsModules.audio.routingLabel')}
          />
        </div>

        <div className="suit-audio-ducking">
          <label className="suit-obs-check">
            <input
              type="checkbox"
              checked={state.novaDuckingEnabled}
              onChange={(e) =>
                setState((prev) => ({ ...prev, novaDuckingEnabled: e.target.checked }))
              }
            />
            <span>{t('settingsModules.audio.novaDucking')}</span>
          </label>
          <div className="suit-audio-bus-controls">
            <input
              type="range"
              min={-24}
              max={0}
              value={state.novaDuckingDb}
              disabled={!state.novaDuckingEnabled}
              onChange={(e) =>
                setState((prev) => ({
                  ...prev,
                  novaDuckingDb: clampDuckingDb(Number(e.target.value)),
                }))
              }
              aria-label={t('settingsModules.audio.novaDucking')}
              className="suit-range"
            />
            <span className="suit-num suit-audio-db">{state.novaDuckingDb} dB</span>
          </div>
        </div>
      </div>

      <div className="suit-audio-cues">
        <span className="suit-field-label">{t('settingsModules.audio.cuePreviewLabel')}</span>
        <div className="suit-settings-mod-scenarios">
          {AUDIO_CUES.map((cue) => (
            <SuitButton
              key={cue}
              active={state.activeCue === cue}
              onClick={() => handlePreviewCue(cue)}
            >
              <Play size={12} aria-hidden />
              {t(`settingsModules.audio.cues.${cue}`)}
            </SuitButton>
          ))}
        </div>
      </div>
    </div>
  );
}
