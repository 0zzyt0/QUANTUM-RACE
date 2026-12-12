/**
 * Shown ONLY when something went wrong (owner decision 2026-12-08): the
 * commitment or the list was not published in time, or the beacon never
 * arrived. One button cancels the draw publicly (native confirmation; the
 * seed is revealed and the committed ticket policy applies). After a recent
 * cancellation, the text to post is shown for copying.
 */
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Copy, OctagonX } from 'lucide-react';
import { Panel } from '../../components/Panel';
import { useAction, useApi } from '../../lib/useApi';
import { useUi } from '../../lib/store';
import { dateTime } from '../../lib/format';
import type { GiveawayStatusDto } from '../../../../shared/ipc';

export function FailurePanel({ seasonId }: { seasonId: number }) {
  const { t } = useTranslation();
  const act = useAction();
  const toast = useUi((s) => s.toast);
  const { data: st } = useApi<GiveawayStatusDto>(
    'giveaway.status',
    { seasonId },
    { pollMs: 5_000 },
  );
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  if (!st || !st.season || st.season.id !== seasonId) return null;
  const target = { mode: st.mode, opensAt: st.season.opensAt, seasonId };

  const lc = st.lastCancellation;
  if (st.season.state === 'CANCELLED' && lc && st.now - lc.at < 30 * 86_400_000) {
    const rec = JSON.parse(lc.recordJson) as { drawId: string; commitment: string; seed: string };
    const chat = t('giveaway.cancelledChat', {
      drawId: rec.drawId,
      reason: t(`giveaway.cancelReason.${lc.reason}`),
      seed: rec.seed,
      commitment: rec.commitment,
    });
    return (
      <Panel title={t('giveaway.cancelledTitle', { drawId: rec.drawId })}>
        <p className="text-[12.5px] text-ink-dim">
          {t('giveaway.cancelledHelp', { at: dateTime(lc.at) })}
        </p>
        <div className="mt-3 flex items-start gap-2">
          <textarea
            readOnly
            rows={3}
            value={chat}
            className="qr-input qr-num flex-1 resize-none text-[11.5px] leading-snug"
          />
          <button
            type="button"
            className="qr-btn"
            onClick={() =>
              navigator.clipboard.writeText(chat).then(() => toast('ok', t('giveaway.copied')))
            }
          >
            <Copy size={14} /> {t('giveaway.copy')}
          </button>
        </div>
      </Panel>
    );
  }

  if (!st.failure) return null;
  return (
    <Panel title={t('giveaway.failureTitle')} className="border-crit/50">
      <p className="text-[13px] text-crit">{t(`giveaway.failure.${st.failure}`)}</p>
      <p className="mt-2 text-[12.5px] text-ink-dim">{t('giveaway.failureHelp')}</p>
      <div className="mt-3 flex flex-wrap gap-2">
        <input
          className="qr-input min-w-[260px] flex-1"
          placeholder={t('giveaway.failureNote')}
          value={note}
          maxLength={500}
          onChange={(e) => setNote(e.target.value)}
        />
        <button
          type="button"
          className="qr-btn qr-btn-danger"
          disabled={busy || note.trim().length < 3}
          onClick={async () => {
            setBusy(true);
            try {
              await act('giveaway.cancelForFailure', { ...target, note: note.trim() });
            } finally {
              setBusy(false);
            }
          }}
        >
          <OctagonX size={16} /> {t('giveaway.cancelForFailure')}
        </button>
      </div>
    </Panel>
  );
}
