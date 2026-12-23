import type { DataHackTone, DiskSector } from './datahackOsModels';
import type { OverlayLang } from './viewHelpers';

export interface DataHackDiskVaultProps {
  sectors: readonly DiskSector[];
  progressPct: number;
  tone: DataHackTone;
  unlocked: boolean;
  noWinner: boolean;
  prizeLabel?: string;
  mountPath: string;
  encryptionSpec: string;
  hashRateLabel: string;
  diskStateLabel: string;
  lang: OverlayLang;
}

const RING_RADIUS = 56;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

/**
 * Animated Quantum Prize Disk Vault for DataHack (`SQP-065`).
 * Visualizes the encrypted storage drive holding the viewers' prize and cracks
 * its 24 sectors in sync with public decryption progress.
 */
export function DataHackDiskVault({
  sectors,
  progressPct,
  tone,
  unlocked,
  noWinner,
  prizeLabel,
  mountPath,
  encryptionSpec,
  hashRateLabel,
  diskStateLabel,
  lang,
}: DataHackDiskVaultProps) {
  const effectivePct = unlocked ? 100 : noWinner ? 0 : Math.max(0, Math.min(100, progressPct));
  const dashOffset = RING_CIRCUMFERENCE * (1 - effectivePct / 100);
  const crackedCount = sectors.filter((s) => s.state === 'cracked').length;

  return (
    <aside className={`ov-qos-pane ov-qos-disk-pane is-${tone}`}>
      <div className="ov-qos-pane-head ov-num">
        <span className="ov-qos-pane-title">
          {lang === 'en' ? 'PRIZE DRIVE // VAULT-01' : 'DISCO PREMIO // BÓVEDA-01'}
        </span>
        <span className="ov-qos-badge">{encryptionSpec}</span>
      </div>

      <div className="ov-qos-disk-stage">
        <svg
          className={`ov-qos-disk-svg is-${tone}`}
          viewBox="0 0 160 160"
          role="img"
          aria-label={diskStateLabel}
        >
          <defs>
            <linearGradient id="qos-ring-grad" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop
                offset="0%"
                stopColor={unlocked ? '#10b981' : noWinner ? '#f43f5e' : '#00e0ff'}
              />
              <stop
                offset="100%"
                stopColor={unlocked ? '#facc15' : noWinner ? '#fb7185' : '#f43f5e'}
              />
            </linearGradient>
            <radialGradient id="qos-core-glow" cx="50%" cy="50%" r="50%">
              <stop
                offset="0%"
                stopColor={unlocked ? '#34d399' : noWinner ? '#f43f5e' : '#38bdf8'}
                stopOpacity="0.34"
              />
              <stop offset="100%" stopColor="#040912" stopOpacity="0" />
            </radialGradient>
          </defs>

          <circle cx="80" cy="80" r="74" fill="url(#qos-core-glow)" />

          {/* Outer rotating cipher ticks */}
          <g className="ov-qos-disk-rotor">
            <circle
              cx="80"
              cy="80"
              r="70"
              fill="none"
              stroke="currentColor"
              strokeOpacity="0.22"
              strokeWidth="1.5"
              strokeDasharray="6 6"
            />
            <circle
              cx="80"
              cy="80"
              r="44"
              fill="none"
              stroke="currentColor"
              strokeOpacity="0.28"
              strokeWidth="1.2"
              strokeDasharray="12 5 3 5"
            />
          </g>

          {/* Counter-rotating quantum platter */}
          <g className="ov-qos-disk-platter">
            <circle
              cx="80"
              cy="80"
              r="34"
              fill="rgb(4 12 24 / 0.85)"
              stroke="currentColor"
              strokeOpacity="0.45"
              strokeWidth="1.5"
            />
            <path
              d="M80 46 L80 54 M80 106 L80 114 M46 80 L54 80 M106 80 L114 80"
              stroke="currentColor"
              strokeOpacity="0.55"
              strokeWidth="1.8"
              strokeLinecap="round"
            />
          </g>

          {/* Progress ring */}
          <circle
            cx="80"
            cy="80"
            r={RING_RADIUS}
            fill="none"
            stroke="rgb(148 163 184 / 0.16)"
            strokeWidth="6"
          />
          <circle
            className="ov-qos-disk-progress"
            cx="80"
            cy="80"
            r={RING_RADIUS}
            fill="none"
            stroke="url(#qos-ring-grad)"
            strokeWidth="6"
            strokeLinecap="round"
            strokeDasharray={RING_CIRCUMFERENCE}
            strokeDashoffset={dashOffset}
            transform="rotate(-90 80 80)"
          />

          {/* Laser read/write actuator arm */}
          <g className="ov-qos-disk-arm">
            <line
              x1="138"
              y1="132"
              x2="97"
              y2="93"
              stroke="#38bdf8"
              strokeWidth="2.5"
              strokeLinecap="round"
            />
            <circle cx="138" cy="132" r="5" fill="#0f172a" stroke="#38bdf8" strokeWidth="2" />
            <circle cx="96" cy="92" r="3" fill={unlocked ? '#facc15' : '#ff3b5c'} />
          </g>

          {/* Central Vault Lock / Unlocked Icon */}
          <g className="ov-qos-disk-lock">
            {unlocked ? (
              <path
                d="M72 74 V68 A8 8 0 0 1 88 66"
                fill="none"
                stroke="#facc15"
                strokeWidth="2.6"
                strokeLinecap="round"
              />
            ) : (
              <path
                d="M72 75 V69 A8 8 0 0 1 88 69 V75"
                fill="none"
                stroke={noWinner ? '#fb7185' : '#e2e8f0'}
                strokeWidth="2.6"
                strokeLinecap="round"
              />
            )}
            <rect
              x="68"
              y="75"
              width="24"
              height="18"
              rx="3"
              fill={unlocked ? 'rgb(16 185 129 / 0.28)' : 'rgb(15 23 42 / 0.92)'}
              stroke={unlocked ? '#34d399' : noWinner ? '#f43f5e' : '#38bdf8'}
              strokeWidth="2"
            />
            <circle
              cx="80"
              cy="84"
              r="2.6"
              fill={unlocked ? '#facc15' : noWinner ? '#f43f5e' : '#38bdf8'}
            />
          </g>
        </svg>

        <div className="ov-qos-disk-readout ov-num">
          <strong className="ov-qos-disk-pct">{effectivePct}%</strong>
          <span className="ov-qos-disk-rate">{hashRateLabel}</span>
        </div>
      </div>

      <div className={`ov-qos-prize-cartridge ov-num is-${tone}`}>
        <span className="ov-qos-cartridge-label">
          {unlocked
            ? lang === 'en'
              ? 'EXTRACTED PRIZE'
              : 'PREMIO LIBERADO'
            : lang === 'en'
              ? 'ENCRYPTED PRIZE PAYLOAD'
              : 'PREMIO EN EL DISCO'}
        </span>
        <strong className="ov-qos-cartridge-value">
          {noWinner
            ? lang === 'en'
              ? 'SEALED · 0 PAYOUT'
              : 'SELLADO · 0 PREMIO'
            : prizeLabel || (lang === 'en' ? 'CLASSIFIED REWARD' : 'PREMIO CLASIFICADO')}
        </strong>
      </div>

      <div className="ov-qos-sector-block">
        <div className="ov-qos-sector-meta ov-num">
          <span>{lang === 'en' ? 'SECTORS' : 'SECTORES'}</span>
          <span>
            {crackedCount}/{sectors.length}
          </span>
        </div>
        <div className="ov-qos-sector-grid ov-num" aria-hidden>
          {sectors.map((sec) => (
            <span key={sec.index} className={`ov-qos-sector is-${sec.state}`}>
              {sec.hexId}
            </span>
          ))}
        </div>
      </div>

      <div className="ov-qos-mount-line ov-num">{mountPath}</div>
    </aside>
  );
}
