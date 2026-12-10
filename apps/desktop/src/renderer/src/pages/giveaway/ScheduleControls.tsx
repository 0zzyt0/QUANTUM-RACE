import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Panel } from '../../components/Panel';
import { useAction } from '../../lib/useApi';
import type { SimpleGiveawayDto } from '../../../../shared/ipc';

function local(at: number | null, timezone: string): string {
  if (at === null) return '';
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(at));
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return (
    get('year') + '-' + get('month') + '-' + get('day') + 'T' + get('hour') + ':' + get('minute')
  );
}

export function ScheduleControls({ dto }: { dto: SimpleGiveawayDto }) {
  const { t } = useTranslation();
  const act = useAction();
  const [openingLocal, setOpening] = useState(local(dto.opensAt, dto.timezone));
  const [cutoffLocal, setCutoff] = useState(local(dto.cutoffAt, dto.timezone));
  const [drawLocal, setDraw] = useState(local(dto.drawAt, dto.timezone));
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const run = async (cancel: boolean) => {
    setBusy(true);
    try {
      const base = { seasonId: dto.seasonId!, mode: dto.mode, reason: reason.trim() };
      const r = cancel
        ? await act('giveaway.cancelScheduled', base, () => t('gw.schedule.cancelled'))
        : await act('giveaway.reschedule', { ...base, openingLocal, cutoffLocal, drawLocal }, () =>
            t('gw.schedule.saved'),
          );
      if (r) setReason('');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Panel title={t('gw.schedule.title')}>
      <p className="text-ink-dim">{t('gw.schedule.help', { tz: dto.timezone })}</p>
      <fieldset disabled={busy} className="mt-3 grid gap-3">
        <div className="grid gap-3 md:grid-cols-3">
          {(
            [
              ['opening', openingLocal, setOpening],
              ['cutoff', cutoffLocal, setCutoff],
              ['draw', drawLocal, setDraw],
            ] as const
          ).map(([field, value, set]) => (
            <label key={field}>
              {t('gw.wizard.' + field)}
              <input
                type="datetime-local"
                className="qr-input"
                value={value}
                onChange={(e) => set(e.target.value)}
              />
            </label>
          ))}
        </div>
        <input
          className="qr-input"
          value={reason}
          maxLength={500}
          placeholder={t('gw.schedule.reason')}
          onChange={(e) => setReason(e.target.value)}
        />
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className="qr-btn qr-btn-violet"
            disabled={reason.trim().length < 3 || !openingLocal || !cutoffLocal || !drawLocal}
            onClick={() => void run(false)}
          >
            {t('gw.schedule.reschedule')}
          </button>
          <button
            type="button"
            className="qr-btn qr-btn-danger"
            disabled={reason.trim().length < 3}
            onClick={() => void run(true)}
          >
            {t('gw.schedule.cancel')}
          </button>
        </div>
      </fieldset>
    </Panel>
  );
}
