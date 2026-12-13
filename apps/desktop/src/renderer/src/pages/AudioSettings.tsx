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
import {
  audioPreview,
  importSound,
  importSoundPack,
  exportSoundPack,
  exportAudioArchive,
  importAudioArchive,
  liveAudio,
  loadAudioSettings,
  loadMixerProfiles,
  listSoundLibraries,
  saveSoundLibrary,
  loadSoundLibrary,
  deleteSoundLibrary,
  saveMixerProfiles,
  removeSound,
  saveAudioSettings,
  soundName,
} from '../lib/audioPlayer';

export function AudioSettings() {
  const { t, i18n } = useTranslation();
  const es = i18n.language.startsWith('es');
  const [settings, setSettings] = useState(loadAudioSettings);
  const [profiles, setProfiles] = useState(loadMixerProfiles);
  const [profileName, setProfileName] = useState('');
  const [selectedProfile, setSelectedProfile] = useState('');
  const [libraries, setLibraries] = useState<string[]>([]);
  const [libraryName, setLibraryName] = useState('');
  const [selectedLibrary, setSelectedLibrary] = useState('');
  const [error, setError] = useState(false);
  const [detail, setDetail] = useState('');
  const report = (error: unknown) => {
    setError(true);
    setDetail(error instanceof Error ? error.message : String(error));
  };
  const [enabled, setEnabled] = useState(liveAudio.active);
  const [assets, setAssets] = useState<Partial<Record<AudioCue, string | null>>>({});
  const [busy, setBusy] = useState(false);
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [meters, setMeters] = useState(() => ({
    live: liveAudio.diagnostics(),
    preview: audioPreview.diagnostics(),
  }));

  useEffect(() => {
    const timer = setInterval(() => {
      setMeters({ live: liveAudio.diagnostics(), preview: audioPreview.diagnostics() });
    }, 100);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    let current = true;
    void listSoundLibraries()
      .then((names) => {
        if (current) setLibraries(names);
      })
      .catch((error: unknown) => {
        if (current) {
          setError(true);
          setDetail(error instanceof Error ? error.message : String(error));
        }
      });
    return () => {
      current = false;
    };
  }, []);

  const runLibraryAction = (action: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setError(false);
    void action()
      .then(() => listSoundLibraries())
      .then(setLibraries)
      .catch(report)
      .finally(() => setBusy(false));
  };

  const refreshDevices = () => {
    void navigator.mediaDevices
      .enumerateDevices()
      .then((list) => setDevices(list.filter((d) => d.kind === 'audiooutput')))
      .catch(report);
  };

  const assignFile = (cue: AudioCue, file: File) => {
    if (busy) return;
    setBusy(true);
    setError(false);
    audioPreview.stop();
    void importSound(cue, file)
      .then(() => soundName(cue))
      .then((name) => {
        setAssets((old) => ({ ...old, [cue]: name }));
        liveAudio.reset();
      })
      .catch(report)
      .finally(() => setBusy(false));
  };

  useEffect(() => {
    let current = true;
    void Promise.all(AUDIO_CUES.map(async (c) => [c, await soundName(c)] as const))
      .then((entries) => {
        if (current) setAssets(Object.fromEntries(entries));
      })
      .catch((error: unknown) => {
        if (current) {
          setError(true);
          setDetail(error instanceof Error ? error.message : String(error));
        }
      });
    return () => {
      current = false;
    };
  }, []);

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
  useEffect(() => liveAudio.subscribe(() => setEnabled(liveAudio.active)), []);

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
    <fieldset disabled={busy} className="grid min-w-0 gap-5">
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
            slider(
              key === 'subs' ? (es ? 'Suscripciones' : 'Subscriptions') : t(`audio.${key}`),
              settings.modules[key],
              (value) => setSettings((s) => ({ ...s, modules: { ...s.modules, [key]: value } })),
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
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={settings.duckNova}
              onChange={(e) => setSettings((s) => ({ ...s, duckNova: e.target.checked }))}
            />
            {t('audio.duckNova')}
          </label>
          {slider(
            es ? 'Música durante NOVA' : 'Music during NOVA',
            settings.duckNovaLevel ?? 25,
            (value) => setSettings((s) => ({ ...s, duckNovaLevel: value })),
          )}
          {slider(
            es ? 'Fundido (0–1000 ms)' : 'Fade (0–1000 ms)',
            (settings.fadeMs ?? 0) / 10,
            (value) => setSettings((s) => ({ ...s, fadeMs: value * 10 })),
          )}
          <label className="grid gap-1">
            {es ? 'Dispositivo de salida' : 'Output device'}
            <select
              className="qr-input"
              value={settings.outputDevice ?? ''}
              onChange={(e) => setSettings((s) => ({ ...s, outputDevice: e.target.value }))}
            >
              <option value="">{es ? 'Predeterminado del sistema' : 'System default'}</option>
              {devices
                .filter((d) => d.deviceId && d.deviceId !== 'default')
                .map((d, i) => (
                  <option key={d.deviceId} value={d.deviceId}>
                    {d.label || `Audio ${i + 1}`}
                  </option>
                ))}
            </select>
          </label>
          <button type="button" className="qr-btn" onClick={refreshDevices}>
            {es ? 'Buscar dispositivos' : 'Refresh devices'}
          </button>
          <p className="text-[12px] text-ink-dim">{t('audio.captureHelp')}</p>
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
                .catch(report);
            }
          }}
        >
          {t(enabled ? 'audio.disable' : 'audio.enable')}
        </button>
        {enabled && <p>{t('audio.enabled')}</p>}
        {!enabled && liveAudio.preferred && (
          <p>{es ? 'Audio pendiente de activación' : 'Audio awaiting activation'}</p>
        )}
      </Panel>
      <Panel title={es ? 'Perfiles del mezclador' : 'Mixer profiles'}>
        <div className="grid gap-2">
          <input
            className="qr-input"
            maxLength={60}
            value={profileName}
            placeholder={es ? 'Nombre del perfil' : 'Profile name'}
            onChange={(e) => setProfileName(e.target.value)}
          />
          <button
            type="button"
            className="qr-btn"
            disabled={!profileName.trim() || profiles.some((p) => p.name === profileName.trim())}
            onClick={() => {
              try {
                const name = profileName.trim();
                const next = [...profiles, { name, settings: structuredClone(settings) }];
                saveMixerProfiles(next);
                setProfiles(next);
                setSelectedProfile(name);
                setProfileName('');
              } catch (error) {
                report(error);
              }
            }}
          >
            {es ? 'Guardar nuevo perfil' : 'Save new profile'}
          </button>
          <select
            className="qr-input"
            value={selectedProfile}
            onChange={(e) => setSelectedProfile(e.target.value)}
          >
            <option value="">{es ? 'Seleccionar perfil' : 'Select profile'}</option>
            {profiles.map((p) => (
              <option key={p.name} value={p.name}>
                {p.name}
              </option>
            ))}
          </select>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className="qr-btn"
              disabled={!selectedProfile}
              onClick={() => {
                const profile = profiles.find((p) => p.name === selectedProfile);
                if (profile) {
                  setSettings((current) => ({
                    ...structuredClone(profile.settings),
                    muted: current.muted,
                  }));
                }
              }}
            >
              {es ? 'Cargar perfil' : 'Load profile'}
            </button>
            <button
              type="button"
              className="qr-btn"
              disabled={!selectedProfile}
              onClick={() => {
                try {
                  const next = profiles.map((p) =>
                    p.name === selectedProfile ? { ...p, settings: structuredClone(settings) } : p,
                  );
                  saveMixerProfiles(next);
                  setProfiles(next);
                } catch (error) {
                  report(error);
                }
              }}
            >
              {es ? 'Actualizar perfil' : 'Update profile'}
            </button>
            <button
              type="button"
              className="qr-btn"
              disabled={!selectedProfile}
              onClick={() => {
                try {
                  const next = profiles.filter((p) => p.name !== selectedProfile);
                  saveMixerProfiles(next);
                  setProfiles(next);
                  setSelectedProfile('');
                } catch (error) {
                  report(error);
                }
              }}
            >
              {es ? 'Eliminar perfil' : 'Delete profile'}
            </button>
          </div>
          <p className="text-[12px] text-ink-dim">
            {es
              ? 'Los perfiles guardan ajustes, no archivos de audio. El silencio general se conserva.'
              : 'Profiles store settings, not audio files. Master mute is preserved.'}
          </p>
        </div>
      </Panel>
      <Panel title={es ? 'Monitor de audio' : 'Audio monitor'}>
        <div className="grid gap-3">
          {(['live', 'preview'] as const).map((key) => {
            const meter = meters[key];
            const db = (n: number) => (n > 0 ? Math.max(-60, 20 * Math.log10(n)) : -60);
            return (
              <div key={key} className="grid gap-1">
                <div className="flex flex-wrap justify-between gap-2">
                  <span>
                    {key === 'live' ? (es ? 'Juegos' : 'Games') : es ? 'Prueba' : 'Preview'}
                  </span>
                  <span className="qr-num">{db(meter.peak).toFixed(1)} dBFS</span>
                </div>
                <meter
                  className="w-full"
                  aria-label={`${key} RMS dBFS`}
                  min={-60}
                  max={0}
                  low={-36}
                  high={-3}
                  optimum={-12}
                  value={Math.min(0, db(meter.rms))}
                />
                <p className="text-[12px] text-ink-dim">
                  {meter.state} · {meter.sampleRate} Hz · {meter.activeSources}{' '}
                  {es ? 'fuentes activas' : 'active sources'} ·{' '}
                  {(meter.cachedBytes / 1048576).toFixed(1)} MB cache
                </p>
                {meter.peak >= 1 && <p className="text-warn">CLIP</p>}
                {meter.lastError && <p className="text-warn">{meter.lastError}</p>}
              </div>
            );
          })}
          <p className="text-[12px] text-ink-dim">
            NOVA: {Math.round(meters.live.duck * 100)}% {es ? 'ganancia musical' : 'music gain'}
          </p>
          <button
            type="button"
            className="qr-btn"
            onClick={() => {
              void navigator.clipboard
                .writeText(JSON.stringify({ audio: meters, muted: settings.muted }, null, 2))
                .catch(report);
            }}
          >
            {es ? 'Copiar diagnóstico' : 'Copy diagnostics'}
          </button>
        </div>
      </Panel>
      <Panel title={t('audio.preview')}>
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            className="qr-btn"
            disabled={settings.muted}
            onClick={() => {
              setError(false);
              setDetail('');
              void audioPreview.play('race.victory', settings).catch(report);
            }}
          >
            <Play size={16} /> {t('audio.play')}
          </button>
          <button
            type="button"
            className="qr-btn"
            onClick={() => {
              setError(false);
              setDetail('');
              void audioPreview
                .play(
                  'race.victory',
                  { ...structuredClone(DEFAULT_AUDIO_SETTINGS), muted: false, master: 80 },
                  true,
                  true,
                )
                .catch(report);
            }}
            disabled={settings.muted}
          >
            <Play size={16} /> Test 262–523 Hz (Web Audio)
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
            {t('audio.error')} {detail}
          </p>
        )}
      </Panel>
      <Panel title={es ? 'Bibliotecas de sonidos' : 'Sound library manager'}>
        <div className="grid gap-2">
          <p className="text-[12px] text-ink-dim">
            {es
              ? 'Guarda primero tus sonidos activos. Cargar una biblioteca sustituye todas las asignaciones.'
              : 'Save active sounds first. Loading a library replaces every active assignment.'}
          </p>
          <input
            className="qr-input"
            maxLength={60}
            value={libraryName}
            placeholder={es ? 'Nombre de biblioteca' : 'Library name'}
            onChange={(e) => setLibraryName(e.target.value)}
          />
          <button
            type="button"
            className="qr-btn"
            disabled={busy || !libraryName.trim() || libraries.includes(libraryName.trim())}
            onClick={() =>
              runLibraryAction(async () => {
                const name = libraryName.trim();
                await saveSoundLibrary(name);
                setSelectedLibrary(name);
                setLibraryName('');
              })
            }
          >
            {es ? 'Guardar biblioteca nueva' : 'Save new library'}
          </button>
          <select
            className="qr-input"
            value={selectedLibrary}
            disabled={busy}
            onChange={(e) => setSelectedLibrary(e.target.value)}
          >
            <option value="">{es ? 'Seleccionar biblioteca' : 'Select library'}</option>
            {libraries.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className="qr-btn"
              disabled={busy || !selectedLibrary}
              onClick={() => {
                if (
                  !window.confirm(es ? '¿Sustituir sonidos activos?' : 'Replace active sounds?')
                ) {
                  return;
                }
                runLibraryAction(async () => {
                  audioPreview.stop();
                  await loadSoundLibrary(selectedLibrary);
                  liveAudio.reset();
                  const entries = await Promise.all(
                    AUDIO_CUES.map(async (c) => [c, await soundName(c)] as const),
                  );
                  setAssets(Object.fromEntries(entries));
                });
              }}
            >
              {es ? 'Cargar biblioteca' : 'Load library'}
            </button>
            <button
              type="button"
              className="qr-btn"
              disabled={busy || !selectedLibrary}
              onClick={() => {
                if (window.confirm(es ? '¿Sobrescribir biblioteca?' : 'Overwrite library?')) {
                  runLibraryAction(() => saveSoundLibrary(selectedLibrary));
                }
              }}
            >
              {es ? 'Actualizar biblioteca' : 'Update library'}
            </button>
            <button
              type="button"
              className="qr-btn"
              disabled={busy || !selectedLibrary}
              onClick={() => {
                if (window.confirm(es ? '¿Eliminar biblioteca?' : 'Delete library?')) {
                  runLibraryAction(async () => {
                    await deleteSoundLibrary(selectedLibrary);
                    setSelectedLibrary('');
                  });
                }
              }}
            >
              {es ? 'Eliminar biblioteca' : 'Delete library'}
            </button>
          </div>
        </div>
      </Panel>
      <Panel title={t('audio.archiveTitle')}>
        <p className="text-[12px] text-ink-dim">{t('audio.archiveHelp')}</p>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className="qr-btn"
            disabled={busy}
            onClick={() => {
              setBusy(true);
              setError(false);
              void exportAudioArchive()
                .catch(report)
                .finally(() => setBusy(false));
            }}
          >
            {t('audio.archiveExport')}
          </button>
          <label className="qr-btn cursor-pointer">
            {t('audio.archiveImport')}
            <input
              type="file"
              className="sr-only"
              accept=".qraudio"
              disabled={busy}
              aria-label={t('audio.archiveImport')}
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = '';
                if (!file || busy || !window.confirm(t('audio.archiveConfirm'))) return;
                setBusy(true);
                setError(false);
                audioPreview.stop();
                liveAudio.disable();
                void importAudioArchive(file)
                  .then(async () => {
                    setSettings(loadAudioSettings());
                    setProfiles(loadMixerProfiles());
                    setSelectedProfile('');
                    setSelectedLibrary('');
                    setLibraries(await listSoundLibraries());
                    const entries = await Promise.all(
                      AUDIO_CUES.map(async (cue) => [cue, await soundName(cue)] as const),
                    );
                    setAssets(Object.fromEntries(entries));
                  })
                  .catch(report)
                  .finally(() => setBusy(false));
              }}
            />
          </label>
        </div>
      </Panel>
      <Panel title={es ? 'Paquetes de sonidos' : 'Sound packs'}>
        <p className="text-[12px] text-ink-dim">
          {es
            ? 'Importar sustituye solo los sonidos incluidos en el paquete. No cambia el mezclador.'
            : 'Import replaces only included sound assignments. Mixer settings are unchanged.'}
        </p>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className="qr-btn"
            disabled={busy}
            onClick={() => {
              setBusy(true);
              setError(false);
              void exportSoundPack()
                .catch(report)
                .finally(() => setBusy(false));
            }}
          >
            {es ? 'Exportar paquete' : 'Export pack'}
          </button>
          <label className="qr-btn cursor-pointer">
            {es ? 'Importar paquete' : 'Import pack'}
            <input
              type="file"
              className="sr-only"
              accept=".json"
              disabled={busy}
              aria-label={es ? 'Importar paquete' : 'Import pack'}
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (!file) return;
                setBusy(true);
                setError(false);
                audioPreview.stop();
                void importSoundPack(file)
                  .then(() => {
                    liveAudio.reset();
                    return Promise.all(
                      AUDIO_CUES.map(async (c) => [c, await soundName(c)] as const),
                    );
                  })
                  .then((entries) => setAssets(Object.fromEntries(entries)))
                  .catch(report)
                  .finally(() => setBusy(false));
              }}
            />
          </label>
        </div>
      </Panel>
      {(['race', 'quiz', 'coin', 'giveaway', 'subs', 'ui'] as const).map((module) => (
        <Panel
          key={module}
          title={
            module === 'subs' ? (es ? 'Suscripciones' : 'Subscriptions') : t(`audio.${module}`)
          }
        >
          <div className="grid gap-3">
            {AUDIO_CUES.filter((c) => c.startsWith(`${module}.`)).map((c) => (
              <div
                key={c}
                className="grid gap-2 border-b border-ink-dim/20 pb-3"
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  const file = e.dataTransfer.files[0];
                  if (file) assignFile(c, file);
                }}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span>{c}</span>
                  <span className="text-[12px] text-ink-dim">
                    {assets[c] === undefined
                      ? es
                        ? 'Sin comprobar'
                        : 'Not checked'
                      : (assets[c] ?? t('audio.original'))}
                  </span>
                </div>
                {slider(
                  es ? 'Volumen individual' : 'Individual volume',
                  settings.cueLevels?.[c] ?? 100,
                  (value) =>
                    setSettings((s) => ({ ...s, cueLevels: { ...s.cueLevels, [c]: value } })),
                )}
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={!settings.cueMuted?.[c]}
                    onChange={(e) =>
                      setSettings((s) => ({
                        ...s,
                        cueMuted: { ...s.cueMuted, [c]: !e.target.checked },
                      }))
                    }
                  />
                  {es ? 'Sonido activo' : 'Sound enabled'}
                </label>
                <div className="flex flex-wrap items-center gap-2">
                  <label className="qr-btn cursor-pointer">
                    {es ? 'Elegir archivo' : 'Choose file'}
                    <input
                      type="file"
                      className="sr-only"
                      accept=".mp3,.wav,.ogg"
                      aria-label={`${t('audio.import')} ${c}`}
                      disabled={busy}
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        e.target.value = '';
                        if (file) assignFile(c, file);
                      }}
                    />
                  </label>
                  <button
                    type="button"
                    className="qr-btn"
                    disabled={busy || settings.muted}
                    onClick={() => {
                      setError(false);
                      void audioPreview.play(c, settings).catch(report);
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
                    disabled={busy || !assets[c]}
                    onClick={() => {
                      setBusy(true);
                      setError(false);
                      audioPreview.stop();
                      void removeSound(c)
                        .then(() => {
                          setAssets((old) => ({ ...old, [c]: null }));
                          liveAudio.reset();
                        })
                        .catch(report)
                        .finally(() => setBusy(false));
                    }}
                  >
                    {t('audio.restoreSound')}
                  </button>
                </div>
              </div>
            ))}
          </div>
        </Panel>
      ))}
      {error && (
        <p role="alert" className="text-warn">
          {t('audio.error')} {detail}
        </p>
      )}
    </fieldset>
  );
}
