import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Bot, KeyRound, Megaphone, RefreshCw, Save, Trash2, VolumeX } from 'lucide-react';
import { Panel } from '../components/Panel';
import { api, ApiError } from '../lib/api';
import { useUi } from '../lib/store';
import {
  NOVA_EVENT_LIST,
  NOVA_PERSONALITY_LIST,
  type NovaInfoDto,
  type NovaSettingsDto,
  type NovaTestDto,
} from '../../../shared/ipc';

const CONNECTION_STYLE: Record<NovaInfoDto['status']['connection'], string> = {
  online: 'border-ok/50 text-ok',
  offline: 'border-warn/50 text-warn',
  unauthorized: 'border-crit/50 text-crit',
  error: 'border-crit/50 text-crit',
  disabled: 'border-cyan/20 text-ink-faint',
};

/** NOVA AI commentator (QR-018): pairing, voice style and live status. */
export function Nova() {
  const { t } = useTranslation();
  const toast = useUi((s) => s.toast);
  const [info, setInfo] = useState<NovaInfoDto | null>(null);
  const [draft, setDraft] = useState<NovaSettingsDto | null>(null);
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void api<NovaInfoDto>('nova.get', {}).then((i) => {
      setInfo(i);
      setDraft(i.settings);
    });
    // Status only: never overwrite what the owner is editing.
    const id = setInterval(() => void api<NovaInfoDto>('nova.get', {}).then(setInfo), 3000);
    return () => clearInterval(id);
  }, []);

  const run = async <T,>(fn: () => Promise<T>, ok?: (r: T) => string | null) => {
    setBusy(true);
    try {
      const r = await fn();
      const text = ok?.(r);
      if (text) toast('ok', text);
      return r;
    } catch (e) {
      const code = e instanceof ApiError ? e.code : 'INTERNAL';
      toast('error', t(`errors.${code}`, { defaultValue: code }));
      return null;
    } finally {
      setBusy(false);
    }
  };

  if (!info || !draft) return <RefreshCw className="animate-spin text-ink-dim" size={16} />;

  const set = <K extends keyof NovaSettingsDto>(k: K, v: NovaSettingsDto[K]) =>
    setDraft({ ...draft, [k]: v });
  const dirty = JSON.stringify(draft) !== JSON.stringify(info.settings);

  const save = () =>
    run(
      () => api<NovaInfoDto>('nova.save', { settings: draft }),
      () => t('nova.saved'),
    ).then((i) => {
      if (i) {
        setInfo(i);
        setDraft(i.settings);
      }
    });

  const saveKey = () =>
    run(
      () => api<NovaInfoDto>('nova.setKey', { key: key.trim() }),
      () => t('nova.keySaved'),
    ).then((i) => {
      if (i) {
        setInfo(i);
        setKey('');
      }
    });

  const clearKey = () =>
    run(
      () => api<NovaInfoDto>('nova.clearKey', {}),
      () => t('nova.keyCleared'),
    ).then((i) => i && setInfo(i));

  const outcomeText = (r: NovaTestDto) => t(`nova.outcome.${r.outcome}`);
  const test = () =>
    run(
      () => api<NovaTestDto>('nova.test', {}),
      (r) => (r.outcome === 'queued' || r.outcome === 'duplicate' ? outcomeText(r) : null),
    ).then(
      (r) =>
        r && r.outcome !== 'queued' && r.outcome !== 'duplicate' && toast('error', outcomeText(r)),
    );
  const silence = () => run(() => api<NovaTestDto>('nova.silence', {}));

  const s = info.status;
  const keyValid = /^[\x21-\x7E]{16,256}$/.test(key.trim());

  return (
    <div className="flex flex-col gap-5">
      <header>
        <h1 className="qr-title text-[18px] text-cyan">{t('nova.title')}</h1>
        <p className="mt-1 text-[13px] text-ink-dim">{t('nova.subtitle')}</p>
      </header>

      <Panel
        title={t('nova.status')}
        action={
          <div className="flex gap-2">
            <button
              type="button"
              className="qr-btn"
              disabled={busy || !info.keySet}
              onClick={() => void test()}
            >
              <Megaphone size={14} /> {t('nova.test')}
            </button>
            <button
              type="button"
              className="qr-btn"
              disabled={busy || !info.keySet}
              onClick={() => void silence()}
            >
              <VolumeX size={14} /> {t('nova.silence')}
            </button>
          </div>
        }
      >
        <div className="flex flex-wrap items-center gap-3 text-[13px]">
          <span
            className={`flex items-center gap-1.5 rounded border px-2 py-1 ${CONNECTION_STYLE[s.connection]}`}
          >
            <Bot size={14} /> {t(`nova.connection.${s.connection}`)}
          </span>
          {s.novaVersion && (
            <span className="text-ink-faint">{t('nova.version', { v: s.novaVersion })}</span>
          )}
          <span className="qr-num text-ink-dim">
            {t('nova.counts', { sent: s.sent, dropped: s.dropped })}
          </span>
        </div>
        {s.lastLine && (
          <p className="mt-3 text-[12.5px] text-ink-dim">
            {t('nova.lastLine')} <span className="text-ink">«{s.lastLine}»</span>
          </p>
        )}
        <p className="mt-3 text-[11.5px] leading-snug text-ink-faint">{t('nova.privacy')}</p>
      </Panel>

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_340px]">
        <Panel title={t('nova.voice')}>
          <label className="mb-3 flex items-center gap-2 text-[13px] text-ink">
            <input
              type="checkbox"
              checked={draft.enabled}
              onChange={(e) => set('enabled', e.target.checked)}
            />
            {t('nova.enabled')}
          </label>
          <div className="grid grid-cols-2 gap-3 text-[11.5px] text-ink-dim">
            <label>
              {t('nova.lang')}
              <select
                className="qr-input mt-1"
                value={draft.lang}
                onChange={(e) => set('lang', e.target.value as NovaSettingsDto['lang'])}
              >
                <option value="es">Español</option>
                <option value="en">English</option>
              </select>
            </label>
            <label>
              {t('nova.personality')}
              <select
                className="qr-input mt-1"
                value={draft.personality}
                onChange={(e) =>
                  set('personality', e.target.value as NovaSettingsDto['personality'])
                }
              >
                {NOVA_PERSONALITY_LIST.map((p) => (
                  <option key={p} value={p}>
                    {t(`nova.personalities.${p}`)}
                  </option>
                ))}
              </select>
            </label>
            <label>
              {t('nova.frequency')}
              <select
                className="qr-input mt-1"
                value={draft.frequency}
                onChange={(e) => set('frequency', e.target.value as NovaSettingsDto['frequency'])}
              >
                {(['low', 'normal', 'high'] as const).map((f) => (
                  <option key={f} value={f}>
                    {t(`nova.frequencies.${f}`)}
                  </option>
                ))}
              </select>
            </label>
            <label>
              {t('nova.delay', { s: (draft.delayMs / 1000).toFixed(1) })}
              <input
                type="range"
                className="mt-2 w-full"
                min={0}
                max={10_000}
                step={250}
                value={draft.delayMs}
                onChange={(e) => set('delayMs', Number(e.target.value))}
              />
            </label>
          </div>
          <p className="mt-1 text-[11.5px] text-ink-faint">{t('nova.delayHelp')}</p>

          <div className="mt-4 grid gap-1.5 text-[12.5px] text-ink-dim sm:grid-cols-2">
            {(
              [
                ['muted', 'nova.muted'],
                ['interruptForWinner', 'nova.interrupt'],
                ['commentDemo', 'nova.commentDemo'],
                ['commentReplay', 'nova.commentReplay'],
              ] as const
            ).map(([k, label]) => (
              <label key={k} className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={draft[k]}
                  onChange={(e) => set(k, e.target.checked)}
                />
                {t(label)}
              </label>
            ))}
          </div>

          {draft.personality === 'custom' && (
            <div className="mt-5">
              <div className="text-[12px] text-ink">{t('nova.customTitle')}</div>
              <p className="mt-1 text-[11.5px] text-ink-faint">{t('nova.customHelp')}</p>
              <div className="mt-2 grid gap-2">
                {NOVA_EVENT_LIST.map((ev) => (
                  <label key={ev} className="text-[11.5px] text-ink-dim">
                    {t(`nova.events.${ev}`)}
                    <input
                      className="qr-input mt-1"
                      maxLength={200}
                      value={draft.customPhrases[ev] ?? ''}
                      placeholder={t('nova.customPlaceholder')}
                      onChange={(e) =>
                        set('customPhrases', { ...draft.customPhrases, [ev]: e.target.value })
                      }
                    />
                  </label>
                ))}
              </div>
            </div>
          )}

          <div className="mt-5 flex items-center gap-3">
            <button
              type="button"
              className="qr-btn qr-btn-primary"
              disabled={busy || !dirty}
              onClick={() => void save()}
            >
              <Save size={14} /> {t('nova.save')}
            </button>
            {dirty && <span className="text-[12px] text-warn">{t('nova.unsaved')}</span>}
          </div>
          <p className="mt-2 text-[11.5px] text-ink-faint">{t('nova.interruptHelp')}</p>
          <label className="mt-4 block text-[12px] text-ink-dim">
            {t('nova.commentaryVolume', { volume: draft.volume })}
            <input
              type="range"
              className="mt-2 w-full"
              min={0}
              max={100}
              step={1}
              value={draft.volume}
              onChange={(e) => set('volume', Number(e.target.value))}
            />
          </label>
          <p className="mt-2 text-[11.5px] text-ink-faint">{t('nova.commentaryVolumeHelp')}</p>
          {!s.phraseVolume && draft.volume !== 100 && (
            <p role="alert" className="mt-2 text-[12px] text-warn">
              {t('nova.commentaryVolumeUnsupported')}
            </p>
          )}
        </Panel>

        <Panel title={t('nova.pairing')}>
          <ol className="list-decimal space-y-1 pl-5 text-[12px] text-ink-dim">
            <li>{t('nova.howto.1')}</li>
            <li>{t('nova.howto.2')}</li>
            <li>{t('nova.howto.3')}</li>
          </ol>
          <div className="mt-4 text-[12px]">
            {info.keySet ? (
              <span className={info.keyProtected ? 'text-ok' : 'text-warn'}>
                {info.keyProtected ? t('nova.keyProtected') : t('nova.keySession')}
              </span>
            ) : (
              <span className="text-ink-faint">{t('nova.noKey')}</span>
            )}
          </div>
          {info.keyIssue && (
            <p role="alert" className="mt-2 text-[12px] text-warn">
              {t(`nova.keyIssue.${info.keyIssue}`)}
            </p>
          )}
          <label className="mt-3 block text-[11.5px] text-ink-dim">
            {t('nova.key')}
            <input
              type="password"
              autoComplete="off"
              spellCheck={false}
              className="qr-input mt-1"
              value={key}
              onChange={(e) => setKey(e.target.value)}
            />
          </label>
          <div className="mt-2 flex gap-2">
            <button
              type="button"
              className="qr-btn"
              disabled={busy || !keyValid}
              onClick={() => void saveKey()}
            >
              <KeyRound size={14} /> {t('nova.saveKey')}
            </button>
            {info.keySet && (
              <button
                type="button"
                className="qr-btn"
                disabled={busy}
                onClick={() => void clearKey()}
              >
                <Trash2 size={14} /> {t('nova.clearKey')}
              </button>
            )}
          </div>
          <label className="mt-4 block text-[11.5px] text-ink-dim">
            {t('nova.port')}
            <input
              type="number"
              className="qr-input qr-num mt-1"
              min={1024}
              max={65535}
              value={draft.port}
              onChange={(e) => set('port', Number(e.target.value))}
            />
          </label>
          <p className="mt-1 text-[11.5px] text-ink-faint">{t('nova.portHelp')}</p>
        </Panel>
      </div>
    </div>
  );
}
