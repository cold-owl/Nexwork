import { useWorld } from '../../app/WorldContext';
import { WORLD_DISTRICTS, getUniqueWorldEdges } from '../../lib/spatialWorld';

/**
 * Interactive SVG architectural world atlas used automatically when the user
 * selects Lite rendering mode or when WebGL is unavailable/lost.
 */
export function SpatialLiteWorldMap() {
  const { activeDistrict, flyToDistrict } = useWorld();
  const edges = getUniqueWorldEdges();

  // Map world XZ [-44..44] cleanly into SVG viewBox [0..1000 x 0..640]
  const tx = (x: number) => 500 + x * 10.2;
  const ty = (z: number) => 320 + z * 8.4;

  return (
    <div className="absolute inset-0 bg-canvas draft-grid flex items-center justify-center overflow-hidden">
      <svg
        viewBox="0 0 1000 640"
        className="w-full h-full max-w-[1400px] max-h-[900px]"
        role="img"
        aria-label="Draftwork architectural atlas map"
      >
        {/* Concentric compass rings */}
        <circle cx="500" cy="320" r="130" fill="none" stroke="var(--border)" strokeWidth="1" />
        <circle cx="500" cy="320" r="260" fill="none" stroke="var(--border)" strokeWidth="1" strokeDasharray="4 6" />
        <circle cx="500" cy="320" r="380" fill="none" stroke="var(--border)" strokeWidth="1" opacity="0.55" />

        {/* Causeway connections */}
        {edges.map(({ from, to }) => (
          <line
            key={`${from.id}-${to.id}`}
            x1={tx(from.position.x)}
            y1={ty(from.position.z)}
            x2={tx(to.position.x)}
            y2={ty(to.position.z)}
            stroke="var(--accent)"
            strokeOpacity="0.34"
            strokeWidth="1.5"
          />
        ))}

        {/* District architectural markers */}
        {WORLD_DISTRICTS.map((d) => {
          const cx = tx(d.position.x);
          const cy = ty(d.position.z);
          const active = d.id === activeDistrict;
          return (
            <g
              key={d.id}
              onClick={() => flyToDistrict(d.id)}
              className="cursor-pointer"
              role="button"
              tabIndex={0}
              aria-label={`Enter ${d.label}`}
            >
              <circle
                cx={cx}
                cy={cy}
                r={active ? 22 : 14}
                fill={active ? 'var(--accent-soft)' : 'var(--surface)'}
                stroke={active ? 'var(--accent)' : 'var(--border-strong)'}
                strokeWidth={active ? 2 : 1.25}
              />
              <circle
                cx={cx}
                cy={cy}
                r={active ? 5 : 3}
                fill={active ? 'var(--accent)' : 'var(--text-secondary)'}
              />
              <text
                x={cx}
                y={cy + (active ? 38 : 30)}
                textAnchor="middle"
                fill={active ? 'var(--text)' : 'var(--text-secondary)'}
                fontSize={active ? 13 : 11}
                fontFamily="JetBrains Mono, monospace"
              >
                {d.index} {d.shortLabel}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}
