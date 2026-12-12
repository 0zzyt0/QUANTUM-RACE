import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { WalletTransitionPreview } from '../../../../shared/ipc';
import { Panel } from '../../components/Panel';
import { useAction } from '../../lib/useApi';

export function WalletTransition({ active, dirty }: { active: boolean; dirty: boolean }) {
  const { t } = useTranslation();
  const act = useAction();
  const [preview, setPreview] = useState<WalletTransitionPreview | null>(null);
  const [busy, setBusy] = useState(false);
  const [backup, setBackup] = useState('');
  const inspect = async () => {
    setBusy(true);
    setPreview(null);
    try {
      setPreview(await act<WalletTransitionPreview>('wallet.previewTransition', {}));
    } finally {
      setBusy(false);
    }
  };
  const activate = async () => {
    if (preview?.state !== 'ready' || busy) return;
    setBusy(true);
    try {
      const result = await act<{ backup: string }>('wallet.activateProduction', {
        digest: preview.digest,
      });
      if (result) setBackup(result.backup);
    } finally {
      setPreview(null);
      setBusy(false);
    }
  };
  return (
    <Panel className="col-span-12" title={t('walletTransition.title')}>
      {active || backup || preview?.state === 'active' ? (
        <div role="status" className="text-ok">
          {t('walletTransition.active')}
          {backup && (
            <p className="mt-2 break-all text-ink-dim">
              {t('walletTransition.backup', { backup })}
            </p>
          )}
        </div>
      ) : (
        <div className="grid gap-3 text-[13px]">
          <p>{t('walletTransition.help')}</p>
          {dirty && (
            <p role="status" className="text-warn">
              {t('walletTransition.dirty')}
            </p>
          )}
          <p className="text-warn">{t('walletTransition.warning')}</p>
          {preview?.state === 'ready' ? (
            <dl className="grid grid-cols-2 gap-3 md:grid-cols-4">
              {(['seasons', 'viewers', 'tickets', 'rate'] as const).map((key) => (
                <div key={key} className="rounded-lg border border-cyan/20 p-3">
                  <dt className="text-ink-dim">{t('walletTransition.' + key)}</dt>
                  <dd className="qr-num text-xl text-cyan">{preview[key]}</dd>
                </div>
              ))}
            </dl>
          ) : (
            preview && (
              <p role="status" className="text-warn">
                {t('walletTransition.' + preview.state)}
              </p>
            )
          )}
          <div className="flex flex-wrap gap-3">
            <button
              type="button"
              className="qr-btn"
              disabled={busy || dirty}
              onClick={() => void inspect()}
            >
              {t('walletTransition.inspect')}
            </button>
            {preview?.state === 'ready' && (
              <button
                type="button"
                className="qr-btn qr-btn-primary"
                disabled={busy || dirty}
                onClick={() => void activate()}
              >
                {t('walletTransition.activate')}
              </button>
            )}
            {busy && <span role="status">{t('app.loading')}</span>}
          </div>
        </div>
      )}
    </Panel>
  );
}
