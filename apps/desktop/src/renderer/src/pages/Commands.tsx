import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  COMMANDS,
  DEMO_CHAT_COMMANDS,
  DEFAULT_ALIASES,
  validateCommandAliases,
  type CommandAliases,
} from '@quantum-race/chat-commands';
import { Panel } from '../components/Panel';
import { useAction, useApi } from '../lib/useApi';
import { useUi } from '../lib/store';

export function Commands() {
  const mode = useUi((s) => s.mode);
  return (
    <div className="grid gap-5">
      <CommandEditor key={mode} />
      {mode === 'demo' && <DemoChat />}
    </div>
  );
}

function CommandEditor() {
  const { t } = useTranslation();
  const mode = useUi((s) => s.mode);
  const act = useAction();
  const { data } = useApi<CommandAliases>('commands.get');
  const [draft, setDraft] = useState<Record<string, string> | null>(null);
  const [busy, setBusy] = useState(false);
  if (!data) return <p>{t('app.loading')}</p>;
  const fields = draft ?? Object.fromEntries(COMMANDS.map((c) => [c, data[c].join(', ')]));
  let aliases: CommandAliases | null = null;
  try {
    aliases = validateCommandAliases(
      Object.fromEntries(
        COMMANDS.map((c) => [c, (fields[c] ?? '').split(',').map((v) => v.trim())]),
      ),
    );
  } catch {
    // Invalid aliases remain in the editor until the owner corrects them.
  }
  return (
    <Panel title={t('commands.title')}>
      <p className="mb-4 text-ink-dim">{t('commands.description')}</p>
      <fieldset disabled={busy} className="grid gap-3">
        {COMMANDS.map((c) => (
          <label key={c} className="grid grid-cols-2 items-center gap-3">
            <span>{t('commands.names.' + c)}</span>
            <input
              className="qr-input"
              maxLength={220}
              value={fields[c] ?? ''}
              onChange={(e) => setDraft({ ...fields, [c]: e.target.value })}
            />
          </label>
        ))}
        <p className="text-ink-dim">{t('commands.quiz')}</p>
        {!aliases && <p className="text-crit">{t('commands.invalid')}</p>}
        <div className="flex gap-2">
          <button
            type="button"
            className="qr-btn"
            onClick={() =>
              setDraft(Object.fromEntries(COMMANDS.map((c) => [c, DEFAULT_ALIASES[c].join(', ')])))
            }
          >
            {t('commands.reset')}
          </button>
          <button
            type="button"
            className="qr-btn qr-btn-violet"
            disabled={!aliases || !draft}
            onClick={async () => {
              setBusy(true);
              try {
                const r = await act<CommandAliases>('commands.save', { aliases, mode }, () =>
                  t('commands.saved'),
                );
                if (r) setDraft(Object.fromEntries(COMMANDS.map((c) => [c, r[c].join(', ')])));
              } finally {
                setBusy(false);
              }
            }}
          >
            {t('settings.save')}
          </button>
        </div>
      </fieldset>
    </Panel>
  );
}

function DemoChat() {
  const { t } = useTranslation();
  const act = useAction();
  const { data } = useApi<Array<{ userId: number; twitchUserId: string; login: string }>>(
    'commands.demoViewers',
    {},
    { pollMs: 3000 },
  );
  const { data: aliases } = useApi<CommandAliases>('commands.get');
  const [selected, setSelected] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [lines, setLines] = useState<Array<{ message: string; reply: string }>>([]);
  const viewer = data?.find((u) => u.twitchUserId === selected);
  const send = async () => {
    if (!viewer || !message.trim() || busy) return;
    setBusy(true);
    try {
      const result = await act<{ reply: string | null }>('commands.demoSend', {
        userId: viewer.userId,
        twitchUserId: viewer.twitchUserId,
        message,
      });
      if (result)
        setLines((old) =>
          [
            ...old,
            {
              message: viewer.login + ': ' + message,
              reply: result.reply ?? t('walletChat.silent'),
            },
          ].slice(-30),
        );
    } finally {
      setBusy(false);
    }
  };
  return (
    <Panel title={t('walletChat.simulator')}>
      <p className="mb-3 text-ink-dim">{t('walletChat.simulatorHelp')}</p>
      <fieldset disabled={busy} className="grid gap-3">
        <select className="qr-input" value={selected} onChange={(e) => setSelected(e.target.value)}>
          <option value="">{t('walletChat.selectViewer')}</option>
          {data?.map((u) => (
            <option key={u.userId} value={u.twitchUserId}>
              {u.login}
            </option>
          ))}
        </select>
        <div className="flex flex-wrap gap-2">
          {aliases &&
            DEMO_CHAT_COMMANDS.map((key) => {
              const alias = '!' + aliases[key][0];
              return (
                <button
                  type="button"
                  className="qr-btn"
                  key={key}
                  title={t('commands.names.' + key)}
                  onClick={() =>
                    setMessage(alias + (['redeem', 'reserve', 'release'].includes(key) ? ' 1' : ''))
                  }
                >
                  {alias}
                </button>
              );
            })}
        </div>
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void send();
          }}
        >
          <input
            aria-label={t('walletChat.message')}
            placeholder={t('walletChat.message')}
            className="qr-input flex-1"
            value={message}
            maxLength={500}
            onChange={(e) => setMessage(e.target.value)}
          />
          <button type="submit" className="qr-btn" disabled={!viewer || !message.trim()}>
            {t('walletChat.send')}
          </button>
        </form>
      </fieldset>
      <div role="log" className="mt-4 max-h-80 overflow-auto">
        {lines.map((line, i) => (
          <div key={i} className="border-b border-ink/10 py-2">
            <p>{line.message}</p>
            <p className="text-cyan">{line.reply}</p>
          </div>
        ))}
      </div>
      <button type="button" className="qr-btn mt-2" onClick={() => setLines([])}>
        {t('walletChat.clear')}
      </button>
    </Panel>
  );
}
