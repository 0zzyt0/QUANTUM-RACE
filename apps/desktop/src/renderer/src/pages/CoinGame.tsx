import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { CoinDto } from '../../../shared/ipc';
import { Panel } from '../components/Panel';
import { useAction, useApi } from '../lib/useApi';
import { useUi } from '../lib/store';
import './coin.css';

/** One Heads or Tails round. `live`: real database, votes come only from Twitch chat. */
function CoinRound({ live }: { live: boolean }) {
  const { t } = useTranslation();
  const act = useAction();
  const { data: round, error, reload } = useApi<CoinDto | null>('coin.info', {}, { pollMs: 1000 });
  const motion = useUi((s) => s.motion);
  const [kind, setKind] = useState<'qp' | 'tickets'>('qp');
  const [amount, setAmount] = useState(100);
  const [seconds, setSeconds] = useState(30);
  const [heads, setHeads] = useState(6);
  const [tails, setTails] = useState(4);
  const [busy, setBusy] = useState(false);

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await fn();
      reload();
    } finally {
      setBusy(false);
    }
  };
  const total = (round?.heads ?? 0) + (round?.tails ?? 0);
  const percent = total ? (100 * (round?.heads ?? 0)) / total : 50;
  const open = round?.state === 'open';
  const winner = round?.state === 'settled' ? round.winner : null;
  const remaining = open ? Math.max(0, Math.ceil((round.closesAt - Date.now()) / 1000)) : 0;
  return (
    <div className="grid gap-5">
      <Panel title={t('coin.config')} subtitle={t(live ? 'coin.liveHelp' : 'coin.demoHelp')}>
        <div className="grid gap-3 md:grid-cols-3">
          <label>
            {t('coin.reward')}
            <select
              className="qr-input mt-1"
              value={kind}
              disabled={open || busy}
              onChange={(e) => setKind(e.target.value as 'qp' | 'tickets')}
            >
              <option value="qp">{t('earning.qp')}</option>
              <option value="tickets">{t('earning.tickets')}</option>
            </select>
          </label>
          <label>
            {t('coin.amount')}
            <input
              className="qr-input mt-1"
              type="number"
              min={1}
              max={1000}
              value={amount}
              disabled={open || busy}
              onChange={(e) => setAmount(Number(e.target.value))}
            />
          </label>
          <label>
            {t('coin.duration')}
            <input
              className="qr-input mt-1"
              type="number"
              min={10}
              max={180}
              value={seconds}
              disabled={open || busy}
              onChange={(e) => setSeconds(Number(e.target.value))}
            />
          </label>
        </div>
        {!open && (
          <button
            className="qr-btn mt-4"
            disabled={busy || !!error}
            onClick={() => void run(() => act('coin.open', { kind, amount, seconds }))}
          >
            {t('coin.start')}
          </button>
        )}
      </Panel>
      <Panel title={t('coin.title')}>
        <div className="qr-coin-stage">
          <div
            key={round?.id + ':' + round?.state}
            className={`qr-coin ${winner ? 'qr-coin-' + winner : ''} ${winner && motion === 'full' ? 'qr-coin-animate' : ''}`}
            aria-hidden="true"
          >
            <div className="qr-coin-face qr-coin-heads" />
            <div className="qr-coin-face qr-coin-tails" />
          </div>
        </div>
        <div className="flex justify-between font-semibold">
          <span>
            UEE · {t('coin.heads')} · {round?.heads ?? 0} ({total ? percent.toFixed(1) : '0'}%)
          </span>
          <span>
            Vanduul · {t('coin.tails')} · {round?.tails ?? 0} (
            {total ? (100 - percent).toFixed(1) : '0'}%)
          </span>
        </div>
        <div className="mt-2 flex h-3 overflow-hidden rounded-full bg-violet/70">
          <div className="bg-cyan transition-all" style={{ width: `${percent}%` }} />
        </div>
        {round && (
          <p className="mt-4 text-ink-dim">
            {t('coin.prizeLine', { amount: round.amount, kind: t(`earning.${round.kind}`) })}
          </p>
        )}
        {open && (
          <p className="mt-2 qr-num text-xl text-cyan">
            {t('coin.remaining', { seconds: remaining })}
          </p>
        )}
        {round?.state === 'settled' && (
          <p role="status" className="mt-4 text-ok">
            {winner
              ? t('coin.result', {
                  winner: t(`coin.${winner}`),
                  count: round.awarded,
                  amount: round.amount,
                })
              : t('coin.tie')}
          </p>
        )}
        {round?.state === 'cancelled' && (
          <p role="status" className="mt-4 text-warn">
            {t('coin.cancelled')}
          </p>
        )}
        {error && (
          <p role="alert" className="text-warn">
            {t('earning.unavailable')}
          </p>
        )}
      </Panel>
      {open && live && (
        <Panel title={t('coin.liveVoting')} subtitle={t('coin.liveVotingHelp')}>
          <button
            className="qr-btn"
            disabled={busy}
            onClick={() => void run(() => act('coin.cancel', { id: round.id }))}
          >
            {t('coin.cancel')}
          </button>
        </Panel>
      )}
      {open && !live && (
        <Panel title={t('coin.simulate')} subtitle={t('coin.simulateHelp')}>
          <div className="grid gap-3 md:grid-cols-2">
            <label>
              {t('coin.heads')}
              <input
                className="qr-input mt-1"
                type="number"
                min={0}
                max={10000}
                value={heads}
                onChange={(e) => setHeads(Number(e.target.value))}
              />
            </label>
            <label>
              {t('coin.tails')}
              <input
                className="qr-input mt-1"
                type="number"
                min={0}
                max={10000}
                value={tails}
                onChange={(e) => setTails(Number(e.target.value))}
              />
            </label>
          </div>
          <div className="mt-4 flex gap-2">
            <button
              className="qr-btn"
              disabled={busy || remaining === 0}
              onClick={() => void run(() => act('coin.demoVotes', { id: round.id, heads, tails }))}
            >
              {t('coin.addVotes')}
            </button>
            <button
              className="qr-btn"
              disabled={busy}
              onClick={() => void run(() => act('coin.cancel', { id: round.id }))}
            >
              {t('coin.cancel')}
            </button>
          </div>
        </Panel>
      )}
    </div>
  );
}

export function CoinGame() {
  const { t } = useTranslation();
  const mode = useUi((s) => s.mode);
  return (
    <div className="flex flex-col gap-5">
      <header>
        <h1 className="qr-title text-[18px] text-cyan">{t('coin.title')}</h1>
        <p className="mt-1 text-[13px] text-ink-dim">{t('coin.subtitle')}</p>
      </header>
      <CoinRound live={mode !== 'demo'} />
    </div>
  );
}
