/** Original QUANTUM RACE mark: a ship chevron crossing a quantum ring. */
export function Logo({ size = 32 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" aria-hidden="true">
      <defs>
        <linearGradient id="qr-logo-g" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#00D9FF" />
          <stop offset="1" stopColor="#8B5CF6" />
        </linearGradient>
      </defs>
      <circle
        cx="24"
        cy="24"
        r="19"
        fill="none"
        stroke="url(#qr-logo-g)"
        strokeWidth="2.5"
        opacity="0.9"
      />
      <ellipse
        cx="24"
        cy="24"
        rx="22"
        ry="8"
        fill="none"
        stroke="#00D9FF"
        strokeWidth="1.2"
        opacity="0.45"
        transform="rotate(-28 24 24)"
      />
      <path d="M24 9 L33 33 L24 28 L15 33 Z" fill="url(#qr-logo-g)" />
      <circle cx="24" cy="36" r="2" fill="#FFAA00" />
    </svg>
  );
}
