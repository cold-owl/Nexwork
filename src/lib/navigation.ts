import type { PublicUser } from '../types/domain';

export interface NavItem {
  to: string;
  label: string;
}

export const BASE_NAV_ITEMS: readonly NavItem[] = [
  { to: '/discover', label: 'Explore' },
  { to: '/challenges', label: 'Challenges' },
  { to: '/guilds', label: 'Guilds' },
  { to: '/talent', label: 'Talent' },
  { to: '/community', label: 'Community' },
  { to: '/network', label: 'Network' },
];

export const ADMIN_NAV_ITEM: NavItem = { to: '/admin', label: 'Admin' };

/**
 * UI-visibility guard only — never replaces server-side authorization.
 * Strictly requires authentication state to be resolved (`authLoading === false`),
 * an authenticated user object, and `platformRole === 'admin'` (exact match).
 */
export function canShowAdminNav(
  user: Pick<PublicUser, 'platformRole'> | null | undefined,
  authLoading: boolean,
): boolean {
  if (authLoading !== false) return false;
  if (!user || typeof user !== 'object') return false;
  return user.platformRole === 'admin';
}

export function getPrimaryNavItems(
  user: Pick<PublicUser, 'platformRole'> | null | undefined,
  authLoading: boolean,
): NavItem[] {
  return canShowAdminNav(user, authLoading)
    ? [...BASE_NAV_ITEMS, ADMIN_NAV_ITEM]
    : [...BASE_NAV_ITEMS];
}
