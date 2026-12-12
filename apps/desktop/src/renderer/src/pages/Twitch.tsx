import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Panel } from '../components/Panel';
import { useUi } from '../lib/store';
import { useAction, useApi } from '../lib/useApi';
import type { TwitchInfoDto, TwitchRoleDto } from '../../../shared/ipc';

type Role = 'broadcaster' | 'bot';

export function Twitch() {
  const { t } = useTranslation();
  const act = useAction();
  const demo = useUi((state) => state.mode === 'demo');
  const { data: info, error, reload } = useApi<TwitchInfoDto>('twitch.info', {}, { pollMs: 2000 });
  const [clientId, setClientId] = useState('');
  const [botLogin, setBotLogin] = useState('');
  const [busy, setBusy] = useState(false);

  const run = async (
    method: 'twitch.start' | 'twitch.activate' | 'twitch.cancel' | 'twitch.disconnect',
    role: Role,
  ) => {
    setBusy(true);
    try {
      await act<TwitchInfoDto>(method, { role });
      reload();
    } finally {
      setBusy(false);
    }
  };

  const configure = async () => {
    setBusy(true);
    try {
      await act<TwitchInfoDto>('twitch.configure', {
        clientId: clientId.trim(),
        botLogin: botLogin.trim().toLowerCase(),
      });
      reload();
    } finally {
      setBusy(false);
    }
  };

  const reset = async () => {
    setBusy(true);
    try {
      await act<TwitchInfoDto>('twitch.reset', {});
      reload();
    } finally {
      setBusy(false);
    }
  };

  const rolePanel = (role: Role, state: TwitchRoleDto, login: string) => (
    <Panel title={t(`twitch.role.${role}`)} subtitle={login}>
      <p className={state.state === 'connected' ? 'text-ok' : 'text-ink-dim'}>
        {t(`twitch.state.${state.state}`)}
      </p>
      {state.error && (
        <p role="alert" className="mt-2 text-warn">
          {t(`twitch.failure.${state.error}`, { defaultValue: t('twitch.failure.storage') })}
        </p>
      )}
      {state.state === 'pending' && (
        <div className="mt-4 rounded-lg border border-cyan/30 p-4">
          <p className="text-[13px] text-ink-dim">{t('twitch.enterCode')}</p>
          <p className="qr-num my-3 select-all text-2xl tracking-widest text-cyan">{state.code}</p>
          <p className="text-[12px] text-ink-faint">
            {t('twitch.expires', { seconds: Math.ceil((state.expiresInMs ?? 0) / 1000) })}
          </p>
          <button
            type="button"
            className="qr-btn mt-3"
            disabled={busy}
            onClick={() => void run('twitch.activate', role)}
          >
            {t('twitch.open')}
          </button>
          <button
            type="button"
            className="qr-btn ml-2"
            disabled={busy}
            onClick={() => void run('twitch.cancel', role)}
          >
            {t('twitch.cancel')}
          </button>
        </div>
      )}
      {state.state === 'connected' && (
        <p className="mt-3 break-words text-[12px] text-ink-dim">{state.scopes?.join(' · ')}</p>
      )}
      {state.state !== 'pending' && (
        <div className="mt-4 flex flex-wrap gap-2">
          {state.state !== 'connected' && (
            <button
              type="button"
              className="qr-btn"
              disabled={busy || !info?.config}
              onClick={() => void run('twitch.start', role)}
            >
              {t('twitch.connect')}
            </button>
          )}
          <button
            type="button"
            className="qr-btn"
            disabled={busy || !info?.config}
            onClick={() => void run('twitch.disconnect', role)}
          >
            {t('twitch.disconnect')}
          </button>
        </div>
      )}
    </Panel>
  );

  if (error) return <p role="alert">{t('twitch.failure.storage')}</p>;
  if (!info) return <p>{t('app.loading')}</p>;

  const { events } = info;
  const counters = events.eventDiagnostics;
  return (
    <div className="flex flex-col gap-5">
      <header>
        <h1 className="qr-title text-[18px] text-cyan">{t('twitch.title')}</h1>
        <p className="mt-1 text-[13px] text-ink-dim">{t('twitch.subtitle')}</p>
      </header>
      <Panel title={t('twitch.config')}>
        <p className="mb-3 text-[13px] text-ink-dim">{t('twitch.help')}</p>
        {info.configError && <p className="text-warn">{t('twitch.failure.storage')}</p>}
        {info.config ? (
          <p className="break-all text-[13px]">{info.config.clientId}</p>
        ) : (
          <div className="grid gap-3 md:grid-cols-2">
            <label>
              {t('twitch.clientId')}
              <input
                className="qr-input mt-1"
                value={clientId}
                maxLength={100}
                onChange={(e) => setClientId(e.target.value)}
              />
            </label>
            <label>
              {t('twitch.botLogin')}
              <input
                className="qr-input mt-1"
                value={botLogin}
                maxLength={25}
                onChange={(e) => setBotLogin(e.target.value)}
              />
            </label>
            <button
              type="button"
              className="qr-btn"
              disabled={busy || info.configError || !clientId.trim() || !botLogin.trim()}
              onClick={() => void configure()}
            >
              {t('twitch.save')}
            </button>
          </div>
        )}
        {(info.config || info.configError) && (
          <button
            type="button"
            className="qr-btn mt-3"
            disabled={busy}
            onClick={() => void reset()}
          >
            {t('twitch.reset')}
          </button>
        )}
      </Panel>
      <div className="grid gap-5 md:grid-cols-2">
        {rolePanel('broadcaster', info.broadcaster, info.channel)}
        {rolePanel('bot', info.bot, info.config?.botLogin ?? '—')}
      </div>
      <Panel title={t('twitch.eventDiagnostics.title')}>
        {demo ? (
          <p className="text-[13px] text-ink-dim">{t('twitch.eventDiagnostics.demo')}</p>
        ) : (
          <>
            <div className="flex flex-wrap gap-x-6 gap-y-2 text-[13px]">
              <span className={events.state === 'connected' ? 'text-ok' : 'text-warn'}>
                {t(`status.twitch.events.${events.state}`)}
              </span>
              <span className={events.chat === 'connected' ? 'text-ok' : 'text-warn'}>
                {t(`status.twitch.chat.${events.chat}`)}
              </span>
              <span>{t(`status.twitch.stream.${events.stream}`)}</span>
            </div>
            {counters && (
              <>
                <dl className="mt-4 grid grid-cols-2 gap-3 md:grid-cols-3">
                  {(
                    [
                      'subscriptions',
                      'giftBundles',
                      'paused',
                      'gaps',
                      'protocolErrors',
                      'processingErrors',
                    ] as const
                  ).map((key) => (
                    <div className="rounded-lg border border-cyan/20 p-3" key={key}>
                      <dt className="text-[12px] text-ink-dim">
                        {t(`twitch.eventDiagnostics.${key}`)}
                      </dt>
                      <dd
                        className={`qr-num text-lg ${counters[key] && key !== 'subscriptions' && key !== 'giftBundles' ? 'text-warn' : 'text-cyan'}`}
                      >
                        {counters[key]}
                      </dd>
                    </div>
                  ))}
                </dl>
                <p className="mt-3 text-[12px] text-ink-dim">{t('twitch.eventDiagnostics.help')}</p>
                {counters.gaps > 0 && (
                  <p className="mt-2 text-[12px] text-warn">
                    {t('twitch.eventDiagnostics.gapWarning')}
                  </p>
                )}
              </>
            )}
          </>
        )}
      </Panel>
      {!demo && info.events.chatDiagnostics && (
        <Panel title={t('twitch.chatDiagnostics.title')}>
          <div className="grid gap-2 text-[13px]">
            {(
              [
                'frames',
                'notifications',
                'ignored',
                'protocolErrors',
                'gaps',
                'received',
                'ownMessages',
                'noContext',
                'unknownCommands',
                'ordinaryMessages',
                'cooldowns',
                'quizAnswers',
                'commands',
                'replies',
                'dropped',
                'processingErrors',
              ] as const
            ).map((key) => (
              <p key={key}>
                {t(`twitch.chatDiagnostics.${key}`)}: {info.events.chatDiagnostics?.[key]}
              </p>
            ))}
            <p>
              {t('twitch.chatDiagnostics.lastSend')}: {info.events.chatDiagnostics.lastSend ?? '—'}
            </p>
            <p>
              {t('twitch.chatDiagnostics.feedError')}:{' '}
              {info.events.chatDiagnostics.feedError ?? '—'}
            </p>
          </div>
          <p className="mt-3 text-[12px] text-ink-dim">{t('twitch.chatDiagnostics.help')}</p>
        </Panel>
      )}
      <p className="rounded-lg border border-warn/30 p-4 text-[13px] text-warn">
        {t('twitch.previewWarning')}
      </p>
    </div>
  );
}
