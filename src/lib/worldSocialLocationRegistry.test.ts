import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { MASTERPLAN_DISTRICTS } from './nocturneMasterplan.ts';
import { getMegabuildingSpec, getPlazaSpawnWorld } from './nocturneBuildingSpecs.ts';
import { MAGLEV_PLATFORM_Y, getStationByDistrict } from './nocturneTransit.ts';
import {
  extractProjectSlugFromScope,
  isPublicRoomScope,
  isValidPhysicalLocationId,
  isValidRoomScope,
} from './nocturneRealtime.ts';
import { parseNonRoomPhysicalLocationId } from './worldLocationIdentity.ts';
import { NOCTURNE_ENDPOINT_ROOMS } from './nocturneEndpointRegistry.ts';
import {
  WORLD_SOCIAL_LOCATIONS,
  buildProjectRoomScope,
  buildPublicDistrictRoomScope,
  getPublicSocialLocations,
  getSocialLocationById,
  getSocialLocationsByDistrict,
  getSocialLocationsByRoomScope,
  resolveProjectCollaborationLocation,
  validateWorldSocialLocationRegistry,
  type WorldSocialLocationDefinition,
} from './worldSocialLocationRegistry.ts';

describe('worldSocialLocationRegistry', () => {
  it('passes full registry validation with zero errors', () => {
    const result = validateWorldSocialLocationRegistry();
    assert.equal(result.valid, true, result.errors.join('\n'));
    assert.deepEqual(result.errors, []);
    assert.equal(result.count, WORLD_SOCIAL_LOCATIONS.length);
    assert.ok(result.count >= MASTERPLAN_DISTRICTS.length);
  });

  it('covers all 9 existing Nocturne masterplan districts with unique canonical IDs', () => {
    const ids = new Set<string>();
    const covered = new Set<string>();

    for (const loc of WORLD_SOCIAL_LOCATIONS) {
      assert.equal(ids.has(loc.id), false, `duplicate id ${loc.id}`);
      ids.add(loc.id);
      assert.equal(isValidPhysicalLocationId(loc.id), true, `invalid canonical id ${loc.id}`);
      assert.ok(parseNonRoomPhysicalLocationId(loc.id), `expected parseable non-room physical ID for ${loc.id}`);
      covered.add(loc.districtId);
    }

    for (const district of MASTERPLAN_DISTRICTS) {
      assert.equal(covered.has(district.id), true, `missing district ${district.id}`);
      assert.ok(getSocialLocationsByDistrict(district.id).length >= 1);
    }
  });

  it('reuses existing public room scopes and keeps access rules coherent', () => {
    const pub = getPublicSocialLocations();
    assert.equal(pub.length, WORLD_SOCIAL_LOCATIONS.length);

    for (const loc of pub) {
      assert.equal(isValidRoomScope(loc.roomScope), true);
      assert.equal(isPublicRoomScope(loc.roomScope), true);
      assert.equal(loc.roomScope, buildPublicDistrictRoomScope(loc.districtId));
      assert.equal(loc.access.requiresAuth, true);
      assert.equal(loc.access.requiresProjectMembership, false);
    }

    const nexusPeers = getSocialLocationsByRoomScope('public:central-nexus');
    assert.ok(nexusPeers.length >= 2);
  });

  it('derives plaza, atrium, and transit coordinates directly from world specs', () => {
    const academyPlaza = getSocialLocationById('plaza:the-academy');
    assert.ok(academyPlaza);
    const academySpawn = getPlazaSpawnWorld('the-academy');
    assert.equal(academyPlaza.coordinates.x, Number(academySpawn.x.toFixed(3)));
    assert.equal(academyPlaza.coordinates.y, Number(academySpawn.y.toFixed(3)));
    assert.equal(academyPlaza.coordinates.z, Number(academySpawn.z.toFixed(3)));
    assert.equal(academyPlaza.spawn.yawRad, Number(academySpawn.yaw.toFixed(3)));

    const nexusAtrium = getSocialLocationById('central-nexus:r:atrium');
    assert.ok(nexusAtrium);
    const nexusSpec = getMegabuildingSpec('central-nexus');
    assert.equal(nexusAtrium.coordinates.x, Number(nexusSpec.worldCenterX.toFixed(3)));
    assert.equal(nexusAtrium.coordinates.z, Number(nexusSpec.worldCenterZ.toFixed(3)));
    assert.equal(nexusAtrium.spawn.position.y, 0);

    const centralPlatform = getSocialLocationById('transit:st-central-nexus:platform');
    assert.ok(centralPlatform);
    const station = getStationByDistrict('central-nexus');
    assert.equal(centralPlatform.coordinates.x, Number(station.x.toFixed(3)));
    assert.equal(centralPlatform.coordinates.y, Number(MAGLEV_PLATFORM_Y.toFixed(3)));
    assert.equal(centralPlatform.coordinates.z, Number(station.z.toFixed(3)));
    assert.equal(centralPlatform.interactionType, 'transit');
    assert.equal(centralPlatform.linkedRoute, null);
  });

  it('resolves project collaboration locations using existing project:<slug> scopes', () => {
    assert.equal(buildProjectRoomScope('kestrel-spatial-engine'), 'project:kestrel-spatial-engine');
    assert.equal(buildProjectRoomScope(''), null);
    assert.equal(buildProjectRoomScope('bad slug!'), null);

    const projectLoc = resolveProjectCollaborationLocation('kestrel-spatial-engine', {
      displayName: 'Kestrel Studio Room',
    });
    assert.ok(projectLoc);
    assert.equal(projectLoc.displayName, 'Kestrel Studio Room');
    assert.equal(projectLoc.districtId, 'project-district');
    assert.equal(projectLoc.visibility, 'project-members');
    assert.equal(projectLoc.access.requiresAuth, true);
    assert.equal(projectLoc.access.requiresProjectMembership, true);
    assert.equal(extractProjectSlugFromScope(projectLoc.roomScope), 'kestrel-spatial-engine');
    assert.equal(projectLoc.linkedRoute, '/projects/kestrel-spatial-engine');

    const validation = validateWorldSocialLocationRegistry([projectLoc], {
      requireAllDistricts: false,
    });
    assert.equal(validation.valid, true, validation.errors.join('\n'));

    assert.equal(resolveProjectCollaborationLocation('   '), null);
    assert.equal(resolveProjectCollaborationLocation('has spaces'), null);
    assert.equal(resolveProjectCollaborationLocation('with_underscore'), null);
  });

  it('keeps nocturneEndpointRegistry separate from social World locations', () => {
    const endpointRoomIds = new Set(NOCTURNE_ENDPOINT_ROOMS.map((r) => r.roomId));
    assert.equal(endpointRoomIds.has('plaza:central-nexus'), false);
    assert.equal(endpointRoomIds.has('transit:st-central-nexus:platform'), false);
    assert.equal(endpointRoomIds.has('commons:r:atrium'), false);
  });

  it('rejects invalid registry definitions in validation', () => {
    const base: WorldSocialLocationDefinition = {
      ...WORLD_SOCIAL_LOCATIONS[0],
      id: 'plaza:central-nexus',
    };

    // Empty registry
    assert.equal(validateWorldSocialLocationRegistry([]).valid, false);

    // Missing district coverage
    const partial = validateWorldSocialLocationRegistry([base], { requireAllDistricts: true });
    assert.equal(partial.valid, false);
    assert.ok(partial.errors.some((e) => e.includes('Missing social World location coverage')));

    // Duplicate IDs
    const dup = validateWorldSocialLocationRegistry([base, { ...base }], {
      requireAllDistricts: false,
    });
    assert.equal(dup.valid, false);
    assert.ok(dup.errors.some((e) => e.includes('duplicate location ID')));

    // Bad district, out-of-bounds coords, NaN yaw, bad scope, unresolved route
    const malformed: WorldSocialLocationDefinition = {
      ...base,
      id: 'Invalid ID!',
      displayName: '   ',
      districtId: 'unknown-district' as WorldSocialLocationDefinition['districtId'],
      coordinates: { x: 99999, y: 0, z: 0 },
      spawn: { position: { x: Number.NaN, y: 0, z: 0 }, yawRad: Number.POSITIVE_INFINITY },
      interactionType: 'teleport' as WorldSocialLocationDefinition['interactionType'],
      visibility: 'public',
      access: { requiresAuth: true, requiresProjectMembership: true },
      roomScope: 'project:secret',
      linkedRoute: '/projects/:slug',
    };
    const badResult = validateWorldSocialLocationRegistry([malformed], {
      requireAllDistricts: false,
    });
    assert.equal(badResult.valid, false);
    assert.ok(badResult.errors.some((e) => e.includes('canonical ID')));
    assert.ok(badResult.errors.some((e) => e.includes('displayName')));
    assert.ok(badResult.errors.some((e) => e.includes('districtId')));
    assert.ok(badResult.errors.some((e) => e.includes('coordinates')));
    assert.ok(badResult.errors.some((e) => e.includes('spawn.position')));
    assert.ok(badResult.errors.some((e) => e.includes('spawn.yawRad')));
    assert.ok(badResult.errors.some((e) => e.includes('interactionType')));
    assert.ok(badResult.errors.some((e) => e.includes('public:*')));
    assert.ok(badResult.errors.some((e) => e.includes('project membership')));
    assert.ok(badResult.errors.some((e) => e.includes('linkedRoute')));

    // Protocol-relative & unrecognized routes
    for (const badRoute of ['//evil.example', '/nonexistent-route', '/communityx']) {
      const r = validateWorldSocialLocationRegistry([{ ...base, linkedRoute: badRoute }], {
        requireAllDistricts: false,
      });
      assert.equal(r.valid, false, `expected ${badRoute} to fail`);
    }

    // project-members missing membership requirement or wrong scope
    const badProjectLoc = validateWorldSocialLocationRegistry(
      [
        {
          ...base,
          id: 'project:alpha',
          visibility: 'project-members',
          access: { requiresAuth: false, requiresProjectMembership: false },
          roomScope: 'public:central-nexus',
        },
      ],
      { requireAllDistricts: false },
    );
    assert.equal(badProjectLoc.valid, false);
    assert.ok(badProjectLoc.errors.some((e) => e.includes('project:<slug>')));
    assert.ok(badProjectLoc.errors.some((e) => e.includes('require auth and project membership')));
  });
});
