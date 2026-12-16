interface AngleDialProps {
  angleDeg: number;
  size?: number;
  accentColor?: string;
}

/** Compact circular gauge displaying current rotation angle in degrees. */
export function AngleDial({
  angleDeg,
  size = 28,
  accentColor = '#38bdf8',
}: AngleDialProps) {
  const cx = size / 2;
  const cy = size / 2;
  const r = size / 2 - 3;
  const rad = ((angleDeg - 90) * Math.PI) / 180;
  const x2 = cx + Math.cos(rad) * r;
  const y2 = cy + Math.sin(rad) * r;

  return (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${size} ${size}`}
      className="shrink-0"
      aria-hidden="true"
    >
      <circle
        cx={cx}
        cy={cy}
        r={r}
        fill="#020617"
        stroke="#334155"
        strokeWidth={1.5}
      />
      <line
        x1={cx}
        y1={2.5}
        x2={cx}
        y2={5.5}
        stroke="#64748b"
        strokeWidth={1.2}
      />
      <line
        x1={cx}
        y1={cy}
        x2={x2}
        y2={y2}
        stroke={accentColor}
        strokeWidth={2}
        strokeLinecap="round"
      />
      <circle cx={cx} cy={cy} r={2} fill={accentColor} />
    </svg>
  );
}
