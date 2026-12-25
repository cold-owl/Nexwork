import { Component, Suspense, lazy, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useTheme } from '../../app/ThemeContext';
import { useSpatial } from '../../app/SpatialContext';
import { useOptionalWorld } from '../../app/WorldContext';
import type { SpatialSceneData, SpatialSceneKind } from '../../lib/spatialEngine';
import { SpatialLiteVisual } from './SpatialLiteVisual';

// Lazy-load Three.js runtime strictly when a scene mounts in Full or Balanced tier
const SpatialCanvas = lazy(() => import('./SpatialCanvas'));

class SpatialErrorBoundary extends Component<
  { fallback: ReactNode; children: ReactNode },
  { failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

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
  /** Force rendering inline even when the global world canvas is active */
  forceInline?: boolean;
}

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
  const { theme } = useTheme();
  const { tierConfig, capabilities, reportFrameTime } = useSpatial();
  const world = useOptionalWorld();
  const [contextLost, setContextLost] = useState(false);

  // Inside the unified persistent 3D world shell, avoid spawning competing inline WebGL canvases
  if (world && !forceInline && tierConfig.useWebGL) {
    return null;
  }

  const hasCaption = Boolean(title || caption || showTierLink);
  const shouldRenderWebGL = tierConfig.useWebGL && !contextLost;
  const fallback = <SpatialLiteVisual kind={kind} data={data} hasCaption={hasCaption} />;

  return (
    <figure
      className={`relative overflow-hidden ${
        frameless
          ? ''
          : 'rounded-lg border border-line arch-chamber'
      } ${heightClass} ${className}`}
      aria-label={title ? `${title} spatial visualization` : undefined}
    >
      {shouldRenderWebGL ? (
        <SpatialErrorBoundary fallback={fallback}>
          <Suspense fallback={fallback}>
            <SpatialCanvas
              kind={kind}
              theme={theme}
              tierConfig={tierConfig}
              isSoftwareGl={capabilities.isSoftwareGl}
              data={data}
              onContextLost={() => setContextLost(true)}
              onFrameTime={reportFrameTime}
            />
          </Suspense>
        </SpatialErrorBoundary>
      ) : (
        fallback
      )}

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
              {contextLost ? 'Fallback' : tierConfig.label}
            </Link>
          ) : null}
        </figcaption>
      ) : null}
    </figure>
  );
}
