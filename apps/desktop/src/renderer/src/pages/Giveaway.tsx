import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import {
  CheckCircle2,
  Circle,
  Copy,
  FlaskConical,
  KeyRound,
  Lock,
  Mail,
  Megaphone,
  OctagonX,
  PackageCheck,
  Radio,
  Send,
  ShieldCheck,
  Trophy,
} from 'lucide-react';
import { Panel } from '../components/Panel';
import { useAction, useApi } from '../lib/useApi';
import { useUi } from '../lib/store';
import { dateTime, num, pct } from '../lib/format';
import type { GiveawayStatusDto } from '../../../shared/ipc';
import i18n from '../i18n';

function wait(ms: number): string {
  const t = i18n.t.bind(i18n);
  const s = Math.max(0, Math.ceil(ms / 1000));
  if (s < 60) return t('giveaway.seconds', { s });
  if (s < 86_400) return t('giveaway.minutes', { m: Math.floor(s / 60), s: s % 60 });
  return dateTime(Date.now() + ms);
}

function CopyBox({ label, text, rows = 3 }: { label: string; text: string; rows?: number }) {
  const { t } = useTranslation();
  const toast = useUi((s) => s.toast);
  return (
    <div className="mt-3">
      <div className="mb-1 flex items-center gap-2 text-[11.5px] uppercase tracking-[0.12em] text-ink-dim">
        {label}
        <button
          type="button"
          className="ml-auto flex items-center gap-1 rounded border border-cyan/30 px-2 py-0.5 text-[11px] normal-case tracking-normal text-cyan hover:bg-cyan/10"
          onClick={() =>
            navigator.clipboard.writeText(text).then(() => toast('ok', t('giveaway.copied')))
          }
        >
          <Copy size={12} /> {t('giveaway.copy')}
        </button>
      </div>
      <textarea
        readOnly
        rows={rows}
        value={text}
        className="qr-input qr-num resize-none text-[11.5px] leading-snug"
      />
    </div>
  );
}

function Step({
  n,
  title,
  help,
  done,
  active,
  children,
}: {
  n: number;
  title: string;
  help: string;
  done: boolean;
  active: boolean;
  children: ReactNode;
}) {
  return (
    <Panel className={active ? 'border-cyan/40' : done ? '' : 'opacity-60'}>
      <div className="flex items-start gap-3">
        {done ? (
          <CheckCircle2 className="mt-0.5 shrink-0 text-ok" size={20} />
        ) : (
          <Circle
            className={`mt-0.5 shrink-0 ${active ? 'text-cyan' : 'text-ink-faint'}`}
            size={20}
          />
        )}
        <div className="min-w-0 flex-1">
          <h2 className="qr-title text-[13px] font-bold" data-step={n}>
            {title}
          </h2>
          <p className="mt-1 text-[12.5px] text-ink-dim">{help}</p>
          <div className="mt-3">{children}</div>
        </div>
      </div>
    </Panel>
  );
}

export function Giveaway() {
  const { t } = useTranslation();
  const act = useAction();
  // Review R2: an unfinished older draw can be opened explicitly.
  const [viewSeason, setViewSeason] = useState<number | null>(null);
  const { data: st } = useApi<GiveawayStatusDto>(
    'giveaway.status',
    viewSeason === null ? {} : { seasonId: viewSeason },
    { pollMs: 3_000 },
  );
  const [manifestUrl, setManifestUrl] = useState('');
  const [snapshotUrl, setSnapshotUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [failureNote, setFailureNote] = useState('');
  const [prizeNote, setPrizeNote] = useState('');
  const [medium, setMedium] = useState<'twitch_whisper' | 'discord' | 'email' | 'other'>(
    'twitch_whisper',
  );
  const [reason, setReason] = useState<'refused' | 'ineligible' | 'no_response' | 'expired'>(
    'no_response',
  );

  if (!st) return <p className="text-ink-faint">{t('app.loading')}</p>;
  const s = st.season;
  const c = st.commitment;
  const now = st.now;
  /** Review A1: the prize state this screen showed + one id per owner action. */
  const prizeIntent = () => ({
    expect: {
      drawId: st?.prize?.drawId ?? '',
      rank: st?.prize?.currentRank ?? 1,
      revision: st?.prize?.revision ?? 0,
    },
    opId: crypto.randomUUID(),
  });
  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await fn();
    } finally {
      setBusy(false);
    }
  };

  const demoButton =
    st.mode === 'demo' ? (
      <button
        type="button"
        className="qr-btn qr-btn-violet"
        disabled={busy}
        onClick={() => run(() => act('demo.quickSeason', {}))}
      >
        <FlaskConical size={16} /> {t('giveaway.demoQuick')}
      </button>
    ) : null;

  const lc = st.lastCancellation;
  const cancelledPanel =
    lc && now - lc.at < 30 * 86_400_000 ? <CancelledDraw cancellation={lc} /> : null;

  if (!s || s.state === 'CANCELLED') {
    return (
      <div className="mx-auto grid max-w-5xl gap-5">
        <Panel title={t('giveaway.title')} subtitle={t('giveaway.intro')} action={demoButton}>
          <p className="text-[13px] text-ink-dim">{t('giveaway.noSeason')}</p>
          {st.mode === 'demo' && (
            <p className="mt-2 text-[12px] text-ink-faint">{t('giveaway.demoHint')}</p>
          )}
        </Panel>
        {cancelledPanel}
      </div>
    );
  }

  const release = c?.roundReleaseUnixMs ?? Infinity;
  const committed = !!c;
  const locked = !!st.snapshot;
  const published = [
    'DRAW_COMMITTED',
    'DRAW_FINALIZED',
    'RACING',
    'WINNER_REVEALED',
    'PRIZE_PENDING',
    'COMPLETED',
  ].includes(s.state);
  const finalized = !!st.result;
  const tooLate = committed && !published && now >= release;
  const paid = c
    ? [
        c.paidAdvantages.loyaltyBonusTickets && 'QP de lealtad → tickets',
        c.paidAdvantages.quizShield && 'escudo QUIZ!',
      ].filter(Boolean)
    : [];
  const chatText = c
    ? `QUANTUM RACE · ${c.drawId} · SHA-256: ${c.commitment} · drand quicknet #${c.round} (${dateTime(c.roundReleaseUnixMs)}) · ${manifestUrl || '<manifiesto>'}`
    : '';

  return (
    <div className="mx-auto grid max-w-5xl gap-5">
      <Panel
        title={`${t('giveaway.title')} · ${s.name}`}
        subtitle={t('giveaway.intro')}
        action={demoButton}
      >
        <div className="flex flex-wrap gap-x-6 gap-y-1 text-[13px] text-ink-dim">
          <span>
            {t('tickets.state')}:{' '}
            <span className="text-cyan">{t(`tickets.states.${s.state}`)}</span>
          </span>
          <span>{t('giveaway.cutoff', { at: dateTime(s.closesAt) })}</span>
          {s.prizeSummary && <span className="text-warn">{s.prizeSummary}</span>}
        </div>
        {tooLate && !st.failure && (
          <p className="mt-3 rounded border border-crit/50 bg-crit/10 px-3 py-2 text-[13px] text-crit">
            {t('giveaway.tooLate')}
          </p>
        )}
      </Panel>

      {st.failure && (
        <Panel title={t('giveaway.failureTitle')} className="border-crit/50">
          <p className="text-[13px] text-crit">{t(`giveaway.failure.${st.failure}`)}</p>
          <p className="mt-2 text-[12.5px] text-ink-dim">{t('giveaway.failureHelp')}</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <input
              className="qr-input min-w-[260px] flex-1"
              placeholder={t('giveaway.failureNote')}
              value={failureNote}
              maxLength={500}
              onChange={(e) => setFailureNote(e.target.value)}
            />
            <button
              type="button"
              className="qr-btn qr-btn-danger"
              disabled={busy || failureNote.trim().length < 3}
              onClick={() =>
                run(() =>
                  act('giveaway.cancelForFailure', { seasonId: s.id, note: failureNote.trim() }),
                )
              }
            >
              <OctagonX size={16} /> {t('giveaway.cancelForFailure')}
            </button>
          </div>
        </Panel>
      )}

      {cancelledPanel}

      {(st.unfinished.some((u) => u.seasonId !== s.id) || viewSeason !== null) && (
        <Panel title={t('giveaway.unfinishedTitle')}>
          <ul className="grid gap-1 text-[13px]">
            {st.unfinished.map((u) => (
              <li key={u.seasonId} className="flex items-center gap-3">
                <span className={u.seasonId === s.id ? 'text-cyan' : ''}>{u.name}</span>
                <span className="text-ink-dim">{t(`tickets.states.${u.state}`)}</span>
                {u.seasonId !== s.id && (
                  <button
                    type="button"
                    className="ml-auto text-[12px] text-cyan underline"
                    onClick={() => setViewSeason(u.seasonId)}
                  >
                    {t('giveaway.unfinishedOpen')}
                  </button>
                )}
              </li>
            ))}
          </ul>
          {viewSeason !== null && (
            <button
              type="button"
              className="mt-2 text-[12px] text-cyan underline"
              onClick={() => setViewSeason(null)}
            >
              {t('giveaway.unfinishedBack')}
            </button>
          )}
        </Panel>
      )}

      <Step
        n={1}
        title={t('giveaway.step1')}
        help={t('giveaway.step1Help')}
        done={committed}
        active={!committed && s.state === 'OPEN'}
      >
        {!committed ? (
          <button
            type="button"
            className="qr-btn"
            disabled={busy || s.state !== 'OPEN' || now >= s.closesAt}
            onClick={() => run(() => act('giveaway.precommit', { seasonId: s.id }))}
          >
            <KeyRound size={16} /> {t('giveaway.precommit')}
          </button>
        ) : (
          <>
            <div className="grid grid-cols-[180px_1fr] gap-y-1 text-[13px]">
              <span className="text-ink-dim">{t('giveaway.drawId')}</span>
              <span className="qr-num">{c.drawId}</span>
              <span className="text-ink-dim">{t('giveaway.commitment')}</span>
              <span className="qr-num break-all text-cyan">{c.commitment}</span>
              <span className="text-ink-dim">{t('giveaway.round')}</span>
              <span className="qr-num">
                #{c.round} · {t('giveaway.roundAt', { at: dateTime(c.roundReleaseUnixMs) })}
              </span>
            </div>
            <p className="mt-2 text-[12.5px] text-ink-dim">
              {c.rules
                ? t('giveaway.rules', {
                    rate: num(Number(c.rules.giveawayQpPerTicket)),
                    cap: c.rules.drawCap
                      ? t('giveaway.rulesCap', { cap: c.rules.drawCap })
                      : t('giveaway.rulesNoCap'),
                  })
                : t('giveaway.rulesLegacy')}
            </p>
            <p className={`mt-2 text-[12.5px] ${paid.length ? 'text-warn' : 'text-ink-faint'}`}>
              {paid.length
                ? t('giveaway.paidOn', { list: paid.join(', ') })
                : t('giveaway.paidOff')}
            </p>
            <CopyBox label={t('giveaway.chatText')} text={chatText} rows={2} />
            <CopyBox
              label={t('giveaway.manifest')}
              text={JSON.stringify(JSON.parse(c.manifestJson), null, 2)}
              rows={6}
            />
          </>
        )}
      </Step>

      <Step
        n={2}
        title={t('giveaway.step2')}
        help={t('giveaway.step2Help')}
        done={locked}
        active={committed && !locked}
      >
        {!locked ? (
          now < s.closesAt ? (
            <p className="text-[12.5px] text-ink-faint">
              {t('giveaway.waitCutoff', { in: wait(s.closesAt - now) })}
            </p>
          ) : (
            <button
              type="button"
              className="qr-btn qr-btn-violet"
              disabled={busy || !committed || tooLate}
              onClick={() => run(() => act('season.lock', { seasonId: s.id }))}
            >
              <Lock size={16} /> {t('giveaway.lock')}
            </button>
          )
        ) : (
          <>
            <div className="text-[13px]">
              <span className="text-ink-dim">{t('giveaway.snapshotHash')}: </span>
              <span className="qr-num break-all text-cyan">{st.snapshot!.hash}</span>
            </div>
            <p className="mt-1 text-[12.5px] text-ink-dim">
              {t('giveaway.snapshotTotals', {
                participants: num(st.snapshot!.participants),
                total: st.snapshot!.total,
              })}
            </p>
            <CopyBox label={t('giveaway.snapshotText')} text={st.snapshot!.text} rows={6} />
          </>
        )}
      </Step>

      <Step
        n={3}
        title={t('giveaway.step3')}
        help={t('giveaway.step3Help')}
        done={published}
        active={locked && !published}
      >
        {!published ? (
          <div className="grid gap-2">
            <input
              className="qr-input"
              placeholder={t('giveaway.manifestUrl')}
              value={manifestUrl}
              maxLength={500}
              onChange={(e) => setManifestUrl(e.target.value.trim())}
            />
            <input
              className="qr-input"
              placeholder={t('giveaway.snapshotUrl')}
              value={snapshotUrl}
              maxLength={500}
              onChange={(e) => setSnapshotUrl(e.target.value.trim())}
            />
            <div>
              <button
                type="button"
                className="qr-btn"
                disabled={
                  busy ||
                  !locked ||
                  tooLate ||
                  !manifestUrl.startsWith('https://') ||
                  !snapshotUrl.startsWith('https://')
                }
                onClick={() =>
                  run(() =>
                    act('giveaway.confirmPublications', {
                      seasonId: s.id,
                      manifestUrl,
                      snapshotUrl,
                    }),
                  )
                }
              >
                <Send size={16} /> {t('giveaway.confirmPubs')}
              </button>
            </div>
          </div>
        ) : (
          <ul className="space-y-1 text-[12.5px]">
            {st.publications.map((p) => (
              <li key={p.kind} className="truncate">
                <span className="text-ink-dim">{p.kind}: </span>
                <span className="qr-num text-cyan">{p.url}</span>
              </li>
            ))}
          </ul>
        )}
      </Step>

      <Step
        n={4}
        title={t('giveaway.step4')}
        help={t('giveaway.step4Help')}
        done={finalized}
        active={published && !finalized}
      >
        {!finalized ? (
          published && now < release ? (
            <p className="flex items-center gap-2 text-[13px] text-cyan">
              <Radio size={16} className="qr-pulse" />{' '}
              {t('giveaway.waitRound', { in: wait(release - now) })}
            </p>
          ) : (
            <div className="grid gap-2">
              <div>
                <button
                  type="button"
                  className="qr-btn"
                  disabled={busy || !published || st.failure !== null}
                  onClick={() => run(() => act('giveaway.finalize', { seasonId: s.id }))}
                >
                  <ShieldCheck size={16} /> {t('giveaway.finalize')}
                </button>
              </div>
              {published && c && (
                <p className="text-[12px] text-ink-faint">
                  {t('giveaway.retryUntil', { at: dateTime(c.retryDeadlineUnixMs) })}
                </p>
              )}
            </div>
          )
        ) : (
          <>
            <div className="flex items-center gap-4 rounded-lg border border-warn/40 bg-warn/8 px-4 py-3">
              <Trophy className="text-warn" size={28} />
              <div>
                <div className="text-[11px] uppercase tracking-[0.14em] text-ink-dim">
                  {t('giveaway.winner')}
                </div>
                <div className="qr-title qr-glow text-[20px] font-bold text-cyan">
                  {st.result!.winnerDisplayName}
                </div>
                <div className="qr-num text-[12.5px] text-ink-dim">
                  @{st.result!.winnerLogin} ·{' '}
                  {t('giveaway.winnerTickets', {
                    tickets: st.result!.winnerTickets,
                    total: st.result!.totalTickets,
                    p: pct(
                      (
                        (Number(st.result!.winnerTickets) * 10_000) /
                        Number(st.result!.totalTickets) /
                        100
                      ).toFixed(2),
                    ),
                  })}
                </div>
              </div>
            </div>
            <CopyBox label={t('giveaway.envelope')} text={st.result!.envelopeJson} rows={8} />
          </>
        )}
      </Step>

      <Step
        n={5}
        title={t('giveaway.step5')}
        help={t('giveaway.step5Help')}
        done={s.state === 'COMPLETED'}
        active={finalized && s.state !== 'COMPLETED'}
      >
        {!finalized ? null : !st.prize ? (
          <div className="grid gap-2">
            <p className="text-[12.5px] text-ink-dim">{t('giveaway.prizeWaitReveal')}</p>
            {st.revealError && c && st.revealError.drawId === c.drawId && (
              <p className="rounded border border-crit/50 bg-crit/10 px-3 py-2 text-[12.5px] text-crit">
                {t('giveaway.revealError')}
              </p>
            )}
            <div>
              <button
                type="button"
                className="qr-btn"
                disabled={busy}
                onClick={() => run(() => act('giveaway.revealWinner', { seasonId: s.id }))}
              >
                <Megaphone size={16} /> {t('giveaway.revealWinner')}
              </button>
            </div>
          </div>
        ) : (
          <div className="grid gap-2 text-[13px]">
            <div className="flex flex-wrap gap-x-6 gap-y-1">
              <span>
                <span className="text-ink-dim">{t('giveaway.prizeStatus')}: </span>
                <span className={st.prize.status === 'forfeited' ? 'text-crit' : 'text-cyan'}>
                  {t(`giveaway.prizeStates.${st.prize.status}`)}
                </span>
              </span>
              {st.prize.prize && <span className="text-warn">{st.prize.prize}</span>}
              {st.prize.closedAt === null && (
                <span className={now > st.prize.deadlineAt ? 'text-crit' : 'text-ink-dim'}>
                  {t('giveaway.prizeDeadline', { at: dateTime(st.prize.deadlineAt) })}
                </span>
              )}
            </div>
            <div>
              <div className="mb-1 text-[11.5px] uppercase tracking-[0.12em] text-ink-dim">
                {t('giveaway.prizeChain')}
              </div>
              <ol className="grid gap-1">
                {st.prize.candidates.map((cand) => {
                  const turn = cand.rank === st.prize!.currentRank && st.prize!.closedAt === null;
                  const passed =
                    cand.rank < st.prize!.currentRank || st.prize!.status === 'forfeited';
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
                      {turn && (
                        <span className="ml-auto text-[11px] text-cyan">
                          {t('giveaway.prizeTurn')}
                        </span>
                      )}
                    </li>
                  );
                })}
              </ol>
            </div>
            {st.prize.status === 'forfeited' && (
              <p className="rounded border border-crit/50 bg-crit/10 px-3 py-2 text-[12.5px] text-crit">
                {t('giveaway.redrawDue')}
              </p>
            )}
            {st.prize.contacts.length > 0 && (
              <ul className="text-[12px] text-ink-dim">
                {st.prize.contacts.map((ct, i) => (
                  <li key={i}>
                    {t('giveaway.contactLine', {
                      who: st.prize!.candidates[ct.rank - 1]?.name ?? '?',
                      medium: t(`giveaway.media.${ct.medium}`),
                      at: dateTime(ct.at),
                    })}
                  </li>
                ))}
              </ul>
            )}
            {st.prize.note && (
              <p className="text-[12px] text-ink-faint">
                {t('giveaway.prizeNoteShown', { note: st.prize.note })}
              </p>
            )}
            {st.prize.closedAt === null && (
              <>
                <input
                  className="qr-input"
                  placeholder={t('giveaway.prizeNote')}
                  value={prizeNote}
                  maxLength={500}
                  onChange={(e) => setPrizeNote(e.target.value)}
                />
                <p className="text-[11.5px] text-warn">{t('giveaway.prizeNoCodes')}</p>
                <div className="flex flex-wrap items-center gap-2">
                  {st.prize.status === 'pending' && (
                    <select
                      className="qr-input w-auto"
                      value={medium}
                      onChange={(e) => setMedium(e.target.value as typeof medium)}
                      aria-label={t('giveaway.mediumLabel')}
                    >
                      {(['twitch_whisper', 'discord', 'email', 'other'] as const).map((m) => (
                        <option key={m} value={m}>
                          {t(`giveaway.media.${m}`)}
                        </option>
                      ))}
                    </select>
                  )}
                  {st.prize.status === 'pending' && (
                    <button
                      type="button"
                      className="qr-btn"
                      disabled={busy}
                      onClick={() =>
                        run(() =>
                          act('giveaway.prize', {
                            ...prizeIntent(),
                            seasonId: s.id,
                            action: 'contacted',
                            note: prizeNote,
                            medium,
                          }),
                        )
                      }
                    >
                      <Mail size={16} /> {t('giveaway.prizeContacted')}
                    </button>
                  )}
                  <button
                    type="button"
                    className="qr-btn"
                    disabled={busy}
                    onClick={() =>
                      run(() =>
                        act('giveaway.prize', {
                          ...prizeIntent(),
                          seasonId: s.id,
                          action: 'delivered',
                          note: prizeNote,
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
                    onChange={(e) => setReason(e.target.value as typeof reason)}
                    aria-label={t('giveaway.reasonLabel')}
                  >
                    {(['no_response', 'refused', 'ineligible', 'expired'] as const).map((r) => (
                      <option
                        key={r}
                        value={r}
                        disabled={r === 'expired' && now <= st.prize!.deadlineAt}
                      >
                        {t(`giveaway.declineReasons.${r}`)}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    className="qr-btn qr-btn-danger"
                    disabled={busy || (reason === 'expired' && now <= st.prize.deadlineAt)}
                    onClick={() =>
                      run(() =>
                        act('giveaway.prize', {
                          ...prizeIntent(),
                          seasonId: s.id,
                          action: 'declined',
                          note: prizeNote,
                          reason,
                        }),
                      )
                    }
                  >
                    <OctagonX size={16} /> {t('giveaway.prizeDeclined')}
                  </button>
                </div>
              </>
            )}
          </div>
        )}
      </Step>
    </div>
  );
}

/** Public record of a cancelled draw (seed revealed), ready to publish. */
function CancelledDraw({
  cancellation,
}: {
  cancellation: NonNullable<GiveawayStatusDto['lastCancellation']>;
}) {
  const { t } = useTranslation();
  const rec = JSON.parse(cancellation.recordJson) as {
    drawId: string;
    commitment: string;
    seed: string;
  };
  const chat = t('giveaway.cancelledChat', {
    drawId: rec.drawId,
    reason: t(`giveaway.cancelReason.${cancellation.reason}`),
    seed: rec.seed,
    commitment: rec.commitment,
  });
  return (
    <Panel title={t('giveaway.cancelledTitle', { drawId: rec.drawId })}>
      <p className="text-[12.5px] text-ink-dim">
        {t('giveaway.cancelledHelp', { at: dateTime(cancellation.at) })}
      </p>
      <CopyBox label={t('giveaway.chatText')} text={chat} rows={3} />
      <CopyBox
        label={t('giveaway.cancelledRecord')}
        text={JSON.stringify(JSON.parse(cancellation.recordJson), null, 2)}
        rows={8}
      />
    </Panel>
  );
}
