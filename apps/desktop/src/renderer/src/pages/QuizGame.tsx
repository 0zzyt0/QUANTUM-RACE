/**
 * QR-027 — STAR CITIZEN QUIZ! panel (Juegos › Star Citizen QUIZ!).
 *
 * Tabs: Partida (lobby → questions → podium), Banco de preguntas (import the
 * owner's bank; it stays on this PC) and Importar resultados (external quiz,
 * with a preview). The correct answer is never shown here before the question
 * is closed: the panel may be on screen during a stream.
 */
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Ban,
  BookOpen,
  CheckCircle2,
  FileUp,
  Flag,
  Gamepad2,
  Play,
  Rocket,
  Shield,
  SkipForward,
  Trophy,
  UserPlus,
  Users,
  XCircle,
} from 'lucide-react';
import type {
  QuizBankImportDto,
  QuizResultsPreviewDto,
  QuizStateDto,
  QuizViewDto,
} from '../../../shared/ipc';
import { Panel, Empty } from '../components/Panel';
import { TabBar, useSectionTab, type TabDef } from '../components/TabBar';
import { useAction, useApi } from '../lib/useApi';
import { dateTime } from '../lib/format';

const KEYS = ['game', 'bank', 'results'] as const;
type Key = (typeof KEYS)[number];

export function QuizGame() {
  const { t } = useTranslation();
  const tab = useSectionTab<Key>('quiz', KEYS);
  const { data: st, reload } = useApi<QuizStateDto>('quiz.state', {}, { pollMs: 1_000 });
  const tabs: Array<TabDef<Key>> = [
    { key: 'game', label: t('quiz.tabs.game'), icon: Gamepad2 },
    { key: 'bank', label: t('quiz.tabs.bank'), icon: BookOpen },
    { key: 'results', label: t('quiz.tabs.results'), icon: FileUp },
  ];
  return (
    <div className="mx-auto grid max-w-6xl gap-5">
      <TabBar route="quiz" tabs={tabs} active={tab}>
        {st && (
          <span
            className={`ml-auto rounded-full border px-2.5 py-0.5 text-[11.5px] ${st.mode === 'demo' ? 'border-warn/50 text-warn' : 'border-cyan/30 text-ink-dim'}`}
          >
            {t(st.mode === 'demo' ? 'quiz.modeDemo' : 'quiz.modeLive')}
          </span>
        )}
      </TabBar>
      {!st ? null : tab === 'game' ? (
        <GameTab st={st} reload={reload} />
      ) : tab === 'bank' ? (
        <BankTab st={st} reload={reload} />
      ) : (
        <ResultsTab st={st} />
      )}
    </div>
  );
}

// ------------------------------------------------------------------ game

function GameTab({ st, reload }: { st: QuizStateDto; reload: () => void }) {
  const { t } = useTranslation();
  const act = useAction();
  const [busy, setBusy] = useState(false);
  const [reason, setReason] = useState('');
  // The quiz runs on the app's clock (st.now); follow it with a monotonic offset.
  const [base] = useState(() => ({ app: st.now, mono: performance.now() }));
  const anchor = useRef(base);
  useEffect(() => {
    anchor.current = { app: st.now, mono: performance.now() };
  }, [st.now]);
  const [now, setNow] = useState(st.now);
  useEffect(() => {
    const id = setInterval(
      () => setNow(Math.trunc(anchor.current.app + performance.now() - anchor.current.mono)),
      250,
    );
    return () => clearInterval(id);
  }, []);
  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await fn();
      reload();
    } finally {
      setBusy(false);
    }
  };
  const q = st.quiz;
  const live = q && (q.status === 'lobby' || q.status === 'running');

  if (st.bank.active === 0) {
    return (
      <Panel title={t('quiz.noBankTitle')}>
        <p className="text-[13px] text-ink-dim">{t('quiz.noBank')}</p>
      </Panel>
    );
  }

  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_320px]">
      <div className="grid gap-5">
        {!live && (
          <Panel title={t('quiz.newTitle')} subtitle={t('quiz.newHelp')}>
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                className="qr-btn qr-btn-primary"
                disabled={busy}
                onClick={() => void run(() => act('quiz.create', {}))}
              >
                <Rocket size={16} /> {t('quiz.create')}
              </button>
              <span className="text-[12px] text-ink-dim">
                {t('quiz.bankLine', { active: st.bank.active, unused: st.bank.unused })}
              </span>
            </div>
          </Panel>
        )}

        {q && q.phase === 'LOBBY' && live && (
          <Panel title={t('quiz.lobbyTitle')} subtitle={t('quiz.lobbyHelp')}>
            <div className="flex flex-wrap items-center gap-3">
              <span className="qr-num text-[28px] text-cyan">{q.players.length}</span>
              <span className="text-[13px] text-ink-dim">
                {t('quiz.lobbyCount', { min: st.rules?.minPlayers ?? 3 })}
              </span>
              <button
                type="button"
                className="qr-btn qr-btn-primary ml-auto"
                disabled={busy || q.players.length < (st.rules?.minPlayers ?? 3)}
                onClick={() => void run(() => act('quiz.next', { id: q.id }))}
              >
                <Play size={16} /> {t('quiz.firstQuestion')}
              </button>
            </div>
            {st.mode === 'demo' && (
              <button
                type="button"
                className="qr-btn mt-3"
                disabled={busy}
                onClick={() => void run(() => act('quiz.demoPlayers', { id: q.id, count: 10 }))}
              >
                <UserPlus size={14} /> {t('quiz.demoPlayers')}
              </button>
            )}
          </Panel>
        )}

        {q?.question && q.phase !== 'LOBBY' && (
          <QuestionPanel
            q={q}
            now={now}
            busy={busy}
            demo={st.mode === 'demo'}
            onNext={() => void run(() => act('quiz.next', { id: q.id }))}
            onClose={() => void run(() => act('quiz.close', { id: q.id }))}
            onDemo={() => void run(() => act('quiz.demoAnswers', { id: q.id, correctPercent: 70 }))}
          />
        )}

        {q && q.phase === 'FINISHED' && (
          <Panel title={t('quiz.podiumTitle')}>
            <ol className="grid gap-2">
              {q.podium.map((p) => (
                <li key={p.userId} className="flex items-center gap-3 text-[14px]">
                  <Trophy
                    size={18}
                    className={
                      p.position === 1
                        ? 'text-warn'
                        : p.position === 2
                          ? 'text-ink'
                          : 'text-ink-dim'
                    }
                  />
                  <span className="qr-num w-6">{p.position}.</span>
                  <span className="font-semibold">{p.name}</span>
                  <span className="qr-num ml-auto text-ink-dim">{p.score}</span>
                  <span className="qr-num text-cyan">
                    +
                    {p.position === 1
                      ? st.podiumTickets.first
                      : p.position === 2
                        ? st.podiumTickets.second
                        : st.podiumTickets.third}{' '}
                    🎟
                  </span>
                </li>
              ))}
            </ol>
            <div className="mt-4 flex flex-wrap items-center gap-3">
              {q.status === 'finished' ? (
                <button
                  type="button"
                  className="qr-btn qr-btn-primary"
                  disabled={busy || (st.mode !== 'demo' && !st.openSeason)}
                  onClick={() => void run(() => act('quiz.reward', { id: q.id }))}
                >
                  <Trophy size={16} /> {t('quiz.reward')}
                </button>
              ) : (
                <span className="text-[13px] text-ok">
                  <CheckCircle2 size={14} className="mr-1 inline" />
                  {t(q.status === 'rewarded' ? 'quiz.rewarded' : 'quiz.abandoned')}
                </span>
              )}
              {q.status === 'finished' && st.mode !== 'demo' && !st.openSeason && (
                <span className="text-[12px] text-warn">{t('quiz.noSeason')}</span>
              )}
            </div>
          </Panel>
        )}

        {q && q.status !== 'rewarded' && q.status !== 'abandoned' && (
          <Panel title={t('quiz.hostTitle')} subtitle={t('quiz.hostHelp')}>
            <div className="flex flex-wrap items-center gap-2">
              <input
                className="qr-input max-w-sm"
                placeholder={t('quiz.reasonPlaceholder')}
                value={reason}
                maxLength={200}
                onChange={(e) => setReason(e.target.value)}
              />
              <button
                type="button"
                className="qr-btn"
                disabled={busy || q.phase !== 'QUESTION' || reason.trim().length < 3}
                onClick={() =>
                  void run(async () => {
                    await act('quiz.void', { id: q.id, reason });
                    setReason('');
                  })
                }
              >
                <Ban size={14} /> {t('quiz.void')}
              </button>
              <button
                type="button"
                className="qr-btn"
                disabled={busy || reason.trim().length < 3}
                onClick={() =>
                  void run(async () => {
                    await act('quiz.abandon', { id: q.id, reason });
                    setReason('');
                  })
                }
              >
                <Flag size={14} /> {t('quiz.abandon')}
              </button>
            </div>
          </Panel>
        )}
      </div>

      <Fleet q={q} obsClients={st.obsClients} />
    </div>
  );
}

function QuestionPanel({
  q,
  now,
  busy,
  demo,
  onNext,
  onClose,
  onDemo,
}: {
  q: QuizViewDto;
  now: number;
  busy: boolean;
  demo: boolean;
  onNext: () => void;
  onClose: () => void;
  onDemo: () => void;
}) {
  const { t } = useTranslation();
  const qu = q.question!;
  const open = q.phase === 'QUESTION';
  const left = Math.max(0, Math.ceil((qu.closesAt - now) / 1000));
  const crashed = q.last && q.last.number === qu.number ? q.last.eliminated : [];
  const names = (ids: number[]) =>
    ids.map((id) => q.players.find((p) => p.userId === id)?.name ?? '?').join(', ');
  return (
    <Panel
      title={t('quiz.questionTitle', { n: qu.number })}
      subtitle={`${t(`quiz.level.${qu.level}`, { defaultValue: qu.level })} · ${qu.category}`}
    >
      <p className="text-[16px] font-semibold leading-snug text-ink">{qu.text}</p>
      <div className="mt-3 grid gap-2 sm:grid-cols-2">
        {qu.options.map((o) => (
          <div
            key={o.label}
            className={`rounded border px-3 py-2 text-[14px] ${
              qu.correctLabel === o.label
                ? 'border-ok/70 bg-ok/10 text-ok'
                : qu.correctLabel
                  ? 'border-cyan/10 text-ink-faint'
                  : 'border-cyan/25'
            }`}
          >
            <span className="qr-num mr-2 text-cyan">{o.label}</span>
            {o.text}
          </div>
        ))}
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-3 text-[13px]">
        {open ? (
          <>
            <span className={`qr-num text-[22px] ${left <= 5 ? 'text-crit' : 'text-cyan'}`}>
              {left}s
            </span>
            <span className="text-ink-dim">
              {t('quiz.answered', { n: qu.answered, alive: q.alive })}
            </span>
            {demo && (
              <button type="button" className="qr-btn" disabled={busy} onClick={onDemo}>
                <Users size={14} /> {t('quiz.demoAnswers')}
              </button>
            )}
            <button
              type="button"
              className="qr-btn ml-auto"
              disabled={busy || left > 0}
              onClick={onClose}
              title={t('quiz.autoClose')}
            >
              <XCircle size={14} /> {t('quiz.close')}
            </button>
          </>
        ) : (
          <>
            {q.last?.voidedByHost ? (
              <span className="text-warn">{t('quiz.voided')}</span>
            ) : q.last?.voidedBecauseAllFailed ? (
              <span className="text-warn">{t('quiz.allFailed')}</span>
            ) : (
              <span className="text-ink-dim">
                {t('quiz.outcome', { ok: q.last?.correct.length ?? 0, out: crashed.length })}
                {crashed.length > 0 && ` — ${names(crashed)}`}
              </span>
            )}
            {qu.explanation && (
              <span className="w-full text-[12.5px] text-ink-dim">{qu.explanation}</span>
            )}
            {q.phase === 'REVEAL' && (
              <button
                type="button"
                className="qr-btn qr-btn-primary ml-auto"
                disabled={busy}
                onClick={onNext}
              >
                <SkipForward size={16} /> {t('quiz.next')}
              </button>
            )}
          </>
        )}
      </div>
    </Panel>
  );
}

function Fleet({ q, obsClients }: { q: QuizViewDto | null; obsClients: number }) {
  const { t } = useTranslation();
  const players = q ? [...q.players].sort((a, b) => Number(b.alive) - Number(a.alive)) : [];
  return (
    <Panel
      title={t('quiz.fleetTitle')}
      subtitle={t('quiz.fleetSub', { alive: q?.alive ?? 0, total: q?.players.length ?? 0 })}
    >
      <div className={`mb-2 text-[11.5px] ${obsClients > 0 ? 'text-ok' : 'text-ink-faint'}`}>
        {t('quiz.obs', { count: obsClients })}
      </div>
      {players.length === 0 ? (
        <Empty>{t('quiz.fleetEmpty')}</Empty>
      ) : (
        <ul className="grid max-h-[520px] gap-1 overflow-auto pr-1 text-[13px]">
          {players.map((p) => (
            <li
              key={p.userId}
              className={`flex items-center gap-2 ${p.alive ? 'text-ink' : 'text-ink-faint line-through'}`}
            >
              <Rocket size={13} className={p.alive ? 'text-cyan' : 'text-crit'} />
              <span className="truncate">{p.name}</span>
              {p.shields > 0 && <Shield size={12} className="text-purple" />}
              <span className="qr-num ml-auto text-ink-dim">{p.score}</span>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

// ------------------------------------------------------------------ bank

function BankTab({ st, reload }: { st: QuizStateDto; reload: () => void }) {
  const { t } = useTranslation();
  const act = useAction();
  const [report, setReport] = useState<QuizBankImportDto['result'] | null>(null);
  const b = st.bank;
  return (
    <div className="grid gap-5">
      <Panel title={t('quiz.bankTitle')} subtitle={t('quiz.bankPrivacy')}>
        {b.bank ? (
          <div className="grid gap-1 text-[13px]">
            <div>
              <span className="font-semibold">{b.bank.title}</span>{' '}
              <span className="text-ink-dim">
                v{b.bank.version} · {dateTime(b.bank.importedAt)}
              </span>
            </div>
            <div className="text-ink-dim">
              {t('quiz.bankLine', { active: b.active, unused: b.unused })}
            </div>
            <div className="flex flex-wrap gap-3 text-ink-dim">
              {Object.entries(b.perLevel).map(([lvl, n]) => (
                <span key={lvl}>
                  {t(`quiz.level.${lvl}`, { defaultValue: lvl })}:{' '}
                  <span className="qr-num">{n}</span>
                </span>
              ))}
            </div>
          </div>
        ) : (
          <Empty>{t('quiz.noBank')}</Empty>
        )}
        <button
          type="button"
          className="qr-btn qr-btn-primary mt-4"
          onClick={async () => {
            const r = await act<QuizBankImportDto>('quiz.importBank', {});
            if (r && !r.cancelled) setReport(r.result ?? null);
            reload();
          }}
        >
          <FileUp size={16} /> {t('quiz.importBank')}
        </button>
      </Panel>
      {report && (
        <Panel title={t(report.ok ? 'quiz.importOk' : 'quiz.importRefused')}>
          {report.ok && (
            <p className="text-[13px] text-ink-dim">
              {t('quiz.importCounts', {
                added: report.added,
                updated: report.updated,
                unchanged: report.unchanged,
                deactivated: report.deactivated,
              })}
            </p>
          )}
          {[...report.errors, ...report.warnings].length > 0 && (
            <ul className="mt-2 grid max-h-64 gap-1 overflow-auto text-[12.5px]">
              {report.errors.map((e, i) => (
                <li key={`e${i}`} className="text-crit">
                  {e.questionId ? `${e.questionId}: ` : ''}
                  {e.message}
                </li>
              ))}
              {report.warnings.map((w, i) => (
                <li key={`w${i}`} className="text-warn">
                  {w.questionId ? `${w.questionId}: ` : ''}
                  {w.message}
                </li>
              ))}
            </ul>
          )}
        </Panel>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ results import

function ResultsTab({ st }: { st: QuizStateDto }) {
  const { t } = useTranslation();
  const act = useAction();
  const [kind, setKind] = useState<'json' | 'csv'>('json');
  const [quizId, setQuizId] = useState('');
  const [completed, setCompleted] = useState('');
  const [preview, setPreview] = useState<QuizResultsPreviewDto | null>(null);
  return (
    <div className="grid gap-5">
      <Panel title={t('quiz.resultsTitle')} subtitle={t('quiz.resultsHelp')}>
        <div className="flex flex-wrap items-end gap-3 text-[13px]">
          <label>
            {t('quiz.resultsKind')}
            <select
              className="qr-input mt-1"
              value={kind}
              onChange={(e) => setKind(e.target.value as 'json' | 'csv')}
            >
              <option value="json">JSON</option>
              <option value="csv">CSV</option>
            </select>
          </label>
          {kind === 'csv' && (
            <>
              <label>
                {t('quiz.resultsQuizId')}
                <input
                  className="qr-input mt-1"
                  value={quizId}
                  maxLength={80}
                  onChange={(e) => setQuizId(e.target.value)}
                />
              </label>
              <label>
                {t('quiz.resultsCompleted')}
                <input
                  className="qr-input mt-1"
                  type="datetime-local"
                  value={completed}
                  onChange={(e) => setCompleted(e.target.value)}
                />
              </label>
            </>
          )}
          <button
            type="button"
            className="qr-btn"
            onClick={async () =>
              setPreview(
                await act<QuizResultsPreviewDto | null>('quiz.importResults', {
                  kind,
                  ...(kind === 'csv' ? { quizId, completedLocal: completed } : {}),
                }),
              )
            }
          >
            <FileUp size={14} /> {t('quiz.resultsPick')}
          </button>
        </div>
      </Panel>
      {preview && (
        <Panel
          title={t('quiz.previewTitle', { id: preview.quizId })}
          subtitle={dateTime(preview.completedAt)}
        >
          <table className="w-full text-[13px]">
            <thead className="text-left text-ink-dim">
              <tr>
                <th>#</th>
                <th>{t('quiz.colPilot')}</th>
                <th>{t('quiz.colScore')}</th>
                <th>{t('quiz.colTickets')}</th>
                <th>{t('quiz.colProblem')}</th>
              </tr>
            </thead>
            <tbody>
              {preview.rows.map((r, i) => (
                <tr key={i} className={r.problem ? 'text-crit' : ''}>
                  <td className="qr-num">{r.position}</td>
                  <td>{r.username}</td>
                  <td className="qr-num">{r.score}</td>
                  <td className="qr-num">{r.tickets}</td>
                  <td>
                    {r.problem ? t(`quiz.problem.${r.problem}`, { defaultValue: r.problem }) : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="mt-4 flex items-center gap-3">
            <button
              type="button"
              className="qr-btn qr-btn-primary"
              disabled={!preview.ok || (st.mode !== 'demo' && !st.openSeason)}
              onClick={async () => {
                const r = await act('quiz.confirmResults', {});
                if (r) setPreview(null);
              }}
            >
              <Trophy size={16} /> {t('quiz.resultsConfirm')}
            </button>
            {!preview.ok && (
              <span className="text-[12px] text-crit">
                {[
                  t('quiz.previewFix'),
                  ...preview.problems.map((p) => t(`quiz.problem.${p}`, { defaultValue: p })),
                ].join(' · ')}
              </span>
            )}
            {preview.ok && st.mode !== 'demo' && !st.openSeason && (
              <span className="text-[12px] text-warn">{t('quiz.noSeason')}</span>
            )}
          </div>
        </Panel>
      )}
    </div>
  );
}
