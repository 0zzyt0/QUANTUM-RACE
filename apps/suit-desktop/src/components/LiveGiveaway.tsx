import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Ban, Dices, Gift, Lock, Ticket, Timer, Trophy, Users } from 'lucide-react';
import {
  EmptyState,
  StatusBadge,
  SuitButton,
  SuitModal,
  TelemetryStat,
  type SuitLocale,
} from '@quantum-race/suit-ui';
import { giveawayIpc, isIpcError, type GiveawayStatus, type GiveawayView } from '../ipc';
import { GiveawayControlPanel } from './GiveawayControlPanel';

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
 * The real giveaway console (SQP-049): Rust takes `!registrar` entries,
 * refunds on cancel and draws with the OS CSPRNG. Gemini's SQP-021
 * rehearsal stays one click away.
 */
export function GiveawayConsole() {
  const [demo, setDemo] = useState(false);
  const { t } = useTranslation();
  if (demo) {
    return (
      <div className="suit-arcade-console">
        <div className="suit-giveaway-head">
          <span />
          <SuitButton onClick={() => setDemo(false)}>{t('giveaway.live.backToLive')}</SuitButton>
        </div>
        <GiveawayControlPanel />
      </div>
    );
  }
  return <LiveGiveaway onDemo={() => setDemo(true)} />;
}

export function LiveGiveaway({ onDemo }: { onDemo: () => void }) {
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
      setStatus({ giveaway: view });
    } catch (err) {
      setError(errorKey(err));
    } finally {
      setBusy(false);
      setCancelOpen(false);
      setDrawOpen(false);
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
  const countdown = (() => {
    const s = Math.floor(left / 1000);
    const d = Math.floor(s / 86_400);
    const hms = [Math.floor(s / 3600) % 24, Math.floor(s / 60) % 60, s % 60]
      .map((v) => String(v).padStart(2, '0'))
      .join(':');
    return d > 0 ? `${d}d ${hms}` : hms;
  })();

  return (
    <div className="suit-arcade-console">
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
          <SuitButton onClick={onDemo}>{t('giveaway.live.demo')}</SuitButton>
        </div>
      </div>

      {error && (
        <div className="suit-inline-alert is-error" role="alert">
          <span>{t(`giveaway.live.error.${error}`)}</span>
        </div>
      )}

      {g && (
        <>
          <p className="suit-title suit-giveaway-prize">
            {g.name} · {g.prizeLabel}
          </p>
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
          <div className="suit-arcade-chips">
            <span className="suit-cmd-chip">
              <Timer size={12} aria-hidden />{' '}
              {g.state === 'open'
                ? `${t('giveaway.live.closesIn')} ${countdown}`
                : `${t('giveaway.live.closedAt')} ${date(g.closesAtMs)}`}
            </span>
            <span className="suit-cmd-chip">{g.entryCommand}</span>
          </div>
          <p className="suit-hint suit-giveaway-policy">
            {g.state === 'open'
              ? t(g.isPublic ? 'giveaway.live.hintPublic' : 'giveaway.live.hintMonthly')
              : g.state === 'closed'
                ? t('giveaway.live.hintClosed')
                : null}
          </p>
        </>
      )}

      {g?.state === 'drawn' && g.winnerDisplayName && (
        <div className="suit-arcade-winners" role="status">
          <div className="suit-arcade-winners-head">
            <Trophy size={16} aria-hidden />
            <span className="suit-title">
              {t('giveaway.live.winner', {
                name: g.winnerDisplayName,
                weight: num(g.winnerWeight ?? 0),
                total: num(g.totalWeight),
              })}
            </span>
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
        <p className="suit-hint suit-giveaway-policy">
          {t('giveaway.live.excluded', { count: g.excludedCount ?? 0 })}
        </p>
      )}

      {g && g.entrants.length > 0 && (
        <div className="suit-arcade-chips" aria-label={t('giveaway.live.entrants')}>
          {g.entrants.map((e, i) => (
            <span key={`${e.displayName}-${i}`} className="suit-cmd-chip suit-num">
              {e.displayName}
              {!g.isPublic && ` · ×${num(e.weight)}`}
            </span>
          ))}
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
        <form className="suit-modal-form" onSubmit={submit}>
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
