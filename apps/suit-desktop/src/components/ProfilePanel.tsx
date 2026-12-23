import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { SuitButton } from '@quantum-race/suit-ui';
import { appIpc, type AppStatus, type ProfileStatus, type ProfileTask } from '../ipc';

export function ProfilePanel({ current }: { current: AppStatus['environment'] }) {
  const { t, i18n } = useTranslation();
  const [status, setStatus] = useState<ProfileStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const other = current === 'demo' ? 'production' : 'demo';

  useEffect(() => {
    let active = true;
    void appIpc.profile('status', false).then(
      (s) => {
        if (active) setStatus(s);
      },
      () => {
        if (active) setFailed(true);
      },
    );
    return () => {
      active = false;
    };
  }, []);

  async function request(task: ProfileTask | 'cancel' | 'status') {
    setBusy(true);
    try {
      setStatus(await appIpc.profile(task, i18n.language === 'en'));
      setFailed(false);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  if (failed)
    return (
      <div role="alert">
        {t('profile.error')}{' '}
        <SuitButton disabled={busy} onClick={() => void request('status')}>
          {t('profile.retry')}
        </SuitButton>
      </div>
    );
  if (!status) return null;
  if (!status.available) return <p className="suit-panel-desc">{t('profile.unsupported')}</p>;
  const actions: ProfileTask[] = ['importDemo', 'importProduction'];
  if (!status.production) actions.push('startEmpty');
  if (status[other]) actions.push('switch');
  return (
    <section aria-label={t('profile.title')}>
      <dl className="suit-dl">
        {(['demo', 'production'] as const).map((env) => (
          <div key={env}>
            <dt>{t(`profile.${env}`)}</dt>
            <dd>{t(status[env] ? 'profile.available' : 'profile.absent')}</dd>
          </div>
        ))}
      </dl>
      <p className="suit-panel-desc">{t('profile.hint')}</p>
      <div className="suit-earning-actions" aria-live="polite">
        {status.pending ? (
          <>
            <strong>
              {t('profile.scheduled')} · {t(`profile.${status.pending}`)}
            </strong>
            <SuitButton disabled={busy} onClick={() => void request('cancel')}>
              {t('profile.cancel')}
            </SuitButton>
          </>
        ) : (
          actions.map((task) => (
            <SuitButton key={task} disabled={busy} onClick={() => void request(task)}>
              {t(`profile.${task}`)}
              {task === 'switch' && ` · ${t(`profile.${other}`)}`}
            </SuitButton>
          ))
        )}
      </div>
    </section>
  );
}
