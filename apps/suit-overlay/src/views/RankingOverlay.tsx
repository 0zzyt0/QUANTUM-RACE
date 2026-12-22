import { useSuitOverlay } from '../connection';
import type { SuitOverlayParams } from '../params';
import type { RankingPayload } from '../protocol';

const DEMO_RANKING: RankingPayload = {
  board: 'qc',
  entries: [
    { rank: 1, displayName: 'CmdrVega', qc: 18400, tickets: 6 },
    { rank: 2, displayName: 'NovaPilot', qc: 15200, tickets: 5 },
    { rank: 3, displayName: 'OrionDrift', qc: 12950, tickets: 4 },
    { rank: 4, displayName: 'LyraKestrel', qc: 9800, tickets: 3 },
    { rank: 5, displayName: 'Solarix', qc: 7450, tickets: 2 },
  ],
};

const COPY = {
  es: { title: 'CLASIFICACIÓN · F1 TELEMETRÍA', unit: 'QC', tickets: 'TKT' },
  en: { title: 'STANDINGS · F1 TELEMETRY', unit: 'QC', tickets: 'TKT' },
} as const;

/** F1-style standings tower overlay for `!ranking` (ADR-0023 §8). */
export function RankingOverlay({ params }: { params: SuitOverlayParams }) {
  const copy = COPY[params.lang];
  const fmt = new Intl.NumberFormat(params.lang === 'en' ? 'en-US' : 'es-ES');
  const { snapshot } = useSuitOverlay<RankingPayload>('ranking', params.token, {
    demoFallback: params.demo ? DEMO_RANKING : undefined,
    enabled: !params.demo,
  });

  if (!snapshot || snapshot.entries.length === 0) return null;

  const visible = snapshot.entries.slice(0, 10);
  const byTickets = snapshot.board === 'tickets';
  const leaderScore = Math.max(
    1,
    ...visible.map((e) => (byTickets ? Math.max(0, e.tickets ?? 0) : Math.max(0, e.qc))),
  );

  return (
    <section className="ov-card ov-ranking" aria-label={snapshot.title ?? copy.title}>
      <header className="ov-card-head">
        <span className="ov-title ov-title-live">
          <span className="ov-live-dot" aria-hidden />
          {snapshot.title ?? copy.title}
        </span>
        <div className="ov-ranking-head-meta">
          <span className="ov-chip-board ov-num">{byTickets ? copy.tickets : copy.unit}</span>
          <span className="ov-num ov-subtle">TOP {visible.length}</span>
        </div>
      </header>
      <ol className="ov-f1-list">
        {visible.map((entry) => {
          const score = byTickets ? Math.max(0, entry.tickets ?? 0) : Math.max(0, entry.qc);
          const ratioPct = Math.max(6, Math.min(100, Math.round((score / leaderScore) * 100)));
          return (
            <li
              key={`${entry.rank}-${entry.displayName}`}
              className={`ov-f1-row${entry.rank <= 3 ? ` is-p${entry.rank}` : ''}`}
            >
              <span className="ov-f1-bar" style={{ width: `${ratioPct}%` }} aria-hidden />
              <span className={`ov-f1-pos ov-num${entry.rank <= 3 ? ` is-p${entry.rank}` : ''}`}>
                P{entry.rank}
              </span>
              <span className="ov-f1-name">{entry.displayName}</span>
              <span className="ov-f1-qc ov-num">
                {fmt.format(entry.qc)} <small>{copy.unit}</small>
              </span>
              {typeof entry.tickets === 'number' && (
                <span className="ov-f1-tkt ov-num">
                  {entry.tickets} <small>{copy.tickets}</small>
                </span>
              )}
            </li>
          );
        })}
      </ol>
    </section>
  );
}
