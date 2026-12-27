import { Link } from 'react-router-dom';
import { useSpatial } from '../../app/SpatialContext';
import { useOptionalWorld } from '../../app/WorldContext';
import type { SpatialSceneData, SpatialSceneKind } from '../../lib/spatialEngine';
import { SpatialLiteVisual } from './SpatialLiteVisual';

export interface SpatialStageProps {
  kind: SpatialSceneKind;
  data?: SpatialSceneData;
  title?: string;
  caption?: string;
  className?: string;
  heightClass?: string;
  showTierLink?: boolean;
  /** Render purely inside an open hero area without outer bordered box */
  frameless?: boolean;
  /** Render illustrated fallback even when the authoritative world canvas is active */
  forceInline?: boolean;
}

/**
 * Pure zero-WebGL illustrated schematic stage.
 * SpatialWorldCanvas is the sole authoritative 3D world renderer; secondary
 * inline stages use lightweight SVG/CSS diagrams so the app never spawns
 * competing WebGLRenderer instances.
 */
export function SpatialStage({
  kind,
  data = {},
  title,
  caption,
  className = '',
  heightClass = 'h-[260px] sm:h-[320px] lg:h-[380px]',
  showTierLink = false,
  frameless = false,
  forceInline = false,
}: SpatialStageProps) {
  const { tierConfig } = useSpatial();
  const world = useOptionalWorld();

  if (world && !forceInline && tierConfig.useWebGL) {
    return null;
  }

  const hasCaption = Boolean(title || caption || showTierLink);

  return (
    <figure
      className={`relative overflow-hidden ${frameless ? '' : 'border-b border-line'} ${heightClass} ${className}`}
      aria-label={title ? `${title} spatial illustration` : undefined}
    >
      <SpatialLiteVisual kind={kind} data={data} hasCaption={hasCaption} />

      {hasCaption ? (
        <figcaption className="pointer-events-none absolute inset-x-0 bottom-0 px-4 pt-6 pb-2.5 flex items-end justify-between gap-3 bg-gradient-to-t from-canvas/80 via-canvas/35 to-transparent">
          <div className="min-w-0">
            {title ? (
              <p className="text-xs font-medium text-ink truncate">{title}</p>
            ) : null}
            {caption ? (
              <p className="text-[11px] text-ink-muted truncate">{caption}</p>
            ) : null}
          </div>
          {showTierLink ? (
            <Link
              to="/settings#spatial"
              className="pointer-events-auto text-[11px] font-mono text-ink-muted hover:text-accent transition-colors whitespace-nowrap shrink-0"
            >
              {tierConfig.label}
            </Link>
          ) : null}
        </figcaption>
      ) : null}
    </figure>
  );
}
