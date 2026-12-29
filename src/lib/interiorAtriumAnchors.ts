/**
 * NOCTURNE / NEXWORK — Interior Atrium Anchor Resolution Helpers.
 *
 * Pure TypeScript module (zero React / Three.js / DOM imports).
 * Reads directly from DISTRICT_ARCHITECTURE_SPECS so every district's sculpted
 * interior bays stay synchronized with SpatialWorldCanvas choreography.
 */

import {
  DISTRICT_ARCHITECTURE_SPECS,
  type ArchitecturalInterfaceKind,
  type ChoreographyState,
  type InteriorAnchorSpec,
} from './nocturneChoreography';
import type { MasterplanDistrictId } from './nocturneMasterplan';

export interface ChoreographySnapshot {
  state: ChoreographyState;
  districtId: MasterplanDistrictId | null;
  anchorId: string | null;
}

export interface InteriorAtriumSnapshot {
  districtId: MasterplanDistrictId;
  interiorTheme: string;
  architecturalConcept: string;
  state: ChoreographyState;
  activeAnchorId: string | null;
  anchors: InteriorAnchorSpec[];
}

const KIND_LABELS: Record<ArchitecturalInterfaceKind, string> = {
  'wall-display': 'Wall Display',
  'curved-wall': 'Curved Wall',
  'interactive-table': 'Console Table',
  'embedded-terminal': 'Terminal',
  'timeline-wall': 'Timeline Wall',
  'exhibition-surface': 'Exhibition',
  'workflow-territory': 'Workflow Bay',
  'gallery-console': 'Gallery Console',
  'vault-station': 'Vault Station',
  'learning-wing': 'Learning Wing',
};

export function formatArchitecturalKindLabel(kind: ArchitecturalInterfaceKind): string {
  return KIND_LABELS[kind];
}

export function isValidAnchorFocusRoute(route?: string): route is string {
  if (!route) return false;
  if (!route.startsWith('/') || route.startsWith('//')) return false;
  // Never expose parameterized template strings as direct navigation targets.
  return !route.includes(':');
}

export function isSameChoreographyForHud(
  prev: ChoreographySnapshot,
  next: ChoreographySnapshot,
): boolean {
  return (
    prev.state === next.state &&
    prev.districtId === next.districtId &&
    prev.anchorId === next.anchorId
  );
}

/**
 * Returns whether the interior atrium bay selector should be offered for the
 * current room/choreography state. Never duplicates workspace views or shows
 * outside a physical building interior.
 */
export function shouldShowInteriorAtriumBays(input: {
  inBuilding: boolean;
  worldFallback: boolean;
  choreographyDistrictId: MasterplanDistrictId | null;
  roomDistrictId: MasterplanDistrictId;
  choreographyState: ChoreographyState;
}): boolean {
  if (input.worldFallback) return false;
  const activeDistrictId =
    input.choreographyDistrictId &&
    (input.choreographyState === 'reveal' ||
      input.choreographyState === 'engage' ||
      input.choreographyState === 'focus' ||
      input.choreographyState === 'enter')
      ? input.choreographyDistrictId
      : input.inBuilding
        ? input.roomDistrictId
        : null;
  if (!activeDistrictId) return false;
  return DISTRICT_ARCHITECTURE_SPECS[activeDistrictId].anchors.length > 0;
}

export function resolveInteriorAtriumSnapshot(input: {
  roomDistrictId: MasterplanDistrictId;
  inBuilding: boolean;
  worldFallback: boolean;
  choreography: ChoreographySnapshot;
}): InteriorAtriumSnapshot | null {
  if (
    !shouldShowInteriorAtriumBays({
      inBuilding: input.inBuilding,
      worldFallback: input.worldFallback,
      choreographyDistrictId: input.choreography.districtId,
      roomDistrictId: input.roomDistrictId,
      choreographyState: input.choreography.state,
    })
  ) {
    return null;
  }
  const districtId =
    input.choreography.districtId &&
    (input.choreography.state === 'reveal' ||
      input.choreography.state === 'engage' ||
      input.choreography.state === 'focus' ||
      input.choreography.state === 'enter')
      ? input.choreography.districtId
      : input.roomDistrictId;
  const spec = DISTRICT_ARCHITECTURE_SPECS[districtId];
  const validActive =
    input.choreography.districtId === districtId &&
    spec.anchors.some((a) => a.id === input.choreography.anchorId)
      ? input.choreography.anchorId
      : null;

  return {
    districtId,
    interiorTheme: spec.interiorTheme,
    architecturalConcept: spec.architecturalConcept,
    state: input.choreography.districtId === districtId ? input.choreography.state : 'explore',
    activeAnchorId: validActive,
    anchors: spec.anchors,
  };
}
