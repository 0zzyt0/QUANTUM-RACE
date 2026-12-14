import { useSuitOverlay } from '../connection';
import type { SuitOverlayParams } from '../params';
import type { BalancePayload } from '../protocol';

const DEMO_BALANCE: BalancePayload = {
  qc: 63800,
  tickets: 14,
  wallets: 18,
  environment: 'demo',
};

const COPY = {
  es: {
    title: 'ECONOMÍA CUÁNTICA',
    qc: 'QUANTUM CREDITS',
    tickets: 'TICKETS',
    wallets: 'PILOTOS',
    demo: 'DEMO',
  },
  en: {
    title: 'QUANTUM ECONOMY',
    qc: 'QUANTUM CREDITS',
    tickets: 'TICKETS',
    wallets: 'PILOTS',
    demo: 'DEMO',
  },
} as const;

export function BalanceOverlay({ params }: { params: SuitOverlayParams }) {
  const copy = COPY[params.lang];
  const fmt = new Intl.NumberFormat(params.lang === 'en' ? 'en-US' : 'es-ES');
  const { snapshot } = useSuitOverlay<BalancePayload>('balance', params.token, {
    demoFallback: params.demo ? DEMO_BALANCE : undefined,
    enabled: !params.demo,
  });

  if (!snapshot) return null;

  return (
    <aside className="ov-card ov-balance" aria-label={copy.title}>
      <header className="ov-card-head">
        <span className="ov-title">{copy.title}</span>
        {snapshot.environment === 'demo' && <span className="ov-chip-demo">{copy.demo}</span>}
      </header>
      <div className="ov-balance-grid">
        <div className="ov-metric ov-accent-cyan">
          <span className="ov-metric-label">{copy.qc}</span>
          <strong className="ov-num">{fmt.format(snapshot.qc)}</strong>
        </div>
        <div className="ov-metric ov-accent-amber">
          <span className="ov-metric-label">{copy.tickets}</span>
          <strong className="ov-num">{fmt.format(snapshot.tickets)}</strong>
        </div>
        <div className="ov-metric ov-accent-violet">
          <span className="ov-metric-label">{copy.wallets}</span>
          <strong className="ov-num">{fmt.format(snapshot.wallets)}</strong>
        </div>
      </div>
    </aside>
  );
}
