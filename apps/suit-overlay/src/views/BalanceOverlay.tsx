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
    live: 'EN VIVO',
  },
  en: {
    title: 'QUANTUM ECONOMY',
    qc: 'QUANTUM CREDITS',
    tickets: 'TICKETS',
    wallets: 'PILOTS',
    demo: 'DEMO',
    live: 'LIVE',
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

  const isDemo = snapshot.environment === 'demo' || params.demo;

  return (
    <aside className="ov-card ov-balance" aria-label={copy.title}>
      <header className="ov-card-head">
        <span className="ov-title ov-title-live">
          <span className={`ov-live-dot${isDemo ? ' is-demo' : ''}`} aria-hidden />
          {copy.title}
        </span>
        <span className={isDemo ? 'ov-chip-demo' : 'ov-chip-live'}>
          {isDemo ? copy.demo : copy.live}
        </span>
      </header>
      <div className="ov-balance-grid">
        <div className="ov-metric ov-accent-cyan">
          <div className="ov-metric-top">
            <span className="ov-metric-label">{copy.qc}</span>
            <span className="ov-metric-tag ov-num">QC</span>
          </div>
          <strong className="ov-num">{fmt.format(snapshot.qc)}</strong>
        </div>
        <div className="ov-metric ov-accent-amber">
          <div className="ov-metric-top">
            <span className="ov-metric-label">{copy.tickets}</span>
            <span className="ov-metric-tag ov-num">TKT</span>
          </div>
          <strong className="ov-num">{fmt.format(snapshot.tickets)}</strong>
        </div>
        <div className="ov-metric ov-accent-violet">
          <div className="ov-metric-top">
            <span className="ov-metric-label">{copy.wallets}</span>
            <span className="ov-metric-tag ov-num">FLOTA</span>
          </div>
          <strong className="ov-num">{fmt.format(snapshot.wallets)}</strong>
        </div>
      </div>
    </aside>
  );
}
