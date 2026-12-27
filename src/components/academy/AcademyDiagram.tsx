import { useState } from 'react';
import { useTheme } from '../../app/ThemeContext';
import type { AcademyArchitectureTopic } from '../../lib/academy';

const LAYER_STYLES: Record<string, { lightFill: string; darkFill: string; stroke: string; label: string }> = {
  ui: { lightFill: '#dde6fb', darkFill: '#2f3a66', stroke: '#4f64c4', label: 'Interface / Edge' },
  io: { lightFill: '#d8eef2', darkFill: '#25434f', stroke: '#2d7d76', label: 'Input / Output' },
  fn: { lightFill: '#e8def7', darkFill: '#3b2f60', stroke: '#6c52b5', label: 'Logic / Transform' },
  mod: { lightFill: '#e8def7', darkFill: '#3b2f60', stroke: '#6c52b5', label: 'Module' },
  domain: { lightFill: '#f9e3c6', darkFill: '#543c24', stroke: '#c76f2d', label: 'Core Domain' },
  data: { lightFill: '#d9ecde', darkFill: '#254635', stroke: '#2c7858', label: 'Data State' },
  infra: { lightFill: '#e6dfd0', darkFill: '#31374f', stroke: '#6b657d', label: 'Infrastructure' },
};

export function AcademyDiagram({ topic }: { topic: AcademyArchitectureTopic }) {
  const { theme } = useTheme();
  const isDark = theme === 'dark';
  const [selectedId, setSelectedId] = useState<string | null>(topic.diagram.nodes[0]?.id ?? null);
  const selectedNode = topic.diagram.nodes.find((n) => n.id === selectedId) ?? topic.diagram.nodes[0] ?? null;

  const layersUsed = Array.from(new Set(topic.diagram.nodes.map((n) => n.layer)));
  const inkColor = isDark ? '#0b0d17' : '#221c33';
  const labelColor = isDark ? '#f5efe0' : '#1e1a2e';
  const edgeColor = isDark ? '#98a4ff' : '#4f46b8';

  return (
    <div className="relative space-y-3 rounded-sm border-[3px] border-[#7d5b3e]/80 bg-[var(--surface-vellum)]/80 p-3.5 sm:p-4 shadow-[0_3px_10px_rgba(34,28,51,0.12)]">
      {/* Brass corner drafting tacks */}
      <span className="pointer-events-none absolute top-1.5 left-1.5 h-2 w-2 rounded-full bg-[#c99b49] border border-[#221c33]/50" />
      <span className="pointer-events-none absolute top-1.5 right-1.5 h-2 w-2 rounded-full bg-[#c99b49] border border-[#221c33]/50" />
      <span className="pointer-events-none absolute bottom-1.5 left-1.5 h-2 w-2 rounded-full bg-[#c99b49] border border-[#221c33]/50" />
      <span className="pointer-events-none absolute bottom-1.5 right-1.5 h-2 w-2 rounded-full bg-[#c99b49] border border-[#221c33]/50" />

      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#7d5b3e]/40 pb-2 px-1">
        <p className="text-[11px] font-mono font-bold uppercase tracking-[0.14em] text-ink-secondary">
          {topic.diagram.title}
        </p>
        <div className="flex flex-wrap items-center gap-3">
          {layersUsed.map((layer) => {
            const st = LAYER_STYLES[layer] ?? LAYER_STYLES.fn;
            return (
              <span key={layer} className="inline-flex items-center gap-1.5 text-[10px] font-mono font-semibold text-ink-muted">
                <span
                  className="inline-block h-2.5 w-2.5 rounded-[3px] border-[1.5px] border-[var(--sketch-outline)]"
                  style={{ backgroundColor: isDark ? st.darkFill : st.lightFill }}
                />
                {st.label}
              </span>
            );
          })}
        </div>
      </div>

      <svg
        viewBox="0 0 560 156"
        role="img"
        aria-label={`${topic.title} architecture diagram`}
        className="w-full sketch-blueprint-bg rounded-[2px] border border-[var(--sketch-outline)]/40"
      >
        <defs>
          <marker
            id={`arrow-${topic.id}`}
            markerWidth="8"
            markerHeight="8"
            refX="7"
            refY="4"
            orient="auto"
          >
            <path d="M0,1 L7,4 L0,7 Z" fill={edgeColor} />
          </marker>
        </defs>

        {topic.diagram.edges.map((edge, idx) => {
          const from = topic.diagram.nodes.find((n) => n.id === edge.from);
          const to = topic.diagram.nodes.find((n) => n.id === edge.to);
          if (!from || !to) return null;
          const x1 = from.x + from.w;
          const y1 = from.y + from.h * 0.5;
          const x2 = to.x;
          const y2 = to.y + to.h * 0.5;
          const sameColumn = Math.abs((from.x + from.w * 0.5) - (to.x + to.w * 0.5)) < 40;
          const startX = sameColumn ? from.x + from.w * 0.5 : x1;
          const startY = sameColumn ? from.y + from.h : y1;
          const endX = sameColumn ? to.x + to.w * 0.5 : x2;
          const endY = sameColumn ? to.y : y2;
          return (
            <line
              key={`edge-${edge.from}-${edge.to}-${idx}`}
              x1={startX}
              y1={startY}
              x2={endX}
              y2={endY}
              stroke={edgeColor}
              strokeWidth="2"
              strokeLinecap="round"
              markerEnd={`url(#arrow-${topic.id})`}
            />
          );
        })}

        {topic.diagram.nodes.map((node) => {
          const st = LAYER_STYLES[node.layer] ?? LAYER_STYLES.fn;
          const active = selectedNode?.id === node.id;
          return (
            <g
              key={node.id}
              tabIndex={0}
              role="button"
              aria-label={`Inspect ${node.label}`}
              onClick={() => setSelectedId(node.id)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  setSelectedId(node.id);
                }
              }}
              className="cursor-pointer focus:outline-none"
            >
              {/* Hand-inked hard offset shadow rect */}
              <rect
                x={node.x + 3}
                y={node.y + 3}
                width={node.w}
                height={node.h}
                rx="6"
                fill={inkColor}
              />
              <rect
                x={node.x}
                y={node.y}
                width={node.w}
                height={node.h}
                rx="6"
                fill={isDark ? st.darkFill : st.lightFill}
                stroke={active ? edgeColor : inkColor}
                strokeWidth={active ? 2.8 : 2}
              />
              <text
                x={node.x + node.w * 0.5}
                y={node.y + node.h * 0.5 + 3.5}
                textAnchor="middle"
                fill={labelColor}
                fontSize="10.5"
                fontWeight="700"
                fontFamily="ui-sans-serif, system-ui, sans-serif"
              >
                {node.label}
              </text>
            </g>
          );
        })}

        {/* Foreground pass for edge labels inside inked pills so text is never occluded */}
        {topic.diagram.edges.map((edge, idx) => {
          if (!edge.label) return null;
          const from = topic.diagram.nodes.find((n) => n.id === edge.from);
          const to = topic.diagram.nodes.find((n) => n.id === edge.to);
          if (!from || !to) return null;
          const sameColumn = Math.abs((from.x + from.w * 0.5) - (to.x + to.w * 0.5)) < 40;
          const startX = sameColumn ? from.x + from.w * 0.5 : from.x + from.w;
          const startY = sameColumn ? from.y + from.h : from.y + from.h * 0.5;
          const endX = sameColumn ? to.x + to.w * 0.5 : to.x;
          const endY = sameColumn ? to.y : to.y + to.h * 0.5;
          const mx = (startX + endX) * 0.5;
          const my = (startY + endY) * 0.5 - (sameColumn ? 0 : 18);
          const badgeW = Math.max(44, edge.label.length * 5.6 + 12);
          return (
            <g key={`lbl-${edge.from}-${edge.to}-${idx}`} className="pointer-events-none">
              <rect
                x={mx - badgeW * 0.5}
                y={my - 8}
                width={badgeW}
                height={15}
                rx="4"
                fill={isDark ? '#1d2236' : '#fbf6eb'}
                stroke={inkColor}
                strokeWidth="1.2"
              />
              <text
                x={mx}
                y={my + 2.5}
                textAnchor="middle"
                fill={labelColor}
                fontSize="8.5"
                fontWeight="700"
                fontFamily="ui-monospace, monospace"
              >
                {edge.label}
              </text>
            </g>
          );
        })}
      </svg>

      {selectedNode && (
        <div className="flex items-start justify-between gap-3 border-t-2 border-[var(--border)] pt-2.5 text-xs">
          <div>
            <p className="font-bold text-ink">{selectedNode.label}</p>
            <p className="mt-0.5 text-ink-secondary">
              Layer: {(LAYER_STYLES[selectedNode.layer] ?? LAYER_STYLES.fn).label} · Click any node to trace relationships.
            </p>
          </div>
          <span className="shrink-0 font-mono text-[10px] font-bold uppercase text-accent">
            {topic.difficulty}
          </span>
        </div>
      )}
    </div>
  );
}
