import { useState } from 'react';
import { useTheme } from '../../app/ThemeContext';
import { useWorld } from '../../app/WorldContext';
import { WORLD_DISTRICTS, getDistrictById, getUniqueWorldEdges, type WorldDistrictId } from '../../lib/spatialWorld';

/**
 * Accessible interactive SVG world atlas used automatically when
 * the user selects Lite rendering mode or when WebGL is unavailable/lost.
 * Matches the NOCTURNE void-black, obsidian & electric-violet identity.
 */
export function SpatialLiteWorldMap() {
  const { theme } = useTheme();
  const { activeDistrict, workspaceMode, recentDistricts, flyToDistrict } = useWorld();
  const [focusedId, setFocusedId] = useState<WorldDistrictId>(activeDistrict);
  const edges = getUniqueWorldEdges();

  const tx = (x: number) => 500 + x * 10.2;
  const ty = (z: number) => 320 + z * 8.4;

  const preview = getDistrictById(focusedId);
  const isDark = theme === 'dark';
  const getAccent = (id: WorldDistrictId) => {
    const d = getDistrictById(id);
    return isDark ? d.accentCss : d.accentCssLight;
  };
  const previewAccent = getAccent(focusedId);

  return (
    <div
      className={`absolute inset-0 flex flex-col items-center justify-center overflow-hidden transition-opacity duration-300 ${
        workspaceMode === 'focused' && activeDistrict !== 'home' ? 'opacity-45' : 'opacity-100'
      }`}
      style={{
        background: isDark
          ? 'radial-gradient(ellipse 76% 68% at 52% 45%, rgba(118,41,217,0.22) 0%, rgba(38,16,61,0.28) 40%, #08060d 84%)'
          : 'radial-gradient(ellipse 78% 68% at 52% 45%, rgba(109,40,217,0.09) 0%, rgba(216,210,226,0.28) 42%, #f3f1f7 84%)',
      }}
    >
      <svg
        viewBox={workspaceMode === 'destination' ? '0 -70 1000 680' : '0 0 1000 640'}
        className="w-full h-full max-w-[1440px] max-h-[900px]"
        role="group"
        aria-label="Draftwork interactive atlas map"
      >
        {/* Subtle concentric ultraviolet calibration rings */}
        <circle cx="500" cy="320" r="130" fill="none" stroke={isDark ? 'rgba(216,210,226,0.08)' : 'rgba(22,13,37,0.08)'} strokeWidth="1" />
        <circle cx="500" cy="320" r="256" fill="none" stroke={isDark ? 'rgba(192,132,252,0.1)' : 'rgba(109,40,217,0.1)'} strokeWidth="1" strokeDasharray="3 8" />
        <circle cx="500" cy="320" r="378" fill="none" stroke={isDark ? 'rgba(216,210,226,0.05)' : 'rgba(22,13,37,0.05)'} strokeWidth="1" />

        {/* Luminous electric-violet curved passages connecting destinations */}
        {edges.map(({ from, to }) => {
          const connected = from.id === activeDistrict || to.id === activeDistrict;
          const x1 = tx(from.position.x);
          const y1 = ty(from.position.z);
          const x2 = tx(to.position.x);
          const y2 = ty(to.position.z);
          const mx = (x1 + x2) / 2;
          const my = (y1 + y2) / 2 - 14;
          const strokeColor = connected
            ? getAccent(activeDistrict)
            : isDark
              ? 'rgba(168,85,247,0.22)'
              : 'rgba(109,40,217,0.16)';
          return (
            <path
              key={`${from.id}-${to.id}`}
              d={`M ${x1} ${y1} Q ${mx} ${my} ${x2} ${y2}`}
              fill="none"
              stroke={strokeColor}
              strokeOpacity={connected ? 0.78 : 0.45}
              strokeWidth={connected ? 2.0 : 1.1}
            />
          );
        })}

        {/* Obsidian destination markers */}
        {WORLD_DISTRICTS.map((d) => {
          const cx = tx(d.position.x);
          const cy = ty(d.position.z);
          const active = d.id === activeDistrict;
          const isFocused = d.id === focusedId;
          const isRecent = recentDistricts.includes(d.id);
          const accent = isDark ? d.accentCss : d.accentCssLight;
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
              <circle
                cx={cx}
                cy={cy}
                r={active ? 38 : 26}
                fill={accent}
                fillOpacity={active ? (isDark ? 0.18 : 0.12) : isFocused ? 0.12 : 0.04}
              />
              <circle cx={cx} cy={cy} r={32} fill="transparent" />
              {isFocused && !active ? (
                <circle
                  cx={cx}
                  cy={cy}
                  r={22}
                  fill="none"
                  stroke={accent}
                  strokeOpacity={0.72}
                  strokeWidth="1.3"
                  strokeDasharray="3 4"
                />
              ) : null}
              <circle
                cx={cx}
                cy={cy}
                r={active ? 21 : 14}
                fill={isDark ? '#100b16' : '#faf9fc'}
                stroke={accent}
                strokeOpacity={active ? 0.95 : isRecent ? 0.78 : 0.42}
                strokeWidth={active ? 2.0 : 1.2}
              />
              <circle
                cx={cx}
                cy={cy}
                r={active ? 5.0 : 3.2}
                fill={accent}
                fillOpacity={active || isRecent ? 1 : 0.78}
              />
              <text
                x={cx}
                y={cy + (active ? 40 : 32)}
                textAnchor="middle"
                fill={active ? 'var(--text)' : 'var(--text-secondary)'}
                fontSize={active ? 13.5 : 11.5}
                fontFamily="Manrope, system-ui, sans-serif"
                fontWeight={active ? 600 : 500}
                letterSpacing="0.025em"
              >
                {d.shortLabel}
              </text>
            </g>
          );
        })}
      </svg>

      {focusedId !== activeDistrict ? (
        <div className="pointer-events-none hidden sm:flex fixed top-[62px] left-7 z-10 px-3.5 py-1.5 rounded-sm border border-line bg-surface items-center gap-2.5 text-xs shadow-sm">
          <span className="w-1.5 h-1.5 rounded-full shrink-0" style={{ backgroundColor: previewAccent }} aria-hidden="true" />
          <span className="font-medium text-ink">{preview.label}</span>
          <span className="text-ink-muted">— {preview.purpose}</span>
        </div>
      ) : null}
    </div>
  );
}
