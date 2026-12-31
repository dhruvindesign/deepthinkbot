import { useMemo } from 'react';

interface LogoProps {
  className?: string;
  size?: number;
}

export function Logo({ className = 'logo-svg', size }: LogoProps) {
  const rays = useMemo(() => {
    const count = 24;
    const cx = 26;
    const cy = 26;
    const rIn = 10.4;
    const rOut = 22.6;
    const lines: Array<{ x1: string; y1: string; x2: string; y2: string; key: number }> = [];
    for (let i = 0; i < count; i++) {
      const angle = -Math.PI / 2 + (i * Math.PI * 2) / count;
      lines.push({
        key: i,
        x1: (cx + Math.cos(angle) * rIn).toFixed(3),
        y1: (cy + Math.sin(angle) * rIn).toFixed(3),
        x2: (cx + Math.cos(angle) * rOut).toFixed(3),
        y2: (cy + Math.sin(angle) * rOut).toFixed(3),
      });
    }
    return lines;
  }, []);

  return (
    <svg
      className={className}
      width={size}
      height={size}
      viewBox="0 0 52 52"
      fill="none"
      aria-hidden="true"
    >
      <g className="rays" stroke="#f4f4f4" strokeWidth="1.4" strokeLinecap="round">
        {rays.map((l) => (
          <line key={l.key} x1={l.x1} y1={l.y1} x2={l.x2} y2={l.y2} />
        ))}
      </g>
      <circle cx="26" cy="26" r="7.4" fill="#fbfbfb" />
    </svg>
  );
}
