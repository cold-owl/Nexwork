import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildAtriumLocationId,
  buildBuildingId,
  buildExteriorLocationId,
  buildPlazaLocationId,
  buildTransitConcourseLocationId,
  buildTransitPlatformLocationId,
  formatParticipantLocationLabel,
  isValidPhysicalLocationId,
  parseNonRoomPhysicalLocationId,
  resolveParticipantLocationTarget,
  resolvePhysicalWorldLocation,
} from './worldLocationIdentity.ts';
import {
  NOCTURNE_ENDPOINT_ROOMS,
  getConcreteNavigationRoute,
  getEndpointRoomByRoomId,
} from './nocturneEndpointRegistry.ts';
import { locatePlayerInWorld, MEGABUILDING_SPECS, getPlazaSpawnWorld } from './nocturneBuildingSpecs.ts';
import { getStationByDistrict } from './nocturneTransit.ts';
import { parseAndValidateClientMessage } from './nocturneRealtime.ts';
import { DRAFTWORK_CAFETERIA_ID } from './draftworkCafeteria.ts';
import { DRAFTWORK_PARK_ID } from './draftworkPark.ts';

describe('Authoritative physical World location identity', () => {
  it('resolves registered workrooms strictly by canonical roomId even if display labels change', () => {
    const room = getEndpointRoomByRoomId('pd-discovery-gallery');
    assert.ok(room, 'expected canonical room pd-discovery-gallery');

    const originalName = room.roomName;
    try {
      // Simulate renaming the room's displayed label at runtime
      room.roomName = 'Renamed Innovation Showcase Hall (v2)!';

      const worldLoc = resolvePhysicalWorldLocation({
        districtId: room.districtId,
        insideBuilding: true,
        roomId: room.roomId,
        buildingId: room.buildingId,
        floorIndex: room.floorIndex,
      });

      assert.equal(worldLoc.locationId, 'pd-discovery-gallery');
      assert.equal(worldLoc.locationKind, 'room');
      assert.equal(worldLoc.districtId, 'project-district');
      assert.equal(worldLoc.buildingId, 'bldg-project-district');
      assert.equal(worldLoc.isRegisteredRoom, true);

      const joinTarget = resolveParticipantLocationTarget({
        roomId: worldLoc.locationId,
        districtId: worldLoc.districtId,
        locationKind: worldLoc.locationKind,
        buildingId: worldLoc.buildingId,
      });

      assert.equal(joinTarget.ok, true);
      if (joinTarget.ok && joinTarget.kind === 'room') {
        assert.equal(joinTarget.locationId, 'pd-discovery-gallery');
        assert.equal(joinTarget.room.roomId, 'pd-discovery-gallery');
        assert.equal(joinTarget.route, getConcreteNavigationRoute(room));
        assert.equal(joinTarget.travelMode, 'room');
        assert.ok(joinTarget.label.includes('Renamed Innovation Showcase Hall (v2)!'));
      }

      // A slugified version of either the old or new display label MUST NOT resolve
      const legacySlug = resolveParticipantLocationTarget({
        roomId: 'project-discovery-gallery',
        districtId: 'project-district',
      });
      assert.equal(legacySlug.ok, false);
      if (!legacySlug.ok) {
        assert.equal(legacySlug.reason, 'unknown-location');
      }

      const renamedSlug = resolveParticipantLocationTarget({
        roomId: 'renamed-innovation-showcase-hall-v2',
        districtId: 'project-district',
      });
      assert.equal(renamedSlug.ok, false);
    } finally {
      room.roomName = originalName;
    }
  });

  it('keeps every registered endpoint room resolvable via canonical roomId and matches building specs', () => {
    for (const r of NOCTURNE_ENDPOINT_ROOMS) {
      assert.equal(isValidPhysicalLocationId(r.roomId), true, `invalid canonical roomId: ${r.roomId}`);
      const resolved = resolveParticipantLocationTarget({
        roomId: r.roomId,
        districtId: r.districtId,
      });
      assert.equal(resolved.ok, true, `failed to resolve ${r.roomId}`);
      if (resolved.ok) {
        assert.equal(resolved.kind, 'room');
        assert.equal(resolved.locationId, r.roomId);
        assert.equal(resolved.districtId, r.districtId);
        assert.equal(resolved.buildingId, r.buildingId);
        assert.ok(resolved.route && resolved.route.startsWith('/'));
      }
    }

    // Check every megabuilding plaza spawn resolves outside as a navigable plaza with no app route
    for (const b of MEGABUILDING_SPECS) {
      const spawn = getPlazaSpawnWorld(b.districtId);
      const loc = locatePlayerInWorld(spawn.x, spawn.y, spawn.z);
      assert.equal(loc.insideBuilding, false);
      assert.equal(loc.roomId, null);

      const resolved = resolvePhysicalWorldLocation({
        districtId: loc.districtId,
        insideBuilding: loc.insideBuilding,
        roomId: loc.roomId,
        buildingId: loc.buildingId,
        floorIndex: loc.floorIndex,
        playerY: spawn.y,
        nearPlaza: loc.nearPlaza,
      });
      assert.equal(resolved.locationKind, loc.nearPlaza ? 'plaza' : 'exterior');
      assert.equal(resolved.isRegisteredRoom, false);
      assert.equal(resolved.districtId, loc.districtId);
    }
  });

  it('preserves dedicated Cafeteria and Park identities in physical and participant location resolution', () => {
    const cafe = resolvePhysicalWorldLocation({
      districtId: 'commons',
      insideBuilding: true,
      roomId: DRAFTWORK_CAFETERIA_ID,
      buildingId: buildBuildingId('commons'),
      floorIndex: 0,
    });
    assert.equal(cafe.locationId, DRAFTWORK_CAFETERIA_ID);
    assert.equal(cafe.locationKind, 'atrium');
    assert.equal(cafe.districtId, 'commons');
    assert.equal(cafe.buildingId, buildBuildingId('commons'));
    const cafeTarget = resolveParticipantLocationTarget({
      roomId: cafe.locationId,
      districtId: cafe.districtId,
      locationKind: cafe.locationKind,
      buildingId: cafe.buildingId,
    });
    assert.equal(cafeTarget.ok, true);
    if (cafeTarget.ok) {
      assert.equal(cafeTarget.locationId, DRAFTWORK_CAFETERIA_ID);
      assert.ok(cafeTarget.label.includes('Cafeteria'));
      assert.equal(cafeTarget.route, null);
    }

    const park = resolvePhysicalWorldLocation({
      districtId: 'commons',
      insideBuilding: false,
      playerY: 0,
      nearPlaza: true,
    });
    assert.equal(park.locationId, DRAFTWORK_PARK_ID);
    assert.equal(park.locationKind, 'plaza');
    const parkTarget = resolveParticipantLocationTarget({
      roomId: park.locationId,
      districtId: park.districtId,
      locationKind: park.locationKind,
    });
    assert.equal(parkTarget.ok, true);
    if (parkTarget.ok) {
      assert.equal(parkTarget.locationId, DRAFTWORK_PARK_ID);
      assert.ok(parkTarget.label.includes('Draftwork Park'));
      assert.equal(parkTarget.route, null);
    }
  });

  it('assigns deterministic canonical IDs outside registered workrooms and separates app route identity', () => {
    const station = getStationByDistrict('project-district');

    const atrium = resolvePhysicalWorldLocation({
      districtId: 'project-district',
      insideBuilding: true,
      roomId: null,
      buildingId: buildBuildingId('project-district'),
      floorIndex: 0,
    });
    assert.equal(atrium.locationId, buildAtriumLocationId('project-district'));
    assert.equal(atrium.locationKind, 'atrium');
    assert.equal(atrium.isRegisteredRoom, false);

    const plaza = resolvePhysicalWorldLocation({
      districtId: 'central-nexus',
      insideBuilding: false,
      playerY: 0,
      nearPlaza: true,
    });
    assert.equal(plaza.locationId, buildPlazaLocationId('central-nexus'));
    assert.equal(plaza.locationKind, 'plaza');

    const concourse = resolvePhysicalWorldLocation({
      districtId: 'project-district',
      insideBuilding: false,
      playerY: -3.5,
      stationId: station.id,
      distToStationM: 12,
    });
    assert.equal(concourse.locationId, buildTransitConcourseLocationId(station.id));
    assert.equal(concourse.locationKind, 'transit-concourse');
    assert.equal(concourse.stationId, station.id);
    assert.equal(concourse.floorIndex, -1);

    const platform = resolvePhysicalWorldLocation({
      districtId: 'project-district',
      insideBuilding: false,
      playerY: 6.2,
      stationId: station.id,
      distToStationM: 18,
    });
    assert.equal(platform.locationId, buildTransitPlatformLocationId(station.id));
    assert.equal(platform.locationKind, 'transit-platform');
    assert.equal(platform.stationId, station.id);
    assert.equal(platform.floorIndex, 2);

    const exterior = resolvePhysicalWorldLocation({
      districtId: 'archive',
      insideBuilding: false,
      playerY: 0,
      nearPlaza: false,
    });
    assert.equal(exterior.locationId, buildExteriorLocationId('archive'));
    assert.equal(exterior.locationKind, 'exterior');

    // Joining each non-workroom participant location works in World without overriding app routes
    for (const loc of [atrium, plaza, concourse, platform, exterior]) {
      const target = resolveParticipantLocationTarget({
        roomId: loc.locationId,
        districtId: loc.districtId,
        locationKind: loc.locationKind,
        buildingId: loc.buildingId,
        stationId: loc.stationId,
      });
      assert.equal(target.ok, true, `expected ${loc.locationId} to be navigable`);
      if (target.ok) {
        assert.equal(target.kind, loc.locationKind);
        assert.equal(target.route, null, 'non-workroom locations must not carry app route identity');
        assert.equal(target.travelMode, 'plaza');
        assert.equal(target.districtId, loc.districtId);
        assert.ok(target.label.length > 0);
      }
    }

    assert.ok(formatParticipantLocationLabel({
      roomId: concourse.locationId,
      districtId: concourse.districtId,
    }).includes('Underground Concourse'));
  });

  it('fails safely on invalid districts, malformed IDs, unknown stations, and unknown room IDs', () => {
    const cases = [
      { roomId: 'cn-arrival-atrium', districtId: 'nonexistent-district', expected: 'invalid-district' },
      { roomId: 'Project Discovery Gallery', districtId: 'project-district', expected: 'invalid-location-id' },
      { roomId: '../traversal', districtId: 'central-nexus', expected: 'invalid-location-id' },
      { roomId: '', districtId: 'central-nexus', expected: 'invalid-location-id' },
      { roomId: 'does-not-exist-room', districtId: 'central-nexus', expected: 'unknown-location' },
      { roomId: 'plaza:fake-district', districtId: 'central-nexus', expected: 'unknown-location' },
      { roomId: 'transit:st-ghost:platform', districtId: 'central-nexus', expected: 'unknown-location' },
      { roomId: 'transit:st-central-nexus:roof', districtId: 'central-nexus', expected: 'unknown-location' },
    ] as const;

    for (const c of cases) {
      const res = resolveParticipantLocationTarget({ roomId: c.roomId, districtId: c.districtId });
      assert.equal(res.ok, false, `expected failure for ${c.roomId} in ${c.districtId}`);
      if (!res.ok) {
        assert.equal(res.reason, c.expected);
      }
    }

    assert.equal(parseNonRoomPhysicalLocationId('plaza:central-nexus')?.kind, 'plaza');
    assert.equal(parseNonRoomPhysicalLocationId('not-a-valid-location'), null);
    assert.equal(
      formatParticipantLocationLabel({ roomId: 'bad id!', districtId: 'not-a-district' }),
      'Unknown location',
    );
  });

  it('validates canonical location fields on realtime presence:move and room:join messages', () => {
    const validMove = parseAndValidateClientMessage(
      JSON.stringify({
        type: 'presence:move',
        x: 12,
        y: 0,
        z: 34,
        yaw: 1.5,
        districtId: 'project-district',
        roomId: 'pd-discovery-gallery',
        locationKind: 'room',
        buildingId: 'bldg-project-district',
      }),
    );
    assert.equal(validMove.ok, true);
    if (validMove.ok && validMove.message.type === 'presence:move') {
      assert.equal(validMove.message.roomId, 'pd-discovery-gallery');
      assert.equal(validMove.message.districtId, 'project-district');
      assert.equal(validMove.message.locationKind, 'room');
      assert.equal(validMove.message.buildingId, 'bldg-project-district');
      assert.equal(validMove.message.stationId, undefined);
    }

    const transitMove = parseAndValidateClientMessage(
      JSON.stringify({
        type: 'presence:move',
        x: 100,
        y: -3.5,
        z: -50,
        yaw: 0,
        districtId: 'project-district',
        roomId: 'transit:st-project-district:concourse',
        locationKind: 'transit-concourse',
        stationId: 'st-project-district',
      }),
    );
    assert.equal(transitMove.ok, true);
    if (transitMove.ok && transitMove.message.type === 'presence:move') {
      assert.equal(transitMove.message.roomId, 'transit:st-project-district:concourse');
      assert.equal(transitMove.message.locationKind, 'transit-concourse');
      assert.equal(transitMove.message.stationId, 'st-project-district');
    }

    // Non-canonical display labels sent as roomId are stripped to '' so servers preserve the last valid ID
    const labelMove = parseAndValidateClientMessage(
      JSON.stringify({
        type: 'presence:move',
        x: 0,
        y: 0,
        z: 0,
        yaw: 0,
        districtId: 'central-nexus',
        roomId: 'Arrival Atrium (Display Label!)',
        locationKind: 'invalid-kind',
        buildingId: '<b>bad</b>',
      }),
    );
    assert.equal(labelMove.ok, true);
    if (labelMove.ok && labelMove.message.type === 'presence:move') {
      assert.equal(labelMove.message.roomId, '');
      assert.equal(labelMove.message.locationKind, undefined);
      assert.equal(labelMove.message.buildingId, undefined);
    }

    // room:join preserves project scopes and district identifiers
    const projectJoin = parseAndValidateClientMessage(
      JSON.stringify({
        type: 'room:join',
        roomScope: 'project:kestrel-spatial-engine',
        districtId: 'project-district',
        roomId: 'pd-project-command',
        locationKind: 'room',
        buildingId: 'bldg-project-district',
      }),
    );
    assert.equal(projectJoin.ok, true);
    if (projectJoin.ok && projectJoin.message.type === 'room:join') {
      assert.equal(projectJoin.message.roomScope, 'project:kestrel-spatial-engine');
      assert.equal(projectJoin.message.districtId, 'project-district');
      assert.equal(projectJoin.message.roomId, 'pd-project-command');
      assert.equal(projectJoin.message.locationKind, 'room');
    }
  });

  it('guarantees SpatialWorldCanvas never slugifies resolvedRoomName into roomId', () => {
    const canvasSource = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/world/SpatialWorldCanvas.tsx'),
      'utf8',
    );
    assert.equal(
      /roomId:\s*\(resolvedRoomName/.test(canvasSource),
      false,
      'SpatialWorldCanvas must not derive roomId by slugifying resolvedRoomName',
    );
    assert.ok(
      canvasSource.includes('resolvePhysicalWorldLocation('),
      'SpatialWorldCanvas must use resolvePhysicalWorldLocation()',
    );
    assert.ok(
      canvasSource.includes('NOCTURNE_LOCAL_MOVE_EVENT'),
      'SpatialWorldCanvas must emit NOCTURNE_LOCAL_MOVE_EVENT',
    );
  });
});
