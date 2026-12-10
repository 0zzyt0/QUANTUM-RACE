import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  COMMANDS,
  DEFAULT_ALIASES,
  validateCommandAliases,
  type CommandAliases,
} from '@quantum-race/chat-commands';
import { Panel } from '../components/Panel';
import { useAction, useApi } from '../lib/useApi';
import { useUi } from '../lib/store';

export function Commands() {
  const mode = useUi((s) => s.mode);
  return <CommandEditor key={mode} />;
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
