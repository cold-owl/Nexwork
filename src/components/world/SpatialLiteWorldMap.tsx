import { useState } from 'react';
import { useWorld } from '../../app/WorldContext';
import { WORLD_DISTRICTS, getDistrictById, getUniqueWorldEdges, type WorldDistrictId } from '../../lib/spatialWorld';

/**
 * Accessible interactive SVG architectural world atlas used automatically when
 * the user selects Lite rendering mode or when WebGL is unavailable/lost.
 */
export function SpatialLiteWorldMap() {
  const { activeDistrict, recentDistricts, flyToDistrict } = useWorld();
  const [focusedId, setFocusedId] = useState<WorldDistrictId>(activeDistrict);
  const edges = getUniqueWorldEdges();

  const tx = (x: number) => 500 + x * 10.2;
  const ty = (z: number) => 320 + z * 8.4;

  const preview = getDistrictById(focusedId);

  return (
    <div className="absolute inset-0 bg-canvas draft-grid flex flex-col items-center justify-center overflow-hidden">
      <svg
        viewBox="0 0 1000 640"
        className="w-full h-full max-w-[1400px] max-h-[900px]"
        role="group"
        aria-label="Draftwork interactive atlas map"
      >
        {/* Concentric compass rings */}
        <circle cx="500" cy="320" r="130" fill="none" stroke="var(--border)" strokeWidth="1" />
        <circle cx="500" cy="320" r="260" fill="none" stroke="var(--border)" strokeWidth="1" strokeDasharray="4 6" />
        <circle cx="500" cy="320" r="380" fill="none" stroke="var(--border)" strokeWidth="1" opacity="0.55" />

        {/* Causeway connections (highlight edges linked to active district) */}
        {edges.map(({ from, to }) => {
          const connected = from.id === activeDistrict || to.id === activeDistrict;
          return (
            <line
              key={`${from.id}-${to.id}`}
              x1={tx(from.position.x)}
              y1={ty(from.position.z)}
              x2={tx(to.position.x)}
              y2={ty(to.position.z)}
              stroke="var(--accent)"
              strokeOpacity={connected ? 0.72 : 0.25}
              strokeWidth={connected ? 2.2 : 1.3}
            />
          );
        })}

        {/* District architectural markers (full keyboard + pointer support) */}
        {WORLD_DISTRICTS.map((d) => {
          const cx = tx(d.position.x);
          const cy = ty(d.position.z);
          const active = d.id === activeDistrict;
          const isFocused = d.id === focusedId;
          const isRecent = recentDistricts.includes(d.id);
          return (
            <g
              key={d.id}
              onClick={() => flyToDistrict(d.id)}
              onMouseEnter={() => setFocusedId(d.id)}
              onFocus={() => setFocusedId(d.id)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  flyToDistrict(d.id);
                }
              }}
              className="cursor-pointer focus:outline-none"
              role="button"
              tabIndex={0}
              aria-label={`Open ${d.label} — ${d.purpose}`}
            >
              {/* Invisible generous hit area for comfortable mobile tapping */}
              <circle cx={cx} cy={cy} r={30} fill="transparent" />
              {isFocused && !active ? (
                <circle
                  cx={cx}
                  cy={cy}
                  r={22}
                  fill="none"
                  stroke="var(--accent)"
                  strokeWidth="1.5"
                  strokeDasharray="3 3"
                />
              ) : null}
              <circle
                cx={cx}
                cy={cy}
                r={active ? 22 : 15}
                fill={active ? 'var(--accent-soft)' : 'var(--surface)'}
                stroke={active ? 'var(--accent)' : isRecent ? 'var(--accent)' : 'var(--border-strong)'}
                strokeOpacity={active ? 1 : isRecent ? 0.65 : 1}
                strokeWidth={active ? 2.2 : 1.4}
              />
              <circle
                cx={cx}
                cy={cy}
                r={active ? 5 : 3.2}
                fill={active || isRecent ? 'var(--accent)' : 'var(--text-secondary)'}
              />
              <text
                x={cx}
                y={cy + (active ? 40 : 32)}
                textAnchor="middle"
                fill={active ? 'var(--text)' : 'var(--text-secondary)'}
                fontSize={active ? 13.5 : 11.5}
                fontFamily="Manrope, system-ui, sans-serif"
                fontWeight={active ? 600 : 500}
                letterSpacing="0.02em"
              >
                {d.shortLabel}
              </text>
            </g>
          );
        })}
      </svg>

      {/* Lightweight Lite-Mode Focus Readout */}
      <div className="pointer-events-none hidden sm:flex fixed top-[62px] left-7 z-10 px-3 py-1.5 border border-line bg-surface/92 items-center gap-2 text-xs">
        <span className="font-medium text-ink">{preview.label}</span>
        <span className="text-ink-muted">— {preview.purpose}</span>
      </div>
    </div>
  );
}
