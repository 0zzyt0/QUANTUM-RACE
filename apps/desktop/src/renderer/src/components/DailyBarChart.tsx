import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { compact, num, shortDay } from '../lib/format';

interface Point {
  day: string;
  qp: number;
}

const W = 640;
const H = 200;
const PAD = { top: 16, right: 8, bottom: 26, left: 56 };

function niceMax(v: number): number {
  if (v <= 0) return 10;
  const mag = 10 ** Math.floor(Math.log10(v));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * mag >= v) return m * mag;
  return 10 * mag;
}

/**
 * Single-series bar chart (one hue, so no legend — the panel title names it).
 * Per-bar hover/focus tooltip, 4px rounded data-ends on the baseline, recessive
 * grid, and a table view so no value depends on hovering.
 */
export function DailyBarChart({
  data,
  unit = 'QP',
  label,
}: {
  data: Point[];
  /** Unit shown next to each value (QR-049: also used for tickets). */
  unit?: string;
  /** Accessible name of the chart; defaults to the giveaway-QP chart title. */
  label?: string;
}) {
  const { t } = useTranslation();
  const [hover, setHover] = useState<number | null>(null);
  const [asTable, setAsTable] = useState(false);

  const max = useMemo(() => niceMax(Math.max(0, ...data.map((d) => d.qp))), [data]);
  const innerW = W - PAD.left - PAD.right;
  const innerH = H - PAD.top - PAD.bottom;
  const slot = innerW / Math.max(1, data.length);
  const barW = Math.max(4, slot - 6); // ≥2px surface gap each side
  const y = (v: number) => PAD.top + innerH - (v / max) * innerH;
  const ticks = [0, max / 2, max];

  if (asTable) {
    return (
      <div>
        <table className="qr-table">
          <thead>
            <tr>
              <th>{t('audit.col.at')}</th>
              <th className="text-right">QP</th>
            </tr>
          </thead>
          <tbody>
            {data.map((d) => (
              <tr key={d.day}>
                <td>{shortDay(d.day)}</td>
                <td className="qr-num text-right">{num(d.qp)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <button
          type="button"
          className="mt-3 text-[12px] text-cyan underline"
          onClick={() => setAsTable(false)}
        >
          ←
        </button>
      </div>
    );
  }

  const h = hover !== null ? data[hover] : undefined;

  return (
    <div className="relative">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="w-full"
        role="img"
        aria-label={label ?? t('dashboard.chartTitle')}
      >
        {ticks.map((v) => (
          <g key={v}>
            <line
              x1={PAD.left}
              x2={W - PAD.right}
              y1={y(v)}
              y2={y(v)}
              stroke="#E8F4FF"
              strokeOpacity={v === 0 ? 0.25 : 0.07}
            />
            <text
              x={PAD.left - 8}
              y={y(v) + 4}
              textAnchor="end"
              fontSize="10"
              fill="#8BA3BD"
              className="qr-num"
            >
              {compact(v)}
            </text>
          </g>
        ))}
        {data.map((d, i) => {
          const x = PAD.left + i * slot + (slot - barW) / 2;
          const top = y(d.qp);
          const hgt = Math.max(0, PAD.top + innerH - top);
          const r = Math.min(4, barW / 2, hgt);
          const base = PAD.top + innerH;
          const path =
            hgt <= 0
              ? ''
              : `M${x},${base} V${top + r} Q${x},${top} ${x + r},${top} H${x + barW - r} Q${x + barW},${top} ${x + barW},${top + r} V${base} Z`;
          const active = hover === i;
          return (
            <g key={d.day}>
              {path && (
                <path
                  d={path}
                  fill="#00D9FF"
                  fillOpacity={hover === null || active ? 0.85 : 0.35}
                />
              )}
              {(i === 0 || i === data.length - 1 || i % 3 === 0) && (
                <text x={x + barW / 2} y={H - 8} textAnchor="middle" fontSize="10" fill="#8BA3BD">
                  {shortDay(d.day)}
                </text>
              )}
              {/* Hit target: the whole column, larger than the painted bar. */}
              <rect
                x={PAD.left + i * slot}
                y={PAD.top}
                width={slot}
                height={innerH}
                fill="transparent"
                tabIndex={0}
                aria-label={`${shortDay(d.day)}: ${num(d.qp)} ${unit}`}
                onPointerEnter={() => setHover(i)}
                onPointerLeave={() => setHover(null)}
                onFocus={() => setHover(i)}
                onBlur={() => setHover(null)}
              />
            </g>
          );
        })}
      </svg>
      {h && hover !== null && (
        <div
          className="qr-panel pointer-events-none absolute -translate-x-1/2 px-3 py-2 text-[12px]"
          style={{ left: `${((PAD.left + hover * slot + slot / 2) / W) * 100}%`, top: 0 }}
        >
          <div className="qr-num text-[14px] font-semibold text-ink">
            {num(h.qp)} {unit}
          </div>
          <div className="text-ink-dim">{shortDay(h.day)}</div>
        </div>
      )}
      <button
        type="button"
        className="mt-1 text-[11.5px] text-ink-faint underline hover:text-cyan"
        onClick={() => setAsTable(true)}
      >
        {t('dashboard.chartTable')}
      </button>
    </div>
  );
}
