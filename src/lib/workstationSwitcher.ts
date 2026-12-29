/**
 * One-step cycling between the user's pinned physical workstations.
 *
 * Candidates are supplied in preference order. This module deliberately knows
 * nothing about React Router or the world engine so cycling behavior stays
 * deterministic and easy to test.
 */

export type WorkstationSwitchDirection = 'next' | 'previous';

export interface PinnedWorkstationCandidate {
  roomId: string;
  route: string;
}

function isNavigableLocalRoute(route: string): boolean {
  if (!route.startsWith('/') || route.startsWith('//')) return false;
  const pathname = route.split(/[?#]/, 1)[0] ?? '';
  return !pathname.split('/').some((segment) => segment.startsWith(':'));
}

/**
 * Return the adjacent pinned workstation, wrapping at either end.
 * When the current room is not pinned, start at the first/last pin according
 * to direction. A single pin equal to the current room has no switch target.
 */
export function getNextPinnedWorkstation<T extends PinnedWorkstationCandidate>(
  candidates: readonly T[],
  currentRoomId: string,
  direction: WorkstationSwitchDirection = 'next',
): T | null {
  const seen = new Set<string>();
  const valid = candidates.filter((candidate) => {
    if (
      !candidate.roomId.trim() ||
      !isNavigableLocalRoute(candidate.route) ||
      seen.has(candidate.roomId)
    ) {
      return false;
    }
    seen.add(candidate.roomId);
    return true;
  });

  if (valid.length === 0) return null;

  const currentIndex = valid.findIndex((candidate) => candidate.roomId === currentRoomId);
  if (valid.length === 1) {
    return currentIndex === -1 ? valid[0] : null;
  }

  if (currentIndex === -1) {
    return direction === 'next' ? valid[0] : valid[valid.length - 1];
  }

  const delta = direction === 'next' ? 1 : -1;
  const nextIndex = (currentIndex + delta + valid.length) % valid.length;
  return valid[nextIndex];
}
