import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Ban, MonitorPlay, Play } from 'lucide-react';
import { SuitButton, SuitModal, SuitPanel, StatusBadge } from '@quantum-race/suit-ui';
import {
  formatTimerSeconds,
  parseMaskedSlots,
  type RewardKind,
} from '@quantum-race/suit-renderers/minigame-models';
import { datahackIpc, isIpcError, type DataHackStatus, type DataHackSource } from '../ipc';
import { arcadeBadgeKind } from '../components/arcadeGiveawayModels';
import { DATAHACK_CONFIG_BOUNDS as bounds } from '../components/minigameConsoleModels';

const fields = [
  ['entryCostQc', bounds.entryCostQc.min, bounds.entryCostQc.max, 50],
  ['lobbySeconds', 15, 600, 60],
  ['safetySeconds', 0, 15, 3],
] as const;
type ErrorKey = 'invalid' | 'occupied' | 'paused' | 'unavailable' | 'failed';

function errorKey(err: unknown): ErrorKey {
  switch (isIpcError(err) ? err.code : '') {
    case 'INVALID_ARGUMENT':
      return 'invalid';
    case 'GAME_ACTIVE':
      return 'occupied';
    case 'EARNING_PAUSED':
      return 'paused';
    case 'INVALID_STATE_TRANSITION':
      return 'unavailable';
    default:
      return 'failed';
  }
}

interface Props {
  onDemo: () => void;
  onOpenObs?: () => void;
}

export function LiveDataHack({ onDemo, onOpenObs }: Props) {
  const { t } = useTranslation();

  const [status, setStatus] = useState<DataHackStatus | null>(null);
  const [lost, setLost] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ErrorKey | null>(null);
  const [cancel, setCancel] = useState<string | null>(null);
  const [prizeKind, setPrizeKind] = useState<RewardKind>('qc');
  const [source, setSource] = useState<DataHackSource['kind']>('manual');
  const request = useRef(0);

  useEffect(() => {
    let stopped = false;
    let timer: number;
    async function poll() {
      const seq = ++request.current;
      try {
        const data = await datahackIpc.getState();
        if (!stopped && seq === request.current) {
          setStatus(data);
          setLost(false);
        }
      } catch {
        if (!stopped && seq === request.current) setLost(true);
      }
      if (!stopped) timer = window.setTimeout(() => void poll(), 750);
    }
    void poll();
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, []);

  const game = status?.datahack ?? null;
  const phase = game?.phase ?? 'idle';
  const active = phase !== 'idle' && phase !== 'finished' && phase !== 'cancelled';
  const canOpen = !lost && status?.live === true && !active && !busy;

  async function act(action: () => ReturnType<typeof datahackIpc.open>) {
    setError(null);
    setBusy(true);
    try {
      const view = await action();
      request.current++;
      setStatus((prev) => ({ live: prev?.live ?? false, datahack: view }));
    } catch (err) {
      setError(errorKey(err));
    } finally {
      setBusy(false);
      setCancel(null);
    }
  }

  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!canOpen) return;
    const form = e.currentTarget;
    const data = new FormData(form);
    const number = (field: string) => Number(data.get(field));
    const rules = {
      entryCostQc: number('entryCostQc'),
      prizeKind,
      prizeAmount: number('prizeAmount'),
    };
    const config = {
      rules,
      lobbySeconds: number('lobbySeconds'),
      safetySeconds: number('safetySeconds'),
      category: String(data.get('category')).trim(),
    };
    const secret = data.get('secret');
    if (
      !secret ||
      (secret instanceof File && (!secret.size || secret.size > 1048576)) ||
      (prizeKind === 'qc' && rules.entryCostQc >= rules.prizeAmount)
    ) {
      setError('invalid');
      return;
    }
    void act(async () => {
      const text = typeof secret === 'string' ? secret : await secret.text();
      const view = await datahackIpc.open(config, { kind: source, text });
      const input = form.elements.namedItem('secret');
      if (input instanceof HTMLInputElement) input.value = '';
      return view;
    });
  }
  const finished = phase === 'finished';
  const pattern = finished ? game?.revealedWord : game?.maskedPattern;
  const delay = (game?.wildcardLockRemainingMs ?? 0) + (game?.wildcardCooldownRemainingMs ?? 0);
  return (
    <div className="suit-grid">
      <SuitPanel
        title={t('datahack.consoleTitle')}
        code="HACK-01"
        className="suit-span-2"
        tone="crimson"
        actions={
          <div className="suit-comms-badges">
            <StatusBadge status={arcadeBadgeKind(phase)} showLed>
              {t(`arcade.phase.${phase}`)}
            </StatusBadge>
            <SuitButton disabled={busy || active} onClick={onDemo}>
              {t('arcade.previewBadge')}
            </SuitButton>
            {onOpenObs && (
              <SuitButton onClick={onOpenObs}>
                <MonitorPlay size={14} />
                {t('home.manageObs')}
              </SuitButton>
            )}
          </div>
        }
      >
        <div className="suit-arcade-console">
          <div className="suit-earning-banner">
            <div className="suit-earning-banner-copy">
              {t(
                lost
                  ? 'datahack.live.lost'
                  : status?.live
                    ? 'datahack.live.online'
                    : 'datahack.live.offline',
              )}
            </div>
            {active && game && (
              <SuitButton variant="danger" disabled={busy} onClick={() => setCancel(game.id)}>
                <Ban size={14} />
                {t('arcade.cancelSession')}
              </SuitButton>
            )}
          </div>
          {error && (
            <div role="alert" className="suit-inline-alert is-error">
              {t(`datahack.live.errors.${error}`)}
            </div>
          )}
          {game && (
            <>
              {game.end && (
                <div role="status" className="suit-inline-alert">
                  {t(`datahack.live.end.${game.end}`)}{' '}
                  {finished && game.winnerDisplayName && (
                    <strong>
                      @{game.winnerDisplayName} · +{game.prizeLabel}
                    </strong>
                  )}
                </div>
              )}
              {active && (
                <div className="suit-arcade-chips suit-num">
                  <span className="suit-cmd-chip">{formatTimerSeconds(game.remainingMs ?? 0)}</span>
                  <span className="suit-cmd-chip">
                    {t('datahack.live.players')} · {game.activeCount}/{game.participantCount}
                  </span>
                  <span className="suit-cmd-chip">!unirse · {game.entryCostQc} QC</span>
                  <span className="suit-cmd-chip">
                    {t('datahack.live.prize')} · {game.prizeLabel}
                  </span>
                </div>
              )}
              {pattern && (
                <div className="suit-hack-terminal">
                  <div className="suit-hack-terminal-head">{game.category}</div>
                  <div className={`suit-hack-slots${finished ? ' is-revealed' : ''}`}>
                    {parseMaskedSlots(pattern).map((cell, i) => (
                      <span key={i} className={`suit-hack-slot suit-num is-${cell.kind}`}>
                        {cell.kind === 'blank' ? '·' : cell.char}
                      </span>
                    ))}
                  </div>
                  {phase === 'running' && (
                    <div className="suit-hack-wildcard-bar">
                      <span>
                        !letra · {game.wildcardsUsed}/{game.wildcardsTotal} ·{' '}
                        {game.revealedLetters?.join(' ')}
                      </span>
                      {delay > 0 && <span>{formatTimerSeconds(delay)}</span>}
                    </div>
                  )}
                  <div className="suit-hack-attempts-list">
                    {game.recentAttempts?.map((row, i) => (
                      <div key={i} className="suit-hack-attempt-row">
                        <span>{row.displayName}</span>
                        <span>{row.guess}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </SuitPanel>
      <SuitPanel title={t('datahack.live.setup')} code="HACK-02" tone="cyan">
        <form className="suit-earning-form" onSubmit={submit} autoComplete="off">
          <div className="suit-earning-grid">
            <label className="suit-field">
              <span className="suit-field-label">{t('datahack.live.source')}</span>
              <select
                className="suit-input"
                disabled={active || busy}
                value={source}
                onChange={(e) => setSource(e.target.value === 'bank' ? 'bank' : 'manual')}
              >
                <option value="manual">{t('datahack.live.manual')}</option>
                <option value="bank">{t('datahack.live.bank')}</option>
              </select>
            </label>
            <label className="suit-field">
              <span className="suit-field-label">{t(`datahack.live.${source}`)}</span>
              <input
                key={source}
                name="secret"
                className="suit-input"
                required
                disabled={active || busy}
                {...(source === 'manual'
                  ? { type: 'password', autoComplete: 'new-password', minLength: 4, maxLength: 32 }
                  : { type: 'file', accept: '.txt,text/plain' })}
              />
            </label>
            <label className="suit-field">
              <span className="suit-field-label">{t('datahack.live.prizeKind')}</span>
              <select
                className="suit-input"
                disabled={active || busy}
                value={prizeKind}
                onChange={(e) => setPrizeKind(e.target.value === 'tickets' ? 'tickets' : 'qc')}
              >
                <option value="qc">{t('minigames.rewardKind.qc')}</option>
                <option value="tickets">{t('minigames.rewardKind.tickets')}</option>
              </select>
            </label>
            <label className="suit-field">
              <span className="suit-field-label">{t('datahack.live.prize')}</span>
              <input
                key={prizeKind}
                type="number"
                name="prizeAmount"
                className="suit-input"
                min={1}
                max={prizeKind === 'qc' ? bounds.prizeQc.max : bounds.prizeTickets.max}
                required
                disabled={active || busy}
                defaultValue={prizeKind === 'qc' ? 1500 : ''}
              />
            </label>
            {fields.map(([name, min, max, initial]) => (
              <label key={name} className="suit-field">
                <span className="suit-field-label">{t(`datahack.live.${name}`)}</span>
                <input
                  type="number"
                  className="suit-input"
                  name={name}
                  min={min}
                  max={max}
                  defaultValue={initial}
                  required
                  disabled={active || busy}
                />
              </label>
            ))}
            <label className="suit-field">
              <span className="suit-field-label">{t('datahack.live.category')}</span>
              <input
                className="suit-input"
                name="category"
                maxLength={40}
                disabled={active || busy}
              />
            </label>
          </div>
          <p className="suit-panel-desc">{t('datahack.live.wordRules')}</p>
          <div className="suit-earning-actions">
            <SuitButton type="submit" variant="primary" disabled={!canOpen}>
              <Play size={14} />
              {t('datahack.live.open')}
            </SuitButton>
          </div>
        </form>
      </SuitPanel>
      <SuitPanel title={t('datahack.rulesTitle')} code="HACK-03" tone="violet">
        <div className="suit-arcade-rules">
          {(['rules', 'hints', 'money'] as const).map((key) => (
            <p key={key} className="suit-panel-desc">
              {t(`datahack.live.${key}`)}
            </p>
          ))}
          <div className="suit-placeholder-cmds">
            {['!unirse', t('datahack.live.guess'), '!letra X', '/overlay/datahack'].map((cmd) => (
              <span key={cmd} className="suit-cmd-chip suit-num">
                {cmd}
              </span>
            ))}
          </div>
        </div>
      </SuitPanel>
      <SuitModal
        open={cancel !== null}
        title={t('arcade.cancelModalTitle')}
        code="HACK-ABORT"
        tone="crimson"
        onClose={() => setCancel(null)}
        footer={
          <>
            <SuitButton onClick={() => setCancel(null)}>{t('viewers.cancel')}</SuitButton>
            <SuitButton
              variant="danger"
              disabled={busy || !active || cancel !== game?.id}
              onClick={() => {
                if (cancel) void act(() => datahackIpc.cancel(cancel));
              }}
            >
              {t('arcade.confirmCancelSession')}
            </SuitButton>
          </>
        }
      >
        <p className="suit-modal-lead">{t('datahack.live.cancel')}</p>
      </SuitModal>
    </div>
  );
}
