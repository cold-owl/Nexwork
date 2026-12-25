import type { SpatialSceneData, SpatialSceneKind } from '../../lib/spatialEngine';

interface SpatialLiteVisualProps {
  kind: SpatialSceneKind;
  data?: SpatialSceneData;
  hasCaption?: boolean;
}

/**
 * Baked metallic architectural SVG + CSS 3D depth visual.
 * Used as:
 *  - The complete LITE rendering tier (zero WebGL / GPU allocation)
 *  - Instant first paint while WebGL chunk lazy-loads
 *  - Graceful fallback when WebGL is unavailable or context is lost
 *  - Reduced-motion static display
 */
export function SpatialLiteVisual({ kind, data, hasCaption = false }: SpatialLiteVisualProps) {
  const accent = 'var(--accent)';
  const silver = 'var(--text-secondary)';
  const line = 'var(--border-strong)';
  const surface = 'var(--surface-elevated)';
  const ok = 'var(--success)';

  return (
    <div
      className="relative w-full h-full overflow-hidden flex items-center justify-center arch-perspective"
      data-testid={`spatial-lite-${kind}`}
      aria-hidden="true"
    >
      {/* Subtle receding perspective grid floor */}
      <div className="absolute inset-x-0 bottom-0 h-2/3 arch-grid-floor opacity-35 pointer-events-none" />

      <svg
        viewBox="0 0 420 260"
        className={`relative z-10 w-full h-full max-w-[460px] px-4 select-none ${hasCaption ? 'pb-9' : ''}`}
        fill="none"
      >
        <defs>
          <linearGradient id={`metal-${kind}`} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="currentColor" stopOpacity="0.22" />
            <stop offset="50%" stopColor="currentColor" stopOpacity="0.06" />
            <stop offset="100%" stopColor="currentColor" stopOpacity="0.18" />
          </linearGradient>
        </defs>

        {kind === 'dashboard' ? (
          <g className="text-ink">
            <ellipse cx="210" cy="204" rx="116" ry="22" stroke={line} strokeWidth="1" />
            <ellipse cx="210" cy="196" rx="86" ry="15" stroke={silver} strokeOpacity="0.4" strokeWidth="1" />
            <ellipse cx="210" cy="122" rx="124" ry="42" stroke={line} strokeWidth="1.2" transform="rotate(-12 210 122)" />
            <ellipse cx="210" cy="122" rx="84" ry="28" stroke={silver} strokeOpacity="0.55" strokeWidth="1" transform="rotate(18 210 122)" />
            <polygon points="210,72 240,122 210,172 180,122" fill={`url(#metal-${kind})`} stroke={accent} strokeWidth="1.4" />
            <line x1="210" y1="72" x2="210" y2="172" stroke={accent} strokeOpacity="0.55" strokeWidth="1" />
            <line x1="126" y1="100" x2="210" y2="122" stroke={accent} strokeOpacity="0.45" />
            <line x1="296" y1="142" x2="210" y2="122" stroke={silver} strokeOpacity="0.45" />
            <circle cx="126" cy="100" r="4" fill={accent} />
            <circle cx="296" cy="142" r="3.5" fill={silver} />
            <circle cx="210" cy="122" r="5" fill={accent} />
          </g>
        ) : null}

        {kind === 'projects' ? (
          <g className="text-ink">
            <ellipse cx="210" cy="200" rx="108" ry="20" stroke={line} strokeWidth="1" />
            <polygon points="210,60 258,86 258,158 210,184 162,158 162,86" fill={`url(#metal-${kind})`} stroke={silver} strokeOpacity="0.55" strokeWidth="1.2" />
            <line x1="210" y1="60" x2="210" y2="184" stroke={accent} strokeOpacity="0.6" />
            <line x1="162" y1="86" x2="258" y2="158" stroke={line} />
            <line x1="258" y1="86" x2="162" y2="158" stroke={line} />
            <polygon points="210,44 226,64 210,84 194,64" fill={surface} stroke={accent} strokeWidth="1.4" />
            <ellipse cx="210" cy="122" rx="92" ry="26" stroke={accent} strokeOpacity="0.48" strokeDasharray="4 5" />
          </g>
        ) : null}

        {kind === 'discover' ? (
          <g className="text-ink">
            <ellipse cx="210" cy="196" rx="135" ry="28" stroke={line} strokeWidth="1" />
            <ellipse cx="210" cy="196" rx="92" ry="19" stroke={silver} strokeOpacity="0.35" strokeWidth="1" />
            <ellipse cx="210" cy="196" rx="48" ry="10" stroke={accent} strokeOpacity="0.4" strokeWidth="1" />
            {[
              [122, 148, 36],
              [164, 114, 72],
              [210, 86, 102],
              [256, 122, 66],
              [298, 152, 34],
            ].map(([x, y, h], idx) => (
              <g key={idx}>
                <rect x={x - 9} y={y} width="18" height={h} rx="2" fill={`url(#metal-${kind})`} stroke={idx === 2 ? accent : silver} strokeOpacity={idx === 2 ? 0.9 : 0.45} />
                <circle cx={x} cy={y - 6} r={idx % 2 === 0 ? 3.5 : 2.5} fill={idx === 2 ? accent : silver} />
              </g>
            ))}
            <polyline points="122,142 164,108 210,80 256,116 298,146" stroke={accent} strokeOpacity="0.5" strokeWidth="1.1" />
          </g>
        ) : null}

        {kind === 'community' ? (
          <g className="text-ink">
            <ellipse cx="210" cy="130" rx="68" ry="24" stroke={silver} strokeOpacity="0.45" />
            <line x1="210" y1="130" x2="124" y2="88" stroke={accent} strokeOpacity="0.55" />
            <line x1="210" y1="130" x2="296" y2="92" stroke={silver} strokeOpacity="0.45" />
            <line x1="210" y1="130" x2="152" y2="188" stroke={silver} strokeOpacity="0.45" />
            <line x1="210" y1="130" x2="278" y2="182" stroke={accent} strokeOpacity="0.55" />
            <line x1="124" y1="88" x2="296" y2="92" stroke={line} />
            <line x1="152" y1="188" x2="278" y2="182" stroke={line} />
            <line x1="124" y1="88" x2="152" y2="188" stroke={line} />
            <line x1="296" y1="92" x2="278" y2="182" stroke={line} />
            <circle cx="210" cy="130" r="9" fill={surface} stroke={accent} strokeWidth="1.5" />
            <circle cx="124" cy="88" r="5" fill={accent} />
            <circle cx="296" cy="92" r="4.5" fill={silver} />
            <circle cx="152" cy="188" r="4.5" fill={silver} />
            <circle cx="278" cy="182" r="5" fill={accent} />
          </g>
        ) : null}

        {kind === 'profile' ? (
          <g className="text-ink">
            <ellipse cx="210" cy="202" rx="76" ry="15" stroke={line} />
            <ellipse cx="210" cy="120" rx="84" ry="26" stroke={silver} strokeOpacity="0.48" transform="rotate(-16 210 120)" />
            <ellipse cx="210" cy="120" rx="64" ry="22" stroke={line} transform="rotate(24 210 120)" />
            <polygon points="210,76 248,120 210,164 172,120" fill={`url(#metal-${kind})`} stroke={silver} strokeWidth="1.2" />
            <polygon points="210,96 228,120 210,144 192,120" fill={surface} stroke={accent} strokeWidth="1.4" />
          </g>
        ) : null}

        {kind === 'wallet' ? (
          <g className="text-ink">
            {/* Detached Commerce plate */}
            <polygon points="318,166 368,154 388,168 338,180" fill={surface} stroke={line} strokeWidth="1" />
            {/* PR Non-spendable monolith ring */}
            <ellipse cx="204" cy="158" rx="92" ry="21" stroke={ok} strokeWidth="2.5" strokeOpacity="0.72" />
            <ellipse cx="204" cy="158" rx="108" ry="25" stroke={silver} strokeOpacity="0.4" strokeWidth="1" />
            {/* XP progression arcs */}
            <path d="M 102 126 A 118 52 0 0 1 164 78" stroke={silver} strokeWidth="2.2" strokeLinecap="round" />
            <path d="M 244 78 A 118 52 0 0 1 306 126" stroke={accent} strokeWidth="2.2" strokeLinecap="round" strokeOpacity="0.7" />
            {/* DP Spendable core */}
            <polygon points="204,58 232,102 204,140 176,102" fill={`url(#metal-${kind})`} stroke={accent} strokeWidth="1.5" />
          </g>
        ) : null}

        {kind === 'gaming' ? (
          <g className="text-ink">
            <ellipse cx="210" cy="186" rx="126" ry="28" stroke={silver} strokeOpacity="0.45" />
            <polygon points="108,186 154,154 266,154 312,186 266,214 154,214" stroke={line} strokeWidth="1" />
            {[132, 162, 192, 228, 258, 288].map((x, idx) => {
              const h = 36 + ((idx < 3 ? idx + 1 : 6 - idx) * 20);
              return (
                <g key={x}>
                  <rect x={x - 7} y={178 - h} width="14" height={h} fill={`url(#metal-${kind})`} stroke={silver} strokeOpacity="0.45" />
                  <rect x={x - 7} y={174 - h} width="14" height="3" fill={idx <= (data?.primaryCount ?? 3) ? accent : line} />
                </g>
              );
            })}
            <polygon points="210,72 232,96 210,120 188,96" fill={surface} stroke={accent} strokeWidth="1.4" />
          </g>
        ) : null}

        {kind === 'nysor' ? (
          <g className="text-ink">
            {[0, 1, 2, 3, 4].map((i) => {
              const rx = 128 - i * 20;
              const y = 198 - i * 24;
              const active = i <= (data?.stage ?? 1);
              return (
                <ellipse
                  key={i}
                  cx="210"
                  cy={y}
                  rx={rx}
                  ry={rx * 0.18}
                  fill={active ? `url(#metal-${kind})` : 'none'}
                  stroke={active ? accent : line}
                  strokeOpacity={active ? 0.72 : 0.45}
                  strokeWidth={active ? 1.3 : 1}
                />
              );
            })}
            <polygon points="210,36 226,92 194,92" fill={surface} stroke={silver} strokeWidth="1.2" />
          </g>
        ) : null}

        {kind === 'settings' ? (
          <g className="text-ink">
            <circle cx="210" cy="130" r="76" stroke={line} strokeWidth="8" />
            <circle cx="210" cy="130" r="56" stroke={silver} strokeOpacity="0.55" strokeWidth="1.5" />
            <circle cx="210" cy="130" r="28" fill={`url(#metal-${kind})`} stroke={silver} strokeOpacity="0.4" />
            {[0, 30, 60, 90, 120, 150, 180, 210, 240, 270, 300, 330].map((deg) => (
              <line
                key={deg}
                x1="210"
                y1="62"
                x2="210"
                y2={deg % 90 === 0 ? '74' : '69'}
                stroke={accent}
                strokeWidth={deg % 90 === 0 ? '2' : '1'}
                transform={`rotate(${deg} 210 130)`}
              />
            ))}
            <line
              x1="210"
              y1="130"
              x2="210"
              y2="78"
              stroke={accent}
              strokeWidth="2.5"
              strokeLinecap="round"
              transform={`rotate(${data?.previewTier === 'lite' ? -38 : data?.previewTier === 'full' ? 38 : 0} 210 130)`}
            />
          </g>
        ) : null}
      </svg>
    </div>
  );
}
