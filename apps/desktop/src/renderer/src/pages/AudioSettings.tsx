import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Play, Square, RotateCcw } from 'lucide-react';
import {
  AUDIO_CUES,
  DEFAULT_AUDIO_SETTINGS,
  type AudioCue,
  type AudioSettings as MixerSettings,
} from '@quantum-race/shared';
import { Panel } from '../components/Panel';
import { audioPreview, liveAudio, loadAudioSettings, saveAudioSettings } from '../lib/audioPlayer';

export function AudioSettings() {
  const { t } = useTranslation();
  const [settings, setSettings] = useState(loadAudioSettings);
  const [cue, setCue] = useState<AudioCue>('race.victory');
  const [error, setError] = useState(false);
  const [enabled, setEnabled] = useState(liveAudio.active);

  useEffect(() => {
    audioPreview.stop();
    try {
      saveAudioSettings(settings);
      setError(false);
    } catch {
      setError(true);
    }
  }, [settings]);

  useEffect(() => () => audioPreview.stop(), []);

  const slider = (name: string, value: number, change: (n: number) => void) => (
    <label key={name} className="grid gap-1">
      <span className="flex justify-between">
        {name} <span className="qr-num text-cyan">{value}%</span>
      </span>
      <input
        type="range"
        className="w-full accent-cyan"
        min={0}
        max={100}
        value={value}
        onChange={(e) => change(Number(e.target.value))}
      />
    </label>
  );

  return (
    <div className="grid gap-5">
      <Panel title={t('audio.title')} subtitle={t('audio.previewOnly')}>
        <div className="grid gap-4">
          {slider(t('audio.master'), settings.master, (master) =>
            setSettings((s) => ({ ...s, master })),
          )}
          {(Object.keys(settings.buses) as Array<keyof MixerSettings['buses']>).map((key) =>
            slider(t(`audio.${key}`), settings.buses[key], (value) =>
              setSettings((s) => ({ ...s, buses: { ...s.buses, [key]: value } })),
            ),
          )}
          {(Object.keys(settings.modules) as Array<keyof MixerSettings['modules']>).map((key) =>
            slider(t(`audio.${key}`), settings.modules[key], (value) =>
              setSettings((s) => ({ ...s, modules: { ...s.modules, [key]: value } })),
            ),
          )}
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={settings.muted}
              onChange={(e) => setSettings((s) => ({ ...s, muted: e.target.checked }))}
            />
            {t('audio.mute')}
          </label>
        </div>
      </Panel>
      <Panel title={t('audio.title')}>
        <button
          type="button"
          className="qr-btn"
          onClick={() => {
            if (liveAudio.active) {
              liveAudio.disable();
              setEnabled(false);
            } else {
              audioPreview.stop();
              void liveAudio
                .enable()
                .then(() => setEnabled(liveAudio.active))
                .catch(() => setError(true));
            }
          }}
        >
          {t(enabled ? 'audio.disable' : 'audio.enable')}
        </button>
        {enabled && <p>{t('audio.enabled')}</p>}
      </Panel>
      <Panel title={t('audio.preview')}>
        <div className="flex flex-wrap items-center gap-3">
          <select
            className="qr-input w-auto"
            aria-label={t('audio.cue')}
            value={cue}
            onChange={(e) => setCue(e.target.value as AudioCue)}
          >
            {AUDIO_CUES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="qr-btn"
            disabled={settings.muted}
            onClick={() => {
              liveAudio.disable();
              setEnabled(false);
              setError(false);
              void audioPreview.play(cue, settings).catch(() => setError(true));
            }}
          >
            <Play size={16} /> {t('audio.play')}
          </button>
          <button type="button" className="qr-btn" onClick={() => audioPreview.stop()}>
            <Square size={16} /> {t('audio.stop')}
          </button>
          <button
            type="button"
            className="qr-btn"
            onClick={() => setSettings(structuredClone(DEFAULT_AUDIO_SETTINGS))}
          >
            <RotateCcw size={16} /> {t('audio.reset')}
          </button>
        </div>
        {error && (
          <p role="alert" className="mt-3 text-warn">
            {t('audio.error')}
          </p>
        )}
      </Panel>
    </div>
  );
}
