import { useState } from 'react';
import type { SeriesPoint } from '../../lib/walletDashboard';

interface WalletSvgChartProps {
  points: readonly SeriesPoint[];
  unit: string;
  strokeColorVar?: string;
  height?: number;
  ariaLabel: string;
  emptyLabel?: string;
}

export function WalletSvgChart({
  points,
  unit,
  strokeColorVar = 'var(--accent)',
  height = 148,
  ariaLabel,
  emptyLabel = 'No verified history yet to chart.',
}: WalletSvgChartProps) {
  const [hoverIndex, setHoverIndex] = useState<number | null>(null);

  if (points.length === 0) {
    return (
      <div
        className="flex items-center justify-center rounded-md border border-line bg-canvas-subtle px-4 text-xs text-ink-muted"
        style={{ height }}
      >
        {emptyLabel}
      </div>
    );
  }

  const width = 560;
  const padX = 16;
  const padTop = 16;
  const padBottom = 28;
  const innerW = width - padX * 2;
  const innerH = height - padTop - padBottom;

  const minVal = Math.min(0, ...points.map((p) => p.value));
  const maxVal = Math.max(1, ...points.map((p) => p.value));
  const range = Math.max(1, maxVal - minVal);

  const coords = points.map((p, idx) => {
    const x =
      points.length === 1
        ? padX + innerW / 2
        : padX + (idx / (points.length - 1)) * innerW;
    const y = padTop + innerH - ((p.value - minVal) / range) * innerH;
    return { x, y, point: p };
  });

  const linePath = coords
    .map((c, idx) => `${idx === 0 ? 'M' : 'L'} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`)
    .join(' ');
  const baselineY = padTop + innerH;
  const areaPath =
    coords.length > 1
      ? `${linePath} L ${coords[coords.length - 1].x.toFixed(1)} ${baselineY.toFixed(1)} L ${coords[0].x.toFixed(1)} ${baselineY.toFixed(1)} Z`
      : '';

  const active = hoverIndex !== null ? coords[hoverIndex] : coords[coords.length - 1];
  const gradientId = `wg-${ariaLabel.replace(/[^a-zA-Z0-9]/g, '').slice(0, 16)}`;

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between text-xs">
        <span className="text-ink-muted">{active.point.label}</span>
        <span className="font-mono font-medium text-ink tabular-nums">
          {active.point.value.toLocaleString()} {unit}
        </span>
      </div>
      <div className="w-full overflow-hidden rounded-md border border-line bg-canvas-subtle">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="block w-full"
          style={{ height }}
          role="img"
          aria-label={ariaLabel}
          onMouseLeave={() => setHoverIndex(null)}
        >
          <defs>
            <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={strokeColorVar} stopOpacity="0.22" />
              <stop offset="100%" stopColor={strokeColorVar} stopOpacity="0.01" />
            </linearGradient>
          </defs>

          {[0, 0.5, 1].map((ratio) => {
            const gy = padTop + innerH * ratio;
            return (
              <line
                key={ratio}
                x1={padX}
                x2={width - padX}
                y1={gy}
                y2={gy}
                stroke="var(--border)"
                strokeWidth="1"
              />
            );
          })}

          {areaPath ? <path d={areaPath} fill={`url(#${gradientId})`} /> : null}
          {coords.length > 1 ? (
            <path
              d={linePath}
              fill="none"
              stroke={strokeColorVar}
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          ) : null}

          {coords.map((c, idx) => {
            const isActive = active === c;
            return (
              <g key={`${c.point.date}-${idx}`}>
                <circle
                  cx={c.x}
                  cy={c.y}
                  r={isActive ? 4.5 : 2.5}
                  fill={isActive ? strokeColorVar : 'var(--surface)'}
                  stroke={strokeColorVar}
                  strokeWidth="1.5"
                />
                <circle
                  cx={c.x}
                  cy={c.y}
                  r={14}
                  fill="transparent"
                  className="cursor-pointer"
                  onMouseEnter={() => setHoverIndex(idx)}
                  onFocus={() => setHoverIndex(idx)}
                  tabIndex={0}
                  aria-label={`${c.point.label}: ${c.point.value.toLocaleString()} ${unit}`}
                />
              </g>
            );
          })}

          <text
            x={padX}
            y={height - 8}
            fill="var(--text-muted)"
            fontSize="10"
            fontFamily="var(--font-mono)"
          >
            {points[0].label}
          </text>
          {points.length > 1 ? (
            <text
              x={width - padX}
              y={height - 8}
              textAnchor="end"
              fill="var(--text-muted)"
              fontSize="10"
              fontFamily="var(--font-mono)"
            >
              {points[points.length - 1].label}
            </text>
          ) : null}
        </svg>
      </div>
    </div>
  );
}
