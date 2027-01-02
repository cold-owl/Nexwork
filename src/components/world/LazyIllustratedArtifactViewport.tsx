import { Suspense, lazy } from 'react';
import { useSpatial } from '../../app/SpatialContext';
import { useWorldAvailability } from '../../hooks/useWorldAvailability';
import type { ChamberArtifactSpec } from '../../lib/illustratedSpatialSystem';
import { IllustratedSketchEmblem } from './IllustratedSketchEmblem';

const AsyncArtifactViewport = lazy(() => import('./IllustratedArtifactViewport'));

export interface LazyIllustratedArtifactViewportProps {
  spec: ChamberArtifactSpec;
  size?: number;
  className?: string;
  interactive?: boolean;
  label?: string;
  /** Keep the zero-WebGL SVG emblem visible while the primary 3D world initializes. */
  deferWebGL?: boolean;
}

function ArtifactEmblemFallback({
  spec,
  size,
  className,
  label,
}: {
  spec: ChamberArtifactSpec;
  size: number;
  className: string;
  label?: string;
}) {
  return (
    <div
      className={`flex items-center justify-center ${className}`}
      style={{ width: size, height: size }}
      aria-label={label ?? spec.title}
    >
      <div
        className="w-4/5 h-4/5 flex items-center justify-center"
        style={{ color: spec.primaryColorHex }}
      >
        <IllustratedSketchEmblem
          kind={spec.artifactKind}
          color={spec.primaryColorHex}
          secondary={spec.secondaryColorHex}
          className="w-3/5 h-3/5"
        />
      </div>
    </div>
  );
}

/**
 * Lazy-loads the Three.js IllustratedArtifactViewport on demand so initial
 * routes do not pull Three.js into the main entry JavaScript bundle.
 * Renders the zero-WebGL illustrated SVG emblem immediately while loading or in Lite tier.
 */
export function LazyIllustratedArtifactViewport({
  spec,
  size = 204,
  className = '',
  interactive = true,
  label,
  deferWebGL = false,
}: LazyIllustratedArtifactViewportProps) {
  const { tierConfig } = useSpatial();
  const worldAvailability = useWorldAvailability();
  const fallback = (
    <ArtifactEmblemFallback spec={spec} size={size} className={className} label={label} />
  );

  if (deferWebGL || !tierConfig.useWebGL || !worldAvailability.eligible) {
    return fallback;
  }

  return (
    <Suspense fallback={fallback}>
      <AsyncArtifactViewport
        spec={spec}
        size={size}
        className={className}
        interactive={interactive}
        label={label}
      />
    </Suspense>
  );
}
