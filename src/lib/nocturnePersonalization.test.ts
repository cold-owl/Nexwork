import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  AVATAR_COAT_PALETTE,
  DEFAULT_PERSONALIZATION_PREFS,
  classifyNotificationPriority,
  computeAdaptiveRecommendations,
  parsePersonalizationPrefs,
  parseWorkspaceRestoreSnapshot,
  prioritizeAndDedupeNotifications,
  sanitizePersonalizationPrefs,
  sanitizePersonalizationPrefsPatch,
  toggleFavoriteRoom,
} from './nocturnePersonalization.ts';
import type { NotificationItem, ProjectSummary } from '../types/domain.ts';

describe('NOCTURNE Phase 5 — Personalization & Adaptive Experience', () => {
  it('sanitizes invalid numbers, unknown districts, control characters, and caps favorites', () => {
    const clean = sanitizePersonalizationPrefs({
      preferredStartDistrict: 'unknown-district',
      preferredLayout: 'invalid',
      interfaceDensity: 'compact',
      reducedMotionOverride: 'reduced',
      vehicleSpeedEffects: false,
      presenceVisibility: 'team',
      availability: 'focusing',
      statusMessage: '  <script>alert(1)</script> Working\u0000\nnow  ',
      avatarColorHex: 0x123456, // not in palette
      favoriteRoomIds: ['not-a-real-room', 'cn-arrival-atrium', 'cn-arrival-atrium', 'pd-project-command'],
      dismissedRecommendationIds: ['a', 'a', '  b  ', ''],
    });

    assert.equal(clean.preferredStartDistrict, 'central-nexus');
    assert.equal(clean.preferredLayout, 'split');
    assert.equal(clean.interfaceDensity, 'compact');
    assert.equal(clean.reducedMotionOverride, 'reduced');
    assert.equal(clean.vehicleSpeedEffects, false);
    assert.equal(clean.presenceVisibility, 'team');
    assert.equal(clean.availability, 'focusing');
    assert.equal(clean.avatarColorHex, DEFAULT_PERSONALIZATION_PREFS.avatarColorHex);
    assert.ok(!clean.statusMessage.includes('<') && !clean.statusMessage.includes('>'));
    assert.deepEqual(clean.favoriteRoomIds, ['cn-arrival-atrium', 'pd-project-command']);
    assert.deepEqual(clean.dismissedRecommendationIds, ['a', 'b']);
  });

  it('sanitizes only supplied preference fields for atomic cross-tab updates', () => {
    const patch = sanitizePersonalizationPrefsPatch({
      availability: 'busy',
      presenceVisibility: 'team',
      vehicleSpeedEffects: false,
      unknownPreference: 'ignore-me',
    });
    assert.deepEqual(patch, {
      availability: 'busy',
      presenceVisibility: 'team',
      vehicleSpeedEffects: false,
    });
    assert.deepEqual(sanitizePersonalizationPrefsPatch({}), {});
    assert.deepEqual(sanitizePersonalizationPrefsPatch(['invalid']), {});
  });

  it('parses malformed JSON gracefully back to defaults', () => {
    const parsed = parsePersonalizationPrefs('{not-json');
    assert.equal(parsed.preferredStartDistrict, 'central-nexus');
    assert.equal(parsed.avatarColorHex, AVATAR_COAT_PALETTE[2]);
    assert.equal(parsed.vehicleSpeedEffects, true, 'legacy preferences default to the new effect enabled');
  });

  it('toggles valid favorite rooms and ignores unknown room ids', () => {
    const added = toggleFavoriteRoom([], 'cn-arrival-atrium');
    assert.deepEqual(added, ['cn-arrival-atrium']);
    const ignored = toggleFavoriteRoom(added, 'ghost-room-xyz');
    assert.deepEqual(ignored, ['cn-arrival-atrium']);
    const removed = toggleFavoriteRoom(added, 'cn-arrival-atrium');
    assert.deepEqual(removed, []);
  });

  it('validates workspace restore snapshots and rejects protocol-relative routes', () => {
    assert.equal(parseWorkspaceRestoreSnapshot(JSON.stringify({ lastRoute: '//evil.example' })), null);
    const snap = parseWorkspaceRestoreSnapshot(
      JSON.stringify({
        lastRoute: '/projects/kestrel?tab=tasks',
        lastRoomId: 'pd-project-command',
        projectTabs: { kestrel: 'tasks', bad: 'has space!' },
        dashboardStatusFilter: 'in_progress',
      }),
    );
    assert.ok(snap);
    assert.equal(snap.lastRoute, '/projects/kestrel?tab=tasks');
    assert.equal(snap.lastRoomId, 'pd-project-command');
    assert.deepEqual(snap.projectTabs, { kestrel: 'tasks' });
    assert.equal(snap.dashboardStatusFilter, 'in_progress');
  });

  it('computes explainable, priority-ordered, dismissible adaptive recommendations', () => {
    const fakeProject = {
      slug: 'alpha-build',
      name: 'Alpha Build',
      openTaskCount: 3,
    } as ProjectSummary;

    const recs = computeAdaptiveRecommendations({
      enabled: true,
      dismissedIds: ['notif:unread:2'],
      unreadNotifications: 2,
      assignedTasks: [
        { id: 't1', title: 'Audit auth flow', status: 'in_progress', projectSlug: 'alpha-build', projectName: 'Alpha Build' },
      ],
      recentProjects: [fakeProject],
      recentRoomIds: ['cn-arrival-atrium'],
      favoriteRoomIds: ['pd-project-command'],
    });

    assert.ok(recs.length >= 2);
    assert.equal(recs[0]?.id, 'task:t1'); // unread notif was dismissed
    assert.match(recs[0]?.reason ?? '', /Alpha Build/);
    assert.equal(recs.some((r) => r.id === 'notif:unread:2'), false);

    const disabled = computeAdaptiveRecommendations({
      enabled: false,
      dismissedIds: [],
      unreadNotifications: 5,
      assignedTasks: [],
      recentProjects: [fakeProject],
      recentRoomIds: [],
      favoriteRoomIds: [],
    });
    assert.deepEqual(disabled, []);
  });

  it('classifies, deduplicates, and filters dismissed notifications into priority groups', () => {
    assert.equal(classifyNotificationPriority('task_assigned'), 'action');
    assert.equal(classifyNotificationPriority('discussion_reply'), 'collaboration');
    assert.equal(classifyNotificationPriority('system_digest'), 'updates');

    const base: Omit<NotificationItem, 'id' | 'type' | 'content' | 'linkPath'> = {
      userId: 'u1',
      readAt: null,
      createdAt: new Date().toISOString(),
    };
    const items: NotificationItem[] = [
      { ...base, id: 'n1', type: 'invitation', content: 'Join Kestrel', linkPath: '/projects/kestrel' },
      { ...base, id: 'n2', type: 'invitation', content: 'join kestrel', linkPath: '/projects/kestrel' }, // dup
      { ...base, id: 'n3', type: 'discussion_reply', content: 'New reply on task', linkPath: '/projects/kestrel?tab=tasks' },
      { ...base, id: 'n4', type: 'system', content: 'Milestone shipped', linkPath: '/projects/kestrel' },
      { ...base, id: 'n5', type: 'system', content: 'Dismissed update', linkPath: '/projects/kestrel' },
    ];

    const groups = prioritizeAndDedupeNotifications(items, new Set(['n5']));
    assert.deepEqual(groups.map((g) => g.bucket), ['action', 'collaboration', 'updates']);
    assert.equal(groups[0]?.items.length, 1); // duplicate collapsed
    assert.equal(groups[2]?.items.length, 1); // dismissed excluded
  });
});
