import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  Dices,
  Gift,
  Lock,
  Play,
  RotateCw,
  Sparkles,
  Terminal,
  Ticket,
  Timer,
  Trophy,
  Users,
} from 'lucide-react';
import {
  EmptyState,
  StatusBadge,
  SuitButton,
  SuitModal,
  TelemetryStat,
  type SuitLocale,
} from '@quantum-race/suit-ui';
import { giveawayIpc, isIpcError, type GiveawayStatus, type GiveawayView } from '../ipc';
import {
  classifyGiveawayUrgency,
  computeGiveawaySharePct,
  computeGiveawayWindowProgressPct,
  deriveGiveawayStepStates,
  formatGiveawayCountdown,
} from './giveawayPresentationModels';

const DAY = 86_400_000;

type ErrorKey = 'invalid' | 'occupied' | 'unavailable' | 'failed';

function errorKey(err: unknown): ErrorKey {
  switch (isIpcError(err) ? err.code : '') {
    case 'INVALID_ARGUMENT':
      return 'invalid';
    case 'GAME_ACTIVE':
      return 'occupied';
    case 'INVALID_STATE_TRANSITION':
      return 'unavailable';
    default:
      return 'failed';
  }
}

/** `datetime-local` value for a Unix ms time, in the local zone. */
function localInput(ms: number): string {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

function badge(state: GiveawayView['state']) {
  switch (state) {
    case 'open':
    case 'drawn':
      return 'online' as const;
    case 'closed':
      return 'standby' as const;
    default:
      return 'offline' as const;
  }
}

/**
 * The real giveaway console (`SQP-049` / cleaned in `SQP-067`): Rust takes
 * `!registrar` entries, refunds on cancel and draws with the OS CSPRNG.
 */
export function GiveawayConsole() {
  return <LiveGiveaway />;
}

export function LiveGiveaway() {
  const { t, i18n } = useTranslation();
  const suitLocale: SuitLocale = i18n.language === 'en' ? 'en' : 'es';
  const locale = suitLocale === 'en' ? 'en-US' : 'es-ES';
  const [status, setStatus] = useState<GiveawayStatus | null>(null);
  const [lost, setLost] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ErrorKey | null>(null);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [drawOpen, setDrawOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [now, setNow] = useState(() => Date.now());
  const request = useRef(0);

  useEffect(() => {
    let stopped = false;
    let timer: number;
    async function poll() {
      const seq = ++request.current;
      try {
        const data = await giveawayIpc.getState();
        if (!stopped && seq === request.current) {
          setStatus(data);
          setLost(false);
        }
      } catch {
        if (!stopped && seq === request.current) setLost(true);
      }
      if (!stopped) {
        setNow(Date.now());
        timer = window.setTimeout(() => void poll(), 1_000);
      }
    }
    void poll();
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, []);

  const g = status?.giveaway ?? null;
  const obsConnected = Boolean(status?.obsConnected);
  const obsVisible = Boolean(status?.obsVisible);
  const rouletteLaunchSeq = status?.rouletteLaunchSeq ?? 0;
  const active = g?.state === 'open' || g?.state === 'closed';
  const num = (n: number) => new Intl.NumberFormat(locale).format(n);
  const date = (ms: number) =>
    new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(ms);

  async function act(action: () => Promise<GiveawayView>) {
    setError(null);
    setBusy(true);
    try {
      const view = await action();
      request.current++;
      setStatus((prev) => ({
        giveaway: view,
        obsConnected: prev?.obsConnected ?? false,
        obsVisible: prev?.obsVisible ?? false,
        rouletteLaunchSeq:
          prev?.giveaway?.id === view.id && view.state === 'drawn'
            ? (prev.rouletteLaunchSeq ?? 0)
            : 0,
      }));
    } catch (err) {
      setError(errorKey(err));
    } finally {
      setBusy(false);
      setCancelOpen(false);
      setDrawOpen(false);
    }
  }

  async function launchRoulette() {
    if (!g || !obsVisible || busy) return;
    setError(null);
    setBusy(true);
    try {
      const next = await giveawayIpc.launchRoulette(g.id);
      request.current++;
      setStatus(next);
    } catch (err) {
      setError(errorKey(err));
    } finally {
      setBusy(false);
    }
  }

  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const closesAt = new Date(String(data.get('closesAt'))).getTime();
    const name = String(data.get('name') ?? '').trim();
    const prizeLabel = String(data.get('prizeLabel') ?? '').trim();
    if (!name || !prizeLabel || !Number.isSafeInteger(closesAt) || closesAt <= Date.now()) {
      setError('invalid');
      return;
    }
    const isPublic = data.get('kind') === 'public';
    void act(() => giveawayIpc.open({ name, isPublic, prizeLabel, closesAt }));
  }

  const left = g && g.state === 'open' ? Math.max(0, g.closesAtMs - now) : 0;
  const countdown = formatGiveawayCountdown(left);
  const urgency = g?.state === 'open' ? classifyGiveawayUrgency(left) : 'normal';
  const windowPct =
    g && g.state === 'open'
      ? computeGiveawayWindowProgressPct(g.opensAtMs, g.closesAtMs, now)
      : null;
  const steps = deriveGiveawayStepStates(g?.state ?? null);
  const winnerShare =
    g?.state === 'drawn' && !g.isPublic
      ? computeGiveawaySharePct(g.winnerWeight ?? 0, g.totalWeight)
      : null;
  const commandDisplay = g ? (g.isPublic ? g.entryCommand : `${g.entryCommand} N`) : '!registrar';

  return (
    <div className="suit-arcade-console suit-gway-console">
      <div className="suit-giveaway-head">
        <div className="suit-comms-badges">
          {lost ? (
            <StatusBadge status="error" showLed>
              {t('giveaway.live.lost')}
            </StatusBadge>
          ) : g ? (
            <>
              <StatusBadge status={badge(g.state)} showLed pulse={g.state === 'open'}>
                {t(`giveaway.live.state.${g.state}`)}
              </StatusBadge>
              <StatusBadge status={g.isPublic ? 'online' : 'info'}>
                {t(`giveaway.kind.${g.isPublic ? 'public' : 'monthly'}`)}
              </StatusBadge>
            </>
          ) : (
            <StatusBadge status="offline">{t('giveaway.live.none')}</StatusBadge>
          )}
        </div>
        <div className="suit-comms-badges">
          {g?.state === 'open' && (
            <SuitButton disabled={busy} onClick={() => void act(() => giveawayIpc.close(g.id))}>
              <Lock size={13} aria-hidden />
              {t('giveaway.live.closeNow')}
            </SuitButton>
          )}
          {g?.state === 'closed' && (
            <SuitButton variant="primary" disabled={busy} onClick={() => setDrawOpen(true)}>
              <Dices size={13} aria-hidden />
              {t('giveaway.live.draw')}
            </SuitButton>
          )}
          {active && (
            <SuitButton variant="danger" disabled={busy} onClick={() => setCancelOpen(true)}>
              <Ban size={13} aria-hidden />
              {t('giveaway.live.cancel')}
            </SuitButton>
          )}
        </div>
      </div>

      {g && (
        <ol className="suit-gway-stepper suit-num" aria-label={t('giveaway.live.lifecycleLabel')}>
          {steps.map((step, idx) => (
            <li key={step.key} className={`suit-gway-step is-${step.status}`}>
              <span className="suit-gway-step-num" aria-hidden>
                {step.status === 'done' ? <CheckCircle2 size={12} /> : idx + 1}
              </span>
              <span>{t(`giveaway.live.steps.${step.key}`)}</span>
            </li>
          ))}
        </ol>
      )}

      {error && (
        <div className="suit-inline-alert is-error" role="alert">
          <span>{t(`giveaway.live.error.${error}`)}</span>
        </div>
      )}

      {g && (
        <div className={`suit-gway-hero is-state-${g.state}${g.isPublic ? ' is-public' : ''}`}>
          <div className="suit-gway-hero-top">
            <div className="suit-gway-hero-titles">
              <span className="suit-gway-eyebrow suit-num">
                <Sparkles size={12} aria-hidden />
                {t(`giveaway.kind.${g.isPublic ? 'public' : 'monthly'}`)}
              </span>
              <h3 className="suit-title suit-gway-name">{g.name}</h3>
              <p className="suit-gway-prize-label">
                <Gift size={14} aria-hidden />
                <span>{g.prizeLabel}</span>
              </p>
            </div>
            <div className={`suit-gway-timer-pill suit-num is-${urgency}`}>
              <Timer size={13} aria-hidden />
              <span>
                {g.state === 'open'
                  ? `${t('giveaway.live.closesIn')} ${countdown}`
                  : `${t('giveaway.live.closedAt')} ${date(g.closesAtMs)}`}
              </span>
            </div>
          </div>

          <div className="suit-gway-cmd-banner">
            <div className="suit-gway-cmd-keycap suit-num">
              <Terminal size={13} aria-hidden />
              <strong>{commandDisplay}</strong>
            </div>
            <div className="suit-gway-cmd-copy">
              <span className="suit-gway-cmd-tag">
                {t(g.isPublic ? 'giveaway.live.commandPublic' : 'giveaway.live.commandException')}
              </span>
              <span className="suit-hint">
                {g.state === 'open'
                  ? t(g.isPublic ? 'giveaway.live.hintPublic' : 'giveaway.live.hintMonthly')
                  : g.state === 'closed'
                    ? t('giveaway.live.hintClosed')
                    : t(g.isPublic ? 'giveaway.policyPublic' : 'giveaway.policyMonthly')}
              </span>
            </div>
          </div>

          {windowPct !== null && (
            <div
              className="suit-gway-progress-wrap"
              aria-label={t('giveaway.live.windowProgress', { pct: windowPct })}
            >
              <div className="suit-gway-progress-track">
                <span className="suit-gway-progress-fill" style={{ width: `${windowPct}%` }} />
              </div>
              <span className="suit-hint suit-num">{windowPct}%</span>
            </div>
          )}

          <div className="suit-stats">
            <TelemetryStat
              label={t('giveaway.stats.participants')}
              value={g.participantCount}
              locale={suitLocale}
              icon={Users}
              tone="cyan"
            />
            {!g.isPublic && (
              <TelemetryStat
                label={t('giveaway.stats.totalWeight')}
                value={g.totalWeight}
                locale={suitLocale}
                icon={Ticket}
                tone="amber"
              />
            )}
          </div>
        </div>
      )}

      {g?.state === 'drawn' && g.winnerDisplayName && (
        <div
          className={`suit-gway-launch-card${obsVisible ? ' is-obs-ready' : ' is-obs-offline'}`}
          data-obs-ready={obsVisible ? 'true' : 'false'}
        >
          <div className="suit-gway-launch-copy">
            <div className="suit-gway-launch-head">
              <span
                className={`suit-gway-launch-led${obsVisible ? ' is-on' : ' is-off'}`}
                aria-hidden
              />
              <span className="suit-title">{t('giveaway.live.rouletteLaunch.title')}</span>
              {rouletteLaunchSeq > 0 && (
                <span className="suit-cmd-chip suit-num">
                  {t('giveaway.live.rouletteLaunch.launchedBadge', { count: rouletteLaunchSeq })}
                </span>
              )}
            </div>
            <p className="suit-hint">
              {obsVisible
                ? t('giveaway.live.rouletteLaunch.obsVisible')
                : obsConnected
                  ? t('giveaway.live.rouletteLaunch.obsHidden')
                  : t('giveaway.live.rouletteLaunch.obsDisconnected')}
            </p>
          </div>
          <button
            type="button"
            className={`suit-roulette-launch-btn${obsVisible ? ' is-ready' : ' is-offline'}`}
            disabled={!obsVisible || busy}
            onClick={() => void launchRoulette()}
          >
            {rouletteLaunchSeq > 0 ? (
              <RotateCw size={16} aria-hidden />
            ) : (
              <Play size={16} aria-hidden />
            )}
            <span>
              {rouletteLaunchSeq > 0
                ? t('giveaway.live.rouletteLaunch.relaunchBtn')
                : t('giveaway.live.rouletteLaunch.launchBtn')}
            </span>
          </button>
        </div>
      )}

      {g?.state === 'drawn' && g.winnerDisplayName && (
        <div className="suit-arcade-winners suit-gway-winner-card" role="status">
          <div className="suit-arcade-winners-head">
            <Trophy size={18} aria-hidden />
            <span className="suit-title">
              {t('giveaway.live.winner', {
                name: g.winnerDisplayName,
                weight: num(g.winnerWeight ?? 0),
                total: num(g.totalWeight),
              })}
            </span>
            {winnerShare && <span className="suit-cmd-chip suit-num">{winnerShare}</span>}
          </div>
        </div>
      )}
      {g?.state === 'no_winner' && (
        <div className="suit-inline-alert is-warn" role="status">
          <span>{t('giveaway.live.noWinner')}</span>
        </div>
      )}
      {g?.state === 'cancelled' && (
        <div className="suit-inline-alert is-warn" role="status">
          <span>{t('giveaway.live.cancelled', { reason: g.cancelReason ?? '' })}</span>
        </div>
      )}
      {g && (g.excludedCount ?? 0) > 0 && (
        <div className="suit-gway-excluded-pill" role="status">
          <AlertTriangle size={14} aria-hidden />
          <span>{t('giveaway.live.excluded', { count: g.excludedCount ?? 0 })}</span>
        </div>
      )}

      {g && g.entrants.length > 0 && (
        <div className="suit-gway-entrants">
          <span className="suit-field-label">
            {t('giveaway.live.topEntrants', { count: g.entrants.length })}
          </span>
          <div className="suit-arcade-chips" aria-label={t('giveaway.live.entrants')}>
            {g.entrants.map((e, i) => {
              const share = !g.isPublic ? computeGiveawaySharePct(e.weight, g.totalWeight) : null;
              return (
                <span key={`${e.displayName}-${i}`} className="suit-cmd-chip suit-num">
                  {e.displayName}
                  {!g.isPublic && ` · ×${num(e.weight)}`}
                  {share ? ` (${share})` : ''}
                </span>
              );
            })}
          </div>
        </div>
      )}

      {!g && !lost && status && (
        <EmptyState
          icon={Gift}
          title={t('home.noGiveaway')}
          description={t('home.giveawayStandby')}
        />
      )}
      {!active && !lost && status && (
        <form className="suit-modal-form suit-gway-form" onSubmit={submit}>
          <div className="suit-gway-form-head">
            <span className="suit-title">{t('giveaway.live.formTitle')}</span>
            <span className="suit-cmd-chip suit-num">!registrar</span>
          </div>
          <p className="suit-hint suit-giveaway-policy">{t('giveaway.live.formHint')}</p>
          <div className="suit-gway-form-grid">
            <label className="suit-field">
              <span className="suit-field-label">{t('giveaway.live.form.name')}</span>
              <input className="suit-input" name="name" maxLength={80} required />
            </label>
            <label className="suit-field">
              <span className="suit-field-label">{t('giveaway.live.form.kind')}</span>
              <select className="suit-input" name="kind" defaultValue="monthly">
                <option value="monthly">{t('giveaway.kind.monthly')}</option>
                <option value="public">{t('giveaway.kind.public')}</option>
              </select>
            </label>
            <label className="suit-field">
              <span className="suit-field-label">{t('giveaway.live.form.prize')}</span>
              <input className="suit-input" name="prizeLabel" maxLength={120} required />
            </label>
            <label className="suit-field">
              <span className="suit-field-label">{t('giveaway.live.form.closesAt')}</span>
              <input
                className="suit-input"
                name="closesAt"
                type="datetime-local"
                required
                defaultValue={localInput(Date.now() + 7 * DAY)}
              />
            </label>
          </div>
          <SuitButton type="submit" variant="primary" disabled={busy}>
            <Gift size={13} aria-hidden />
            {t('giveaway.live.form.open')}
          </SuitButton>
        </form>
      )}

      <SuitModal
        open={drawOpen}
        title={t('giveaway.live.drawTitle')}
        onClose={() => setDrawOpen(false)}
        footer={
          <>
            <SuitButton onClick={() => setDrawOpen(false)}>{t('giveaway.live.back')}</SuitButton>
            <SuitButton
              variant="primary"
              disabled={busy || !g}
              onClick={() => g && void act(() => giveawayIpc.draw(g.id))}
            >
              {t('giveaway.live.draw')}
            </SuitButton>
          </>
        }
      >
        <p>{t('giveaway.live.drawDesc')}</p>
      </SuitModal>

      <SuitModal
        open={cancelOpen}
        title={t('giveaway.cancelModalTitle')}
        onClose={() => setCancelOpen(false)}
        footer={
          <>
            <SuitButton onClick={() => setCancelOpen(false)}>{t('giveaway.live.back')}</SuitButton>
            <SuitButton
              variant="danger"
              disabled={busy || !g || reason.trim().length < 1}
              onClick={() => g && void act(() => giveawayIpc.cancel(g.id, reason.trim()))}
            >
              {t('giveaway.live.cancel')}
            </SuitButton>
          </>
        }
      >
        <p>{t(g?.isPublic ? 'giveaway.cancelPublicDesc' : 'giveaway.cancelMonthlyDesc')}</p>
        <label className="suit-field">
          <span className="suit-field-label">{t('giveaway.live.reason')}</span>
          <input
            className="suit-input"
            value={reason}
            maxLength={200}
            onChange={(e) => setReason(e.target.value)}
          />
        </label>
      </SuitModal>
    </div>
  );
}
