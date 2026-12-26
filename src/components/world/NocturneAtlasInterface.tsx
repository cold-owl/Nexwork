import { useEffect, useMemo, useState } from 'react';
import { useWorld } from '../../app/WorldContext';
import { useSpatial } from '../../app/SpatialContext';
import {
  NOCTURNE_ATLAS_COMMAND_EVENT,
  NOCTURNE_ATLAS_STATE_EVENT,
  NOCTURNE_HOME_ROAM_EVENT,
  NOCTURNE_MASTERPLAN_TRAVEL_EVENT,
  type AtlasCommandDetail,
  type AtlasStateSnapshot,
} from '../../lib/nocturneEvents';
import { getAtlasBuildings } from '../../lib/nocturneAtlas';

const INITIAL_ATLAS_STATE: AtlasStateSnapshot = {
  state: 'CITY_ATLAS',
  uiMode: 'CITY_ATLAS',
  hoveredDistrictId: null,
  selectedDistrictId: null,
  selectedFloorIndex: 0,
  selectedRoomId: null,
  activeBuildingName: null,
  activeRoomName: null,
  progress: 1,
};

function sendAtlasCommand(detail: AtlasCommandDetail) {
  window.dispatchEvent(new CustomEvent<AtlasCommandDetail>(NOCTURNE_ATLAS_COMMAND_EVENT, { detail }));
}

export default function NocturneAtlasInterface() {
  const [snapshot, setSnapshot] = useState<AtlasStateSnapshot>(INITIAL_ATLAS_STATE);
  const { viewMode, setViewMode, setWorkspaceMode, workspaceMode } = useWorld();
  const { updateRenderSettings } = useSpatial();

  useEffect(() => {
    const onState = (event: Event) => {
      const detail = (event as CustomEvent<AtlasStateSnapshot>).detail;
      if (detail) setSnapshot(detail);
    };
    window.addEventListener(NOCTURNE_ATLAS_STATE_EVENT, onState);
    return () => window.removeEventListener(NOCTURNE_ATLAS_STATE_EVENT, onState);
  }, []);

  const building = useMemo(
    () => getAtlasBuildings().find((item) => item.districtId === snapshot.selectedDistrictId) ?? null,
    [snapshot.selectedDistrictId],
  );
  const hoveredBuilding = useMemo(
    () => getAtlasBuildings().find((item) => item.districtId === snapshot.hoveredDistrictId) ?? null,
    [snapshot.hoveredDistrictId],
  );
  const floor = building?.floors.find((item) => item.index === snapshot.selectedFloorIndex) ?? building?.floors[0] ?? null;
  const selectedRoom = floor?.rooms.find((item) => item.roomId === snapshot.selectedRoomId) ?? floor?.rooms[0] ?? null;

  const walkCity = () => {
    setViewMode('district');
    setWorkspaceMode('explore');
    updateRenderSettings({ cameraMode: 'first-person' });
    window.dispatchEvent(new CustomEvent(NOCTURNE_HOME_ROAM_EVENT, { detail: { active: true } }));
    window.dispatchEvent(new CustomEvent(NOCTURNE_MASTERPLAN_TRAVEL_EVENT, { detail: { districtId: 'central-nexus' } }));
  };

  // In exploration mode keep a reliable way back to the city map. Without this,
  // WALK CITY switched viewMode to district and permanently hid the only Atlas controls.
  if (viewMode !== 'overview') {
    if (workspaceMode !== 'explore') return null;
    return (
      <div className="pointer-events-none fixed inset-0 z-40">
        <div className="pointer-events-auto absolute left-4 top-4">
          <button
            type="button"
            onClick={() => {
              window.dispatchEvent(new CustomEvent(NOCTURNE_HOME_ROAM_EVENT, { detail: { active: false } }));
              setViewMode('overview');
              updateRenderSettings({ cameraMode: 'orbit' });
            }}
            className="h-9 px-3 border border-white/25 bg-[#0b1019]/90 text-white text-[10px] font-mono tracking-[0.12em] hover:border-white/60 transition-colors"
          >
            RETURN TO CITY ATLAS
          </button>
        </div>
      </div>
    );
  }

  if (snapshot.state === 'FIRST_PERSON_INTERIOR') {
    return (
      <div className="pointer-events-none fixed inset-0 z-40">
        <div className="pointer-events-auto absolute left-4 top-4 flex items-center gap-2">
          <button
            type="button"
            onClick={() => sendAtlasCommand({ type: 'return-building', districtId: snapshot.selectedDistrictId ?? undefined })}
            className="h-9 px-3 bg-[#0b1019]/90 border border-white/20 text-white text-[10px] font-mono tracking-[0.12em] hover:border-white/55 transition-colors"
          >
            ← BUILDING EXTERIOR
          </button>
        </div>
      </div>
    );
  }

  if (snapshot.state === 'CITY_ATLAS' || snapshot.state === 'BUILDING_HOVER') {
    return (
      <div className="pointer-events-none fixed inset-0 z-40">
        <div className="pointer-events-auto absolute left-5 bottom-5 sm:left-8 sm:bottom-8 flex flex-col gap-2">
          <span className="font-mono text-[9px] tracking-[0.2em] uppercase text-white/65 drop-shadow">
            NOCTURNE / CITY ATLAS
          </span>
          {hoveredBuilding ? (
            <span className="text-[13px] font-display text-white drop-shadow">
              {hoveredBuilding.name}
              <span className="ml-2 font-mono text-[9px] tracking-wide text-white/55">
                {hoveredBuilding.districtName.toUpperCase()}
              </span>
            </span>
          ) : null}
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={walkCity}
              className="h-9 px-3 border border-white/35 bg-[#0b1019]/70 text-white text-[10px] font-mono tracking-[0.12em] hover:bg-[#182334]/90 hover:border-white/70 transition-colors"
            >
              WALK CITY
            </button>
            <span className="font-mono text-[9px] text-white/70 drop-shadow hidden sm:inline">
              SELECT A BUILDING · DRAG TO ORBIT · SCROLL TO ZOOM
            </span>
          </div>
        </div>
      </div>
    );
  }

  if (!building || !floor || !['BUILDING_OVERVIEW', 'FLOOR_SELECTION', 'ROOM_SELECTION'].includes(snapshot.state)) {
    return null;
  }

  const chooseFloor = (floorIndex: number) =>
    sendAtlasCommand({ type: 'set-floor', districtId: building.districtId, floorIndex });
  const chooseRoom = (roomId: string) =>
    sendAtlasCommand({ type: 'set-room', districtId: building.districtId, roomId });

  return (
    <div className="pointer-events-none fixed inset-0 z-40">
      <aside
        aria-label={building.name + ' building controls'}
        className="pointer-events-auto absolute right-4 top-1/2 -translate-y-1/2 w-[min(350px,calc(100vw-2rem))] max-h-[min(78vh,760px)] flex flex-col bg-[#0b1019]/95 border border-white/15 text-white shadow-2xl backdrop-blur-xl sm:right-7"
      >
        <div className="px-5 pt-5 pb-4 border-b border-white/10">
          <div className="flex items-center justify-between gap-3">
            <span className="font-mono text-[9px] tracking-[0.2em] text-white/50">
              {building.code} / {building.districtName.toUpperCase()}
            </span>
            <button
              type="button"
              onClick={() => sendAtlasCommand({ type: 'return-atlas', districtId: building.districtId })}
              className="font-mono text-[9px] tracking-[0.12em] text-white/55 hover:text-white transition-colors"
            >
              CITY ATLAS ↗
            </button>
          </div>
          <h2 className="mt-2 font-display text-[21px] leading-tight tracking-[-0.025em]">{building.name}</h2>
          <p className="mt-2 text-[11px] leading-relaxed text-white/65">{building.description}</p>
          <div className="mt-3 font-mono text-[9px] tracking-[0.12em] text-white/45">
            {building.primaryFunction.toUpperCase()} · {building.floors.length} FLOORS · {building.totalRooms} ROOMS
          </div>
        </div>

        <div className="px-5 py-3 border-b border-white/10">
          <div className="mb-2 font-mono text-[9px] tracking-[0.16em] text-white/45">FLOOR</div>
          <div className="flex flex-wrap gap-1.5">
            {building.floors.map((item) => (
              <button
                key={item.index}
                type="button"
                onClick={() => chooseFloor(item.index)}
                aria-pressed={item.index === floor.index}
                className={`min-w-10 h-8 px-2 border font-mono text-[10px] transition-colors ${
                  item.index === floor.index
                    ? 'border-white/75 bg-white/15 text-white'
                    : 'border-white/15 text-white/55 hover:border-white/40 hover:text-white'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>

        <div className="px-5 py-3 min-h-0 overflow-y-auto">
          <div className="mb-2 flex items-center justify-between">
            <span className="font-mono text-[9px] tracking-[0.16em] text-white/45">ROOMS / {floor.label.toUpperCase()}</span>
            <span className="font-mono text-[9px] text-white/35">{floor.rooms.length}</span>
          </div>
          <div className="space-y-1">
            {floor.rooms.map((room) => (
              <button
                key={room.roomId}
                type="button"
                onClick={() => chooseRoom(room.roomId)}
                aria-pressed={room.roomId === selectedRoom?.roomId}
                className={`w-full px-3 py-2.5 border text-left transition-colors ${
                  room.roomId === selectedRoom?.roomId
                    ? 'border-white/55 bg-white/10'
                    : 'border-white/10 hover:border-white/30 hover:bg-white/5'
                }`}
              >
                <span className="block text-[11px] font-medium text-white">{room.name}</span>
                <span className="mt-1 block text-[9px] leading-relaxed text-white/45">{room.purpose}</span>
              </button>
            ))}
          </div>
        </div>

        <div className="px-5 py-4 border-t border-white/10 flex items-center gap-2">
          <button
            type="button"
            disabled={!selectedRoom}
            onClick={() => selectedRoom && sendAtlasCommand({ type: 'enter-room', districtId: building.districtId, roomId: selectedRoom.roomId })}
            className="flex-1 h-9 bg-white text-[#0b1019] text-[10px] font-mono tracking-[0.12em] font-semibold hover:bg-white/85 disabled:opacity-40 transition-colors"
          >
            ENTER ROOM
          </button>
          <button
            type="button"
            disabled={!selectedRoom}
            onClick={() => selectedRoom && sendAtlasCommand({ type: 'open-workspace', districtId: building.districtId, roomId: selectedRoom.roomId, route: selectedRoom.route })}
            className="h-9 px-3 border border-white/20 text-white/75 text-[10px] font-mono tracking-wide hover:border-white/55 hover:text-white disabled:opacity-40 transition-colors"
          >
            OPEN APP
          </button>
        </div>
      </aside>
    </div>
  );
}
