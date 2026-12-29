import assert from 'node:assert/strict';
import test from 'node:test';
import { getNextPinnedWorkstation } from './workstationSwitcher';

const pins = [
  { roomId: 'alpha', route: '/dashboard', label: 'Alpha' },
  { roomId: 'beta', route: '/discover', label: 'Beta' },
  { roomId: 'gamma', route: '/academy/labs', label: 'Gamma' },
];

test('cycles to the next and previous pinned workstation with wraparound', () => {
  assert.equal(getNextPinnedWorkstation(pins, 'alpha', 'next')?.roomId, 'beta');
  assert.equal(getNextPinnedWorkstation(pins, 'beta', 'next')?.roomId, 'gamma');
  assert.equal(getNextPinnedWorkstation(pins, 'gamma', 'next')?.roomId, 'alpha');
  assert.equal(getNextPinnedWorkstation(pins, 'alpha', 'previous')?.roomId, 'gamma');
  assert.equal(getNextPinnedWorkstation(pins, 'gamma', 'previous')?.roomId, 'beta');
});

test('starts at the first or last pin when the current room is not pinned', () => {
  assert.equal(getNextPinnedWorkstation(pins, 'unPinned', 'next')?.roomId, 'alpha');
  assert.equal(getNextPinnedWorkstation(pins, 'unPinned', 'previous')?.roomId, 'gamma');
});

test('a single pin is a target only when it differs from the current room', () => {
  assert.equal(getNextPinnedWorkstation([pins[0]], 'elsewhere')?.roomId, 'alpha');
  assert.equal(getNextPinnedWorkstation([pins[0]], 'alpha'), null);
  assert.equal(getNextPinnedWorkstation([], 'alpha'), null);
});

test('ignores invalid destinations and duplicate room IDs without changing preference order', () => {
  const candidates = [
    ...pins.slice(0, 1),
    { roomId: 'remote', route: '//example.com', label: 'External' },
    { roomId: 'template', route: '/projects/:slug', label: 'Template' },
    { roomId: 'alpha', route: '/wrong-duplicate', label: 'Duplicate' },
    ...pins.slice(1),
  ];
  assert.equal(getNextPinnedWorkstation(candidates, 'alpha')?.roomId, 'beta');
  assert.equal(getNextPinnedWorkstation(candidates, 'gamma', 'next')?.roomId, 'alpha');
});
