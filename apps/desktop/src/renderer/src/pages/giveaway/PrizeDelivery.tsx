/**
 * Prize delivery, shown under the podium (owner decision 2026-12-08; it used
 * to live in «Transparencia y verificación», now removed).
 *
 * Chain winner → reserve 1 → reserve 2, each with their own window to answer
 * (3 / 2 / 2 days, review A2; rules v4: each window is kept in full and
 * «Ha reclamado» stops that person's clock, owner 2026-12-08). Every button sends what this screen
 * showed plus one id per click (review A1), so repeats and stale clicks never
 * act twice or on the wrong person.
 */
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { HandHeart, Mail, Megaphone, OctagonX, PackageCheck } from 'lucide-react';
import { Panel } from '../../components/Panel';
import { useAction, useApi } from '../../lib/useApi';
import { answerTime, prizeTime } from '../../../../shared/prize-time';
import type { GiveawayStatusDto } from '../../../../shared/ipc';

type Medium = 'twitch_whisper' | 'discord' | 'email' | 'other';
type Reason = 'refused' | 'ineligible' | 'no_response' | 'expired';

export function PrizeDelivery({ seasonId }: { seasonId: number }) {
  const { t } = useTranslation();
  const act = useAction();
  // An unfinished older draw can be opened explicitly (review R2).
  const [viewSeason, setViewSeason] = useState<number>(seasonId);
  const { data: st } = useApi<GiveawayStatusDto>(
    'giveaway.status',
    { seasonId: viewSeason },
    { pollMs: 3_000 },
  );
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const [medium, setMedium] = useState<Medium>('twitch_whisper');
  const [reason, setReason] = useState<Reason>('refused');
  /** QR-052: when the person answered, if recorded later (local date-time input). */
  const [specifyTime, setSpecifyTime] = useState(false);
  const [utc, setUtc] = useState(false);
  const [answeredAt, setAnsweredAt] = useState('');
  // Review: a stated answer time and note belong to ONE person's turn: clear
  // them whenever the draw, the person, the giveaway or the mode changes.
  const turnKey = `${viewSeason}:${st?.mode ?? ''}:${st?.prize?.drawId ?? ''}:${st?.prize?.currentRank ?? 0}`;
  useEffect(() => {
    setSpecifyTime(false);
    setUtc(false);
    setAnsweredAt('');
    setNote('');
  }, [turnKey]);

  if (!st || !st.season || st.season.id !== viewSeason) return null;
  const s = st.season;
  const others = st.unfinished.filter((u) => u.seasonId !== s.id);
  const finalized = !!st.result;
  if (!finalized && others.length === 0) return null;
  const now = st.now;
  const prize = st.prize;
  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await fn();
    } finally {
      setBusy(false);
    }
  };
  const target = { mode: st.mode, opensAt: s.opensAt };
  const intent = () => ({
    ...target,
    expect: {
      drawId: prize?.drawId ?? '',
      rank: prize?.currentRank ?? 1,
      revision: prize?.revision ?? 0,
    },
    opId: crypto.randomUUID(),
  });
  /** "No answer" / "period ended" wait for the current person's deadline. */
  const claimed = prize?.status === 'claimed';
  const tooEarly = (r: Reason) =>
    !!prize &&
    ((claimed && (r === 'expired' || r === 'no_response')) ||
      (r === 'expired' && now <= prize.turnDeadlineAt) ||
      (r === 'no_response' && prize.perPersonWindows && now <= prize.turnDeadlineAt));
  const windowOver = !!prize && now > prize.turnDeadlineAt;
  const recordTime = specifyTime || windowOver;
  const zone = utc ? 'UTC' : s.timezone;
  const dateTime = (ms: number) => prizeTime(ms, s.timezone);
  const answeredMs = recordTime ? answerTime(answeredAt, zone) : null;
  const answerError =
    !recordTime || !prize
      ? null
      : answeredMs === null
        ? 'gw.prize.invalidTime'
        : answeredMs < prize.turnStartedAt || answeredMs > Math.min(prize.turnDeadlineAt, now)
          ? 'gw.prize.outsideTurn'
          : note.trim().length < 3
            ? 'gw.prize.needNote'
            : null;
  const current = prize ? prize.candidates[prize.currentRank - 1] : undefined;

  return (
    <Panel title={t('giveaway.step5')} subtitle={t('gw.prize.intro')}>
      {(others.length > 0 || viewSeason !== seasonId) && (
        <div className="mb-3 grid gap-1 rounded border border-warn/40 bg-warn/5 px-3 py-2 text-[12.5px]">
          <span className="text-warn">{t('giveaway.unfinishedTitle')}</span>
          {st.unfinished.map((u) => (
            <button
              key={u.seasonId}
              type="button"
              className={`text-left underline ${u.seasonId === s.id ? 'text-cyan' : 'text-ink-dim'}`}
              onClick={() => setViewSeason(u.seasonId)}
            >
              {u.name} · {t(`tickets.states.${u.state}`)}
            </button>
          ))}
          {viewSeason !== seasonId && (
            <button
              type="button"
              className="text-left text-[12px] text-cyan underline"
              onClick={() => setViewSeason(seasonId)}
            >
              {t('giveaway.unfinishedBack')}
            </button>
          )}
        </div>
      )}

      {!finalized ? null : !prize ? (
        <div className="grid gap-2">
          <p className="text-[12.5px] text-ink-dim">{t('giveaway.prizeWaitReveal')}</p>
          {st.revealError && st.commitment && st.revealError.drawId === st.commitment.drawId && (
            <p className="rounded border border-crit/50 bg-crit/10 px-3 py-2 text-[12.5px] text-crit">
              {t('giveaway.revealError')}
            </p>
          )}
          <div>
            <button
              type="button"
              className="qr-btn"
              disabled={busy}
              onClick={() => run(() => act('giveaway.revealWinner', { ...target, seasonId: s.id }))}
            >
              <Megaphone size={16} /> {t('giveaway.revealWinner')}
            </button>
          </div>
        </div>
      ) : (
        <div className="grid gap-3 text-[13px]">
          <div className="flex flex-wrap gap-x-6 gap-y-1">
            <span>
              <span className="text-ink-dim">{t('giveaway.prizeStatus')}: </span>
              <span className={prize.status === 'forfeited' ? 'text-crit' : 'text-cyan'}>
                {t(`giveaway.prizeStates.${prize.status}`)}
              </span>
            </span>
            {prize.prize && <span className="text-warn">{prize.prize}</span>}
            {prize.closedAt === null && current && claimed && (
              <span className="text-ok">
                {t('gw.prize.claimedLine', {
                  name: current.name,
                  at: prize.claimedAt ? dateTime(prize.claimedAt) : '',
                })}
              </span>
            )}
            {prize.closedAt === null && current && !claimed && (
              <span className={now > prize.turnDeadlineAt ? 'text-crit' : 'text-ink-dim'}>
                {t('gw.prize.turnDeadline', {
                  name: current.name,
                  at: dateTime(prize.turnDeadlineAt),
                })}
              </span>
            )}
          </div>
          <ol className="grid gap-1">
            {prize.candidates.map((cand) => {
              const turn = cand.rank === prize.currentRank && prize.closedAt === null;
              const passed = cand.rank < prize.currentRank || prize.status === 'forfeited';
              return (
                <li
                  key={cand.rank}
                  className={`flex items-center gap-3 rounded border px-3 py-1.5 ${
                    turn ? 'border-cyan/50 bg-cyan/8' : 'border-white/5'
                  } ${passed ? 'opacity-50 line-through' : ''}`}
                >
                  <span className="w-24 text-[12px] text-ink-dim">
                    {t(`giveaway.prizeRank.${cand.rank}`)}
                  </span>
                  <span className="qr-num">@{cand.name}</span>
                  {prize.perPersonWindows && (
                    <span className="text-[11px] text-ink-faint">
                      {t('gw.prize.days', { count: [3, 2, 2][cand.rank - 1] ?? 0 })}
                    </span>
                  )}
                  {turn && (
                    <span className="ml-auto text-[11px] text-cyan">{t('giveaway.prizeTurn')}</span>
                  )}
                </li>
              );
            })}
          </ol>
          {prize.status === 'forfeited' && (
            <p className="rounded border border-crit/50 bg-crit/10 px-3 py-2 text-[12.5px] text-crit">
              {t('giveaway.redrawDue')}
            </p>
          )}
          {prize.contacts.length > 0 && (
            <ul className="text-[12px] text-ink-dim">
              {prize.contacts.map((ct, i) => (
                <li key={i}>
                  {t('giveaway.contactLine', {
                    who: prize.candidates[ct.rank - 1]?.name ?? '?',
                    medium: t(`giveaway.media.${ct.medium}`),
                    at: dateTime(ct.at),
                  })}
                </li>
              ))}
            </ul>
          )}
          {prize.note && (
            <p className="text-[12px] text-ink-faint">
              {t('giveaway.prizeNoteShown', { note: prize.note })}
            </p>
          )}
          {prize.closedAt === null && (
            <>
              <input
                className="qr-input"
                placeholder={t('giveaway.prizeNote')}
                value={note}
                maxLength={500}
                onChange={(e) => setNote(e.target.value)}
              />
              <p className="text-[11.5px] text-warn">{t('giveaway.prizeNoCodes')}</p>
              <div className="flex flex-wrap items-center gap-2">
                {prize.status === 'pending' && (
                  <>
                    <select
                      className="qr-input w-auto"
                      value={medium}
                      onChange={(e) => setMedium(e.target.value as Medium)}
                      aria-label={t('giveaway.mediumLabel')}
                    >
                      {(['twitch_whisper', 'discord', 'email', 'other'] as const).map((m) => (
                        <option key={m} value={m}>
                          {t(`giveaway.media.${m}`)}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      className="qr-btn"
                      disabled={busy}
                      onClick={() =>
                        run(() =>
                          act('giveaway.prize', {
                            ...intent(),
                            seasonId: s.id,
                            action: 'contacted',
                            note,
                            medium,
                          }),
                        )
                      }
                    >
                      <Mail size={16} /> {t('giveaway.prizeContacted')}
                    </button>
                  </>
                )}
                {!claimed && (
                  <button
                    type="button"
                    className="qr-btn"
                    disabled={busy || !!answerError}
                    title={windowOver ? t('gw.prize.claimLate') : undefined}
                    onClick={() =>
                      run(() =>
                        act('giveaway.prize', {
                          ...intent(),
                          seasonId: s.id,
                          action: 'claimed',
                          note,
                          ...(answeredMs !== null ? { respondedAt: answeredMs } : {}),
                        }),
                      )
                    }
                  >
                    <HandHeart size={16} /> {t('gw.prize.claimed')}
                  </button>
                )}
                {!claimed && !windowOver && (
                  <label className="flex items-center gap-2 text-[12px] text-ink-dim">
                    <input
                      type="checkbox"
                      checked={specifyTime}
                      onChange={(e) => {
                        setSpecifyTime(e.target.checked);
                        setAnsweredAt('');
                      }}
                    />
                    {t('gw.prize.answeredAt')}
                  </label>
                )}
                {!claimed && recordTime && (
                  <div className="grid gap-1 text-[12px] text-ink-dim">
                    <label className="flex flex-wrap items-center gap-2">
                      {t('gw.prize.answeredAtRequired', { zone })}
                      <input
                        type="datetime-local"
                        step="1"
                        className="qr-input w-auto"
                        value={answeredAt}
                        onChange={(e) => setAnsweredAt(e.target.value)}
                      />
                    </label>
                    {s.timezone !== 'UTC' && (
                      <label className="flex items-center gap-2">
                        <input
                          type="checkbox"
                          checked={utc}
                          onChange={(e) => {
                            setUtc(e.target.checked);
                            setAnsweredAt('');
                          }}
                        />
                        {t('gw.prize.useUtc')}
                      </label>
                    )}
                    <span>
                      {prizeTime(prize.turnStartedAt, zone)} –{' '}
                      {prizeTime(Math.min(prize.turnDeadlineAt, now), zone)}
                    </span>
                    {answerError && (
                      <span role="status" className="text-warn">
                        {t(answerError)}
                      </span>
                    )}
                  </div>
                )}
                <button
                  type="button"
                  className="qr-btn"
                  disabled={busy}
                  onClick={() =>
                    run(() =>
                      act('giveaway.prize', {
                        ...intent(),
                        seasonId: s.id,
                        action: 'delivered',
                        note,
                      }),
                    )
                  }
                >
                  <PackageCheck size={16} /> {t('giveaway.prizeDelivered')}
                </button>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  className="qr-input w-auto"
                  value={reason}
                  onChange={(e) => setReason(e.target.value as Reason)}
                  aria-label={t('giveaway.reasonLabel')}
                >
                  {(['refused', 'ineligible', 'no_response', 'expired'] as const).map((r) => (
                    <option key={r} value={r} disabled={tooEarly(r)}>
                      {t(`giveaway.declineReasons.${r}`)}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  className="qr-btn qr-btn-danger"
                  disabled={busy || tooEarly(reason)}
                  onClick={() =>
                    run(() =>
                      act('giveaway.prize', {
                        ...intent(),
                        seasonId: s.id,
                        action: 'declined',
                        note,
                        reason,
                      }),
                    )
                  }
                >
                  <OctagonX size={16} /> {t('giveaway.prizeDeclined')}
                </button>
                {tooEarly('no_response') && (
                  <span className="text-[11.5px] text-ink-faint">{t('gw.prize.waitTurn')}</span>
                )}
              </div>
            </>
          )}
        </div>
      )}
    </Panel>
  );
}
