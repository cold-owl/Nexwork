import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ADMIN_NAV_ITEM,
  BASE_NAV_ITEMS,
  canShowAdminNav,
  getPrimaryNavItems,
} from './navigation';

test('canShowAdminNav returns true only when auth is resolved and platformRole is exactly admin', () => {
  assert.equal(canShowAdminNav({ platformRole: 'admin' }, false), true);
});

test('canShowAdminNav returns false while authLoading is true, even for admin users', () => {
  assert.equal(canShowAdminNav({ platformRole: 'admin' }, true), false);
  assert.equal(canShowAdminNav({ platformRole: 'user' }, true), false);
  assert.equal(canShowAdminNav(null, true), false);
});

test('canShowAdminNav returns false for guests, regular users, and moderators', () => {
  assert.equal(canShowAdminNav(null, false), false);
  assert.equal(canShowAdminNav(undefined, false), false);
  assert.equal(canShowAdminNav({ platformRole: 'user' }, false), false);
  assert.equal(canShowAdminNav({ platformRole: 'moderator' }, false), false);
});

test('canShowAdminNav returns false for missing, malformed, or non-exact roles', () => {
  const invalidUsers: unknown[] = [
    {},
    { platformRole: undefined },
    { platformRole: null },
    { platformRole: '' },
    { platformRole: 'ADMIN' },
    { platformRole: 'Admin' },
    { platformRole: 'admin ' },
    { platformRole: ' admin' },
    { platformRole: 'superadmin' },
    { platformRole: 'owner' },
    { platformRole: true },
    { platformRole: 1 },
    { platformRole: ['admin'] },
    { platformRole: 'user', email: 'admin@draftwork.dev', username: 'admin' },
    'admin',
  ];

  for (const candidate of invalidUsers) {
    assert.equal(
      canShowAdminNav(candidate as { platformRole: 'admin' }, false),
      false,
      `Expected false for candidate ${JSON.stringify(candidate)}`,
    );
  }
});

test('getPrimaryNavItems appends a single Admin item only for resolved admins', () => {
  const adminItems = getPrimaryNavItems({ platformRole: 'admin' }, false);
  assert.equal(adminItems.length, BASE_NAV_ITEMS.length + 1);
  assert.deepEqual(adminItems.slice(0, BASE_NAV_ITEMS.length), [...BASE_NAV_ITEMS]);
  assert.deepEqual(adminItems[adminItems.length - 1], ADMIN_NAV_ITEM);
  assert.equal(adminItems.filter((item) => item.to === '/admin').length, 1);

  const loadingAdminItems = getPrimaryNavItems({ platformRole: 'admin' }, true);
  assert.deepEqual(loadingAdminItems, [...BASE_NAV_ITEMS]);
  assert.equal(loadingAdminItems.some((item) => item.to === '/admin'), false);

  const moderatorItems = getPrimaryNavItems({ platformRole: 'moderator' }, false);
  assert.deepEqual(moderatorItems, [...BASE_NAV_ITEMS]);

  const regularItems = getPrimaryNavItems({ platformRole: 'user' }, false);
  assert.deepEqual(regularItems, [...BASE_NAV_ITEMS]);

  const guestItems = getPrimaryNavItems(null, false);
  assert.deepEqual(guestItems, [...BASE_NAV_ITEMS]);
});

test('getPrimaryNavItems returns a fresh array without mutating BASE_NAV_ITEMS', () => {
  const adminItems = getPrimaryNavItems({ platformRole: 'admin' }, false);
  adminItems.pop();
  assert.equal(BASE_NAV_ITEMS.length, 6);
  assert.equal(BASE_NAV_ITEMS.some((item) => item.to === '/admin'), false);
});
