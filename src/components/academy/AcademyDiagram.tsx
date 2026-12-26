import { useState } from 'react';
import type { AcademyArchitectureTopic } from '../../lib/academy';

const LAYER_STYLES: Record<string, { fill: string; stroke: string; label: string }> = {
  ui: { fill: '#222645', stroke: '#8f9bff', label: 'Interface / Edge' },
  io: { fill: '#20263f', stroke: '#7dd3fc', label: 'Input / Output' },
  fn: { fill: '#262142', stroke: '#a78bfa', label: 'Logic / Transform' },
  mod: { fill: '#262142', stroke: '#a78bfa', label: 'Module' },
  domain: { fill: '#2b2248', stroke: '#c4b5fd', label: 'Core Domain' },
  data: { fill: '#1f293d', stroke: '#93c5fd', label: 'Data State' },
  infra: { fill: '#1c2438', stroke: '#94a3b8', label: 'Infrastructure' },
};

export function AcademyDiagram({ topic }: { topic: AcademyArchitectureTopic }) {
  const [selectedId, setSelectedId] = useState<string | null>(topic.diagram.nodes[0]?.id ?? null);
  const selectedNode = topic.diagram.nodes.find((n) => n.id === selectedId) ?? topic.diagram.nodes[0] ?? null;

  const layersUsed = Array.from(new Set(topic.diagram.nodes.map((n) => n.layer)));

  return (
    <div className="space-y-3 border border-white/10 bg-[#121526]/90 p-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-[11px] font-mono uppercase tracking-[0.14em] text-[#b9c1e0]">
          {topic.diagram.title}
        </p>
        <div className="flex flex-wrap items-center gap-3">
          {layersUsed.map((layer) => {
            const st = LAYER_STYLES[layer] ?? LAYER_STYLES.fn;
            return (
              <span key={layer} className="inline-flex items-center gap-1.5 text-[10px] font-mono text-[#9da7cb]">
                <span
                  className="inline-block h-2 w-2 border"
                  style={{ backgroundColor: st.fill, borderColor: st.stroke }}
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
        className="w-full border border-white/8 bg-[#0d101f]"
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
            <path d="M0,1 L7,4 L0,7 Z" fill="#9da7cb" />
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
          const startX = sameColumn ? from.x + from.w * 0.5 : from.x + from.w;
          const startY = sameColumn ? from.y + from.h : y1;
          const endX = sameColumn ? to.x + to.w * 0.5 : x2;
          const endY = sameColumn ? to.y : y2;
          const mx = (startX + endX) * 0.5;
          const my = (startY + endY) * 0.5 - 6;
          return (
            <g key={`${edge.from}-${edge.to}-${idx}`}>
              <line
                x1={startX}
                y1={startY}
                x2={endX}
                y2={endY}
                stroke="#818cf8"
                strokeOpacity="0.65"
                strokeWidth="1.5"
                markerEnd={`url(#arrow-${topic.id})`}
              />
              {edge.label && (
                <text
                  x={mx}
                  y={my}
                  textAnchor="middle"
                  fill="#b9c1e0"
                  fontSize="9"
                  fontFamily="ui-monospace, monospace"
                >
                  {edge.label}
                </text>
              )}
            </g>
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
              <rect
                x={node.x}
                y={node.y}
                width={node.w}
                height={node.h}
                rx="2"
                fill={st.fill}
                stroke={active ? '#f1f0f7' : st.stroke}
                strokeWidth={active ? 2 : 1.2}
              />
              <text
                x={node.x + node.w * 0.5}
                y={node.y + node.h * 0.5 + 3.5}
                textAnchor="middle"
                fill="#f1f0f7"
                fontSize="10.5"
                fontFamily="ui-sans-serif, system-ui, sans-serif"
              >
                {node.label}
              </text>
            </g>
          );
        })}
      </svg>

      {selectedNode && (
        <div className="flex items-start justify-between gap-3 border-t border-white/10 pt-2.5 text-xs">
          <div>
            <p className="font-medium text-[#f1f0f7]">{selectedNode.label}</p>
            <p className="mt-0.5 text-[#a7b0cf]">
              Layer: {(LAYER_STYLES[selectedNode.layer] ?? LAYER_STYLES.fn).label} · Click any node to trace relationships.
            </p>
          </div>
          <span className="shrink-0 font-mono text-[10px] uppercase text-[#a78bfa]">
            {topic.difficulty}
          </span>
        </div>
      )}
    </div>
  );
}
