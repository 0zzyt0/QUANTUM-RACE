import { useRef, useState, type ChangeEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, Check, FolderOpen, Music, Trash2 } from 'lucide-react';
import { StatusBadge, SuitButton, SuitPanel } from '@quantum-race/suit-ui';
import { raceMusicIpc, type RaceMusicStatus } from '../ipc/race';
import { ALERT_SOUND_ACCEPT, formatSoundSize } from './alertSoundModels';
import { raceSongErrorKey, songNameFromFile, type RaceSongErrorKey } from './raceLiveModels';

type Notice = { ok: true; name: string } | { ok: false; error: RaceSongErrorKey };

export interface RaceMusicPanelProps {
  /** `null` while loading or when the list could not be read. */
  status: RaceMusicStatus | null;
  loadFailed: boolean;
  onChange: (status: RaceMusicStatus) => void;
}

/**
 * The streamer's own Race songs (SQP-045): OGG, MP3 or WAV files picked
 * here. The file's bytes go to Rust, which checks the format and keeps a
 * copy; the race form's music menu then offers them, and the OBS Race page
 * plays the chosen one.
 */
export function RaceMusicPanel({ status, loadFailed, onChange }: RaceMusicPanelProps) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const input = useRef<HTMLInputElement | null>(null);

  const maxMb = status ? Math.round(status.maxBytes / (1024 * 1024)) : 25;
  const maxSongs = status?.maxSongs ?? 10;
  const full = status !== null && status.songs.length >= maxSongs;

  const handleFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !status) return;
    if (file.size > status.maxBytes) {
      setNotice({ ok: false, error: 'tooLarge' });
      return;
    }
    const name = songNameFromFile(file.name, status.maxName);
    setBusy(true);
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      onChange(await raceMusicIpc.add(name, bytes));
      setNotice({ ok: true, name });
    } catch (err) {
      setNotice({ ok: false, error: raceSongErrorKey(err) });
    } finally {
      setBusy(false);
    }
  };

  const handleRemove = async (id: string) => {
    setBusy(true);
    try {
      onChange(await raceMusicIpc.remove(id));
      setNotice(null);
    } catch (err) {
      setNotice({ ok: false, error: raceSongErrorKey(err) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <SuitPanel
      title={t('race.music.title')}
      code="RACE-05"
      tone="cyan"
      actions={
        <StatusBadge status="info">
          {t('race.music.count', { count: status?.songs.length ?? 0, max: maxSongs })}
        </StatusBadge>
      }
    >
      <div className="suit-race-songs">
        <p className="suit-hint">{t('race.music.hint', { max: maxMb, songs: maxSongs })}</p>

        {loadFailed && (
          <div className="suit-inline-alert is-error" role="alert">
            <AlertTriangle size={14} aria-hidden />
            <span>{t('race.music.errors.loadFailed')}</span>
          </div>
        )}
        {notice && (
          <div
            className={`suit-inline-alert ${notice.ok ? 'is-ok' : 'is-error'}`}
            role={notice.ok ? 'status' : 'alert'}
          >
            {notice.ok ? <Check size={14} aria-hidden /> : <AlertTriangle size={14} aria-hidden />}
            <span>
              {notice.ok
                ? t('race.music.saved', { name: notice.name })
                : t(`race.music.errors.${notice.error}`, { max: maxMb, songs: maxSongs })}
            </span>
          </div>
        )}

        {status && status.songs.length === 0 && (
          <p className="suit-hint">{t('race.music.empty')}</p>
        )}
        <div className="suit-alert-sounds">
          {status?.songs.map((song) => (
            <div key={song.id} className="suit-alert-sound-row">
              <div className="suit-alert-pill-copy">
                <span className="suit-alert-sound-name">
                  <Music size={14} aria-hidden />
                  <span className="suit-title">{song.name}</span>
                </span>
                <span className="suit-hint suit-num">
                  {song.format.toUpperCase()} · {formatSoundSize(song.bytes)}
                </span>
              </div>
              <div className="suit-alert-sound-actions">
                <SuitButton
                  variant="danger"
                  disabled={busy}
                  onClick={() => void handleRemove(song.id)}
                  aria-label={t('race.music.remove', { name: song.name })}
                >
                  <Trash2 size={13} aria-hidden />
                </SuitButton>
              </div>
            </div>
          ))}
        </div>

        <div className="suit-earning-actions">
          <input
            ref={input}
            type="file"
            accept={ALERT_SOUND_ACCEPT}
            hidden
            aria-label={t('race.music.add')}
            onChange={(e) => void handleFile(e)}
          />
          <SuitButton
            variant="primary"
            disabled={busy || status === null || full}
            onClick={() => input.current?.click()}
          >
            <FolderOpen size={14} aria-hidden />
            {busy ? t('race.music.adding') : t('race.music.add')}
          </SuitButton>
        </div>
      </div>
    </SuitPanel>
  );
}
