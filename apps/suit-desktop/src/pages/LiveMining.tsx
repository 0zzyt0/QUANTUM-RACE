import { Fragment, useEffect, useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Ban, Flame, Gem, Lock, MonitorPlay, Play, Sparkles, Timer, Trophy } from 'lucide-react';
import { SuitButton, SuitModal, SuitPanel, StatusBadge } from '@quantum-race/suit-ui';
import {
  formatRewardValue,
  formatTimerSeconds,
  isRevealPhase,
  sanitizeMiningPayload,
  type RewardKind,
  type SanitizedMiningPayload,
} from '@quantum-race/suit-renderers/minigame-models';
import { isIpcError, miningIpc, type MiningOpenConfig, type MiningStatus } from '../ipc';
import { arcadeBadgeKind } from '../components/arcadeGiveawayModels';

/** The form's number fields: name, min, max, default. */
const FIELDS = [
  ['entryFeeQc', 0, 10_000, 100],
  ['penaltyQc', 0, 100_000, 250],
  ['lobbySeconds', 15, 600, 60],
  ['roundSeconds', 15, 180, 45],
] as const;

const REWARD_MAX: Record<RewardKind, number> = { qc: 100_000, tickets: 1_000 };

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

/**
 * Minería Loca with the Rust engine (SQP-047b). The board shows what the
 * OBS page shows: rocks stay hidden until the reveal.
 */
export function LiveMining({ onDemo, onOpenObs }: Props) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language === 'en' ? 'en' : 'es';
  const [status, setStatus] = useState<MiningStatus | null>(null);
  const [lost, setLost] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ErrorKey | null>(null);
  const [cancel, setCancel] = useState<string | null>(null);
  const [prizeKind, setPrizeKind] = useState<RewardKind>('qc');
  const [consolationKind, setConsolationKind] = useState<RewardKind>('qc');
  const request = useRef(0);

  useEffect(() => {
    let stopped = false;
    let timer: number;
    async function poll() {
      const seq = ++request.current;
      try {
        const data = await miningIpc.getState();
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

  const game = status?.mining ?? null;
  const phase = game?.phase ?? 'idle';
  const active = phase !== 'idle' && phase !== 'finished' && phase !== 'cancelled';
  const canOpen = !lost && status?.live === true && !active && !busy;
  const rules = game?.config;

  async function act(action: () => ReturnType<typeof miningIpc.open>) {
    setError(null);
    setBusy(true);
    try {
      const view = await action();
      request.current++;
      setStatus((prev) => ({ live: prev?.live ?? false, mining: view }));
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
    const data = new FormData(e.currentTarget);
    const n = (name: string) => Number(data.get(name));
    const config: MiningOpenConfig = {
      entryFeeQc: n('entryFeeQc'),
      prize: { kind: prizeKind, amount: n('prize') },
      consolation: { kind: consolationKind, amount: n('consolation') },
      penaltyQc: n('penaltyQc'),
      lobbySeconds: n('lobbySeconds'),
      roundSeconds: n('roundSeconds'),
    };
    const ints = [
      config.entryFeeQc,
      config.prize.amount,
      config.consolation.amount,
      config.penaltyQc,
      config.lobbySeconds,
      config.roundSeconds,
    ];
    if (
      !ints.every(Number.isSafeInteger) ||
      (prizeKind === 'qc' && config.entryFeeQc >= config.prize.amount)
    ) {
      setError('invalid');
      return;
    }
    void act(() => miningIpc.open(config));
  }

  const board: SanitizedMiningPayload | null =
    game && phase !== 'cancelled' && phase !== 'lobby'
      ? sanitizeMiningPayload({ ...game, phase: game.phase === 'cancelled' ? 'idle' : game.phase })
      : null;
  const revealed = board ? isRevealPhase(board.phase) : false;

  return (
    <div className="suit-grid">
      <SuitPanel
        title={t('mining.consoleTitle')}
        code="MINE-01"
        className="suit-span-2"
        tone="amber"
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
                  ? 'mining.live.lost'
                  : status?.live
                    ? 'mining.live.online'
                    : 'mining.live.offline',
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
              {t(`mining.live.errors.${error}`)}
            </div>
          )}
          {game && rules && (
            <div className="suit-arcade-chips suit-num">
              <span className="suit-cmd-chip">
                {t('mining.live.players')} · {game.participantCount}
              </span>
              <span className="suit-cmd-chip">
                {t('mining.live.fee')} · {formatRewardValue(rules.entryFeeQc, 'qc', lang)}
              </span>
              <span className="suit-cmd-chip">
                {t('mining.stats.prize')} ·{' '}
                {formatRewardValue(rules.prize.amount, rules.prize.kind, lang)}
              </span>
              <span className="suit-cmd-chip">
                {t('mining.stats.consolation')} ·{' '}
                {formatRewardValue(rules.consolation.amount, rules.consolation.kind, lang)}
              </span>
              <span className="suit-cmd-chip">
                {t('mining.stats.penalty')} · {formatRewardValue(rules.penaltyQc, 'qc', lang)}
              </span>
              {active && (
                <span className="suit-cmd-chip">
                  <Timer size={14} /> {formatTimerSeconds(game.remainingMs ?? 0)}
                </span>
              )}
              {board && (
                <span className="suit-cmd-chip">
                  {t('mining.roundChip', { round: board.round, total: board.totalRounds })}
                </span>
              )}
              {revealed && board?.survivorCount !== undefined && (
                <span className="suit-cmd-chip">
                  {t('mining.stats.survivors')} · {board.survivorCount}
                </span>
              )}
            </div>
          )}
          {game?.end && (
            <div role="status" className="suit-inline-alert is-warn">
              {t(`mining.live.end.${game.end}`)}
            </div>
          )}
          {board && (
            <div className="suit-mining-grid">
              {board.asteroids.map((ast) => {
                const content = revealed ? ast.content : 'hidden';
                const cardClass =
                  content === 'gold'
                    ? 'is-gold'
                    : content === 'quantanium'
                      ? 'is-quantanium'
                      : content === 'empty'
                        ? 'is-empty'
                        : 'is-hidden';
                const Icon =
                  content === 'gold'
                    ? Gem
                    : content === 'quantanium'
                      ? Flame
                      : content === 'empty'
                        ? Sparkles
                        : Lock;
                return (
                  <div key={ast.slot} className={`suit-asteroid-card ${cardClass}`}>
                    <div className="suit-asteroid-head">
                      <span className="suit-title suit-num">{ast.label}</span>
                      <span className="suit-cmd-chip suit-num">!{ast.slot}</span>
                    </div>
                    <div className="suit-asteroid-outcome">
                      <Icon size={16} aria-hidden />
                      <span>{t(`mining.outcome.${content}`)}</span>
                    </div>
                    <div className="suit-asteroid-meta suit-num">
                      <span>{t('mining.minersCount', { count: ast.minersCount })}</span>
                      <span>{ast.instabilityPct}%</span>
                    </div>
                    <div className="suit-instability-track" aria-hidden>
                      <div
                        className="suit-instability-fill"
                        style={{ width: `${ast.instabilityPct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
          {board && phase === 'finished' && board.roundWinners.length > 0 && (
            <div className="suit-winners-box" role="status">
              <div className="suit-winners-head">
                <Trophy size={16} aria-hidden />
                <span className="suit-title">
                  {game?.end === 'consolation'
                    ? t('mining.winnersConsolationTitle')
                    : t('mining.winnersNuggetTitle')}
                </span>
              </div>
              <div className="suit-winners-list">
                {board.roundWinners.map((w) => (
                  <span key={w.displayName} className="suit-cmd-chip suit-num">
                    {w.displayName} · +
                    {formatRewardValue(w.rewardAmount ?? 0, w.rewardKind ?? 'qc', lang)}
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>
      </SuitPanel>

      <SuitPanel title={t('mining.live.setup')} code="MINE-02" tone="cyan">
        <form className="suit-earning-form" onSubmit={submit}>
          <div className="suit-earning-grid">
            {(
              [
                ['prize', prizeKind, setPrizeKind, 1, 1_000],
                ['consolation', consolationKind, setConsolationKind, 0, 100],
              ] as const
            ).map(([field, kind, setKind, min, initial]) => (
              <Fragment key={field}>
                <label className="suit-field">
                  <span className="suit-field-label">{t(`mining.live.${field}Kind`)}</span>
                  <select
                    className="suit-input"
                    disabled={active || busy}
                    value={kind}
                    onChange={(e) => setKind(e.target.value === 'tickets' ? 'tickets' : 'qc')}
                  >
                    <option value="qc">QC</option>
                    <option value="tickets">Tickets</option>
                  </select>
                </label>
                <label className="suit-field">
                  <span className="suit-field-label">
                    {t(`mining.live.${field}`)} ({min}–{REWARD_MAX[kind]})
                  </span>
                  <input
                    name={field}
                    type="number"
                    className="suit-input suit-num suit-input-plain"
                    required
                    disabled={active || busy}
                    min={min}
                    max={REWARD_MAX[kind]}
                    step={1}
                    defaultValue={initial}
                  />
                </label>
              </Fragment>
            ))}
            {FIELDS.map(([field, min, max, initial]) => (
              <label key={field} className="suit-field">
                <span className="suit-field-label">
                  {t(`mining.live.${field}`)} ({min}–{max})
                </span>
                <input
                  name={field}
                  type="number"
                  className="suit-input suit-num suit-input-plain"
                  required
                  disabled={active || busy}
                  min={min}
                  max={max}
                  step={1}
                  defaultValue={initial}
                />
              </label>
            ))}
          </div>
          <div className="suit-earning-actions">
            <SuitButton type="submit" variant="primary" disabled={!canOpen}>
              <Play size={14} />
              {t('mining.live.open')}
            </SuitButton>
          </div>
        </form>
      </SuitPanel>

      <SuitPanel title={t('mining.rulesTitle')} code="MINE-03" tone="violet">
        <div className="suit-arcade-rules">
          <p className="suit-panel-desc">{t('mining.live.rules')}</p>
          <p className="suit-panel-desc">{t('mining.live.money')}</p>
          <div className="suit-placeholder-cmds">
            {['!unirse', '!1 … !6', '/overlay/mining'].map((cmd) => (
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
        code="MINE-ABORT"
        tone="crimson"
        onClose={() => setCancel(null)}
        footer={
          <>
            <SuitButton onClick={() => setCancel(null)}>{t('viewers.cancel')}</SuitButton>
            <SuitButton
              variant="danger"
              disabled={busy || !active || cancel !== game?.id}
              onClick={() => {
                if (cancel) void act(() => miningIpc.cancel(cancel));
              }}
            >
              {t('arcade.confirmCancelSession')}
            </SuitButton>
          </>
        }
      >
        <p className="suit-modal-lead">{t('mining.live.cancel')}</p>
      </SuitModal>
    </div>
  );
}
