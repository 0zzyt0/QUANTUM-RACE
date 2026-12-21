import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, Check, FolderOpen, Music, Play, RotateCcw } from 'lucide-react';
import { StatusBadge, SuitButton } from '@quantum-race/suit-ui';
import { ALERT_KINDS, alertsIpc, type AlertKind, type AlertSoundsStatus } from '../ipc';
import {
  ALERT_SOUND_ACCEPT,
  alertSoundErrorKey,
  formatSoundSize,
  soundFor,
  type AlertSoundErrorKey,
} from './alertSoundModels';

type Notice =
  | { kind: AlertKind; ok: true }
  | { kind: AlertKind; ok: false; error: AlertSoundErrorKey | 'loadFailed' };

/**
 * One sound per alert kind (SQP-036): the streamer picks an OGG, MP3 or WAV
 * file, or keeps the built-in sound. The file's bytes go to Rust, which
 * checks the format and keeps a copy; the OBS alerts page plays it.
 */
export function AlertSoundsPanel() {
  const { t } = useTranslation();
  const [status, setStatus] = useState<AlertSoundsStatus | null>(null);
  const [busy, setBusy] = useState<AlertKind | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const inputs = useRef<Partial<Record<AlertKind, HTMLInputElement | null>>>({});

  useEffect(() => {
    let alive = true;
    alertsIpc
      .getSounds()
      .then((s) => alive && setStatus(s))
      .catch(() => alive && setNotice({ kind: 'follow', ok: false, error: 'loadFailed' }));
    return () => {
      alive = false;
    };
  }, []);

  const handleFile = async (kind: AlertKind, e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (status && file.size > status.maxBytes) {
      setNotice({ kind, ok: false, error: 'tooLarge' });
      return;
    }
    setBusy(kind);
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      setStatus(await alertsIpc.setSound(kind, bytes));
      setNotice({ kind, ok: true });
    } catch (err) {
      setNotice({ kind, ok: false, error: alertSoundErrorKey(err) });
    } finally {
      setBusy(null);
    }
  };

  const handleClear = async (kind: AlertKind) => {
    setBusy(kind);
    try {
      setStatus(await alertsIpc.clearSound(kind));
      setNotice(null);
    } catch (err) {
      setNotice({ kind, ok: false, error: alertSoundErrorKey(err) });
    } finally {
      setBusy(null);
    }
  };

  const maxMb = status ? Math.round(status.maxBytes / (1024 * 1024)) : 5;

  return (
    <div className="suit-obs-studio-card">
      <div className="suit-obs-row-head">
        <span className="suit-title suit-earning-audit-note">
          <Music size={15} aria-hidden />
          {t('obsStudio.sounds.heading')}
        </span>
      </div>
      <p className="suit-hint">{t('obsStudio.sounds.hint', { max: maxMb })}</p>

      {notice && (
        <div
          className={`suit-inline-alert ${notice.ok ? 'is-ok' : 'is-error'}`}
          role={notice.ok ? 'status' : 'alert'}
        >
          {notice.ok ? <Check size={14} aria-hidden /> : <AlertTriangle size={14} aria-hidden />}
          <span>
            {notice.ok
              ? t('obsStudio.sounds.saved', { kind: t(`obsStudio.alerts.kinds.${notice.kind}`) })
              : t(`obsStudio.sounds.errors.${notice.error}`, { max: maxMb })}
          </span>
        </div>
      )}

      <div className="suit-alert-sounds">
        {ALERT_KINDS.map((kind) => {
          const sound = soundFor(status, kind);
          const label = t(`obsStudio.alerts.kinds.${kind}`);
          return (
            <div key={kind} className="suit-alert-sound-row">
              <div className="suit-alert-pill-copy">
                <span className="suit-alert-sound-name">
                  <span className="suit-title">{label}</span>
                  <StatusBadge status={sound ? 'online' : 'info'}>
                    {sound ? t('obsStudio.sounds.customBadge') : t('obsStudio.sounds.builtinBadge')}
                  </StatusBadge>
                </span>
                <span className="suit-hint suit-num">
                  {sound
                    ? t('obsStudio.sounds.custom', {
                        format: sound.format.toUpperCase(),
                        size: formatSoundSize(sound.bytes),
                      })
                    : t('obsStudio.sounds.builtin')}
                </span>
              </div>
              <div className="suit-alert-sound-actions">
                <input
                  ref={(el) => {
                    inputs.current[kind] = el;
                  }}
                  type="file"
                  accept={ALERT_SOUND_ACCEPT}
                  hidden
                  aria-label={t('obsStudio.sounds.choose', { kind: label })}
                  onChange={(e) => void handleFile(kind, e)}
                />
                <SuitButton
                  disabled={busy !== null || status === null}
                  onClick={() => inputs.current[kind]?.click()}
                >
                  <FolderOpen size={13} aria-hidden />
                  {t('obsStudio.sounds.chooseShort')}
                </SuitButton>
                {sound && (
                  <SuitButton
                    disabled={busy !== null}
                    onClick={() => void handleClear(kind)}
                    aria-label={t('obsStudio.sounds.reset', { kind: label })}
                  >
                    <RotateCcw size={13} aria-hidden />
                  </SuitButton>
                )}
                <SuitButton
                  disabled={busy !== null}
                  onClick={() => void alertsIpc.rehearse(kind).catch(() => undefined)}
                  aria-label={t('obsStudio.sounds.test', { kind: label })}
                >
                  <Play size={13} aria-hidden />
                </SuitButton>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
