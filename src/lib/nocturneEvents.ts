/**
 * NOCTURNE — Shared Spatial Event Bus & Typed Telemetry Snapshots.
 *
 * Pure TypeScript constants so SpatialWorldCanvas, IllustratedSpatialHud,
 * LandingPage, and CommandPalette communicate without coupling to legacy HUD code.
 */

import type { MasterplanDistrictId } from './nocturneMasterplan';
import type { PhysicalLocationKind } from './nocturneRealtime';

export const NOCTURNE_POINTER_LOCK_EVENT = 'draftwork:toggle-pointer-lock';
export const NOCTURNE_POINTER_LOCK_STATE_EVENT = 'draftwork:pointer-lock-state';
export const NOCTURNE_PROXIMITY_EVENT = 'draftwork:proximity-prompt';
export const NOCTURNE_MASTERPLAN_TRAVEL_EVENT = 'nocturne:masterplan-travel';
export const NOCTURNE_START_ROAM_EVENT = 'nocturne:start-roam';
export const NOCTURNE_STREAMING_SNAPSHOT_EVENT = 'nocturne:streaming-snapshot';
export const NOCTURNE_CHOREOGRAPHY_EXIT_EVENT = 'nocturne:choreography-exit';
export const NOCTURNE_INTERIOR_ANCHOR_EVENT = 'nocturne:interior-anchor';
export const NOCTURNE_CHOREOGRAPHY_STATE_EVENT = 'nocturne:choreography-state';
export const NOCTURNE_VIRTUAL_MOVE_EVENT = 'nocturne:virtual-move';
export const NOCTURNE_INTERACT_EVENT = 'nocturne:interact';
export const NOCTURNE_JUMP_EVENT = 'nocturne:jump';
export const NOCTURNE_DASH_EVENT = 'nocturne:dash';
export const NOCTURNE_TRANSFORM_EVENT = 'nocturne:transform-player-form';
export const NOCTURNE_FORM_STATE_EVENT = 'nocturne:player-form-state';
export const NOCTURNE_VEHICLE_BOOST_EVENT = 'nocturne:vehicle-boost';
export const NOCTURNE_AUDIO_PREFS_EVENT = 'nocturne:audio-prefs';

export interface PlayerFormStateEventDetail {
  form: 'character' | 'vehicle';
  transitioning: boolean;
}

export interface StartWorldRoamEventDetail {
  districtId?: MasterplanDistrictId;
}
export const NOCTURNE_ELEVATOR_COMMAND_EVENT = 'nocturne:elevator-command';
export const NOCTURNE_ORIENTATION_EVENT = 'nocturne:orientation-snapshot';
export const NOCTURNE_OPEN_TERMINAL_EVENT = 'nocturne:open-transit-terminal';
export const NOCTURNE_BOARD_TRANSIT_EVENT = 'nocturne:board-transit';
export const NOCTURNE_TRANSIT_JOURNEY_EVENT = 'nocturne:transit-journey';
export const NOCTURNE_TRANSIT_SKIP_EVENT = 'nocturne:transit-skip';
export const NOCTURNE_TRANSIT_STATUS_EVENT = 'nocturne:transit-status';
export const NOCTURNE_HOME_ROAM_EVENT = 'nocturne:home-roam';
export const NOCTURNE_ROOM_TRAVEL_EVENT = 'nocturne:room-travel';
export const NOCTURNE_TRANSITION_EVENT = 'nocturne:spatial-transition';
export const NOCTURNE_INTERACTION_STATE_EVENT = 'nocturne:interaction-state';
export const NOCTURNE_ATLAS_STATE_EVENT = 'nocturne:atlas-state';
export const NOCTURNE_ATLAS_COMMAND_EVENT = 'nocturne:atlas-command';
export const NOCTURNE_ATLAS_HOVER_EVENT = 'nocturne:atlas-hover';
export const NOCTURNE_OPEN_SETTINGS_EVENT = 'nocturne:open-settings';
export const NOCTURNE_SCROLL_EVENT = 'draftwork:scroll-progress';
export const NOCTURNE_RESET_WALL_VIEW_EVENT = 'nocturne:reset-wall-view';
export const NOCTURNE_CAMERA_PRESET_EVENT = 'nocturne:camera-preset';
export const NOCTURNE_CAMERA_STATE_EVENT = 'nocturne:camera-state';
export const NOCTURNE_LOCAL_MOVE_EVENT = 'nocturne:local-move';
export const NOCTURNE_WORLD_LEAVE_EVENT = 'nocturne:world-leave';
export const NOCTURNE_REMOTE_PARTICIPANTS_EVENT = 'nocturne:remote-participants';
export const NOCTURNE_REMOTE_POSITION_EVENT = 'nocturne:remote-position';
export const NOCTURNE_OPEN_COLLAB_EVENT = 'nocturne:open-collab';
export const NOCTURNE_ENTER_CAFETERIA_EVENT = 'nocturne:enter-cafeteria';
export const NOCTURNE_ENTER_PARK_EVENT = 'nocturne:enter-park';
export const NOCTURNE_ENTER_THEATRE_EVENT = 'nocturne:enter-theatre';
export const NOCTURNE_OPEN_SQUAD_STATION_EVENT = 'nocturne:open-squad-station';
export const NOCTURNE_OPEN_HIRING_HALL_EVENT = 'nocturne:open-hiring-hall';
export const NOCTURNE_OPEN_THEATRE_EVENT = 'nocturne:open-theatre';
export const NOCTURNE_APPROACH_PARTICIPANT_EVENT = 'nocturne:approach-participant';
export const NOCTURNE_OPEN_CUSTOMIZATION_EVENT = 'nocturne:open-customization';
export const NOCTURNE_PRESENCE_CORRECTION_EVENT = 'nocturne:presence-correction';

export interface OpenCustomizationEventDetail {
  tab?: 'character' | 'vehicle';
}

export interface PresenceCorrectionEventDetail {
  x: number;
  y: number;
  z: number;
  yaw: number;
  reason: string;
}

export interface OpenSquadStationEventDetail {
  tab?: 'roles' | 'guilds' | 'projects' | 'manage';
  notice?: string;
}

export interface OpenHiringHallEventDetail {
  tab?: 'opportunities' | 'talent' | 'organizations' | 'post' | 'applications';
  notice?: string;
}

export interface OpenTheatreEventDetail {
  tab?: 'stage' | 'schedule' | 'attendees' | 'announcements';
  eventId?: string;
  notice?: string;
}

export interface OpenCollabEventDetail {
  tab?: 'room' | 'people' | 'me';
  prefill?: string;
  notice?: string;
  selectedUserId?: string;
  selectedUsername?: string;
  source?: 'avatar' | 'panel' | 'event';
}

export interface ApproachParticipantEventDetail {
  x: number;
  y: number;
  z: number;
  districtId: MasterplanDistrictId;
  roomId?: string;
}

export interface LocalMoveEventDetail {
  x: number;
  y: number;
  z: number;
  yaw: number;
  districtId: MasterplanDistrictId;
  /** Canonical physical location/room ID (never derived from display labels). */
  roomId: string;
  locationKind: PhysicalLocationKind;
  buildingId?: string;
  stationId?: string;
  form?: 'character' | 'vehicle';
  vx?: number;
  vy?: number;
  vz?: number;
  vehicleSpeedMps?: number;
}

export type CameraPresetCommandAction =
  | 'establishing'
  | 'entry'
  | 'hud'
  | 'workstation'
  | 'inspection'
  | 'exit'
  | 'return'
  | 'exit-building';

export interface CameraPresetCommandDetail {
  preset: CameraPresetCommandAction;
  roomId?: string;
}

export interface CameraStateSnapshot {
  inBuilding: boolean;
  districtId: MasterplanDistrictId | null;
  roomId: string | null;
  activePreset: 'establishing' | 'entry' | 'hud' | 'workstation' | 'inspection' | 'exit' | 'free';
  canReturn: boolean;
  transitioning: boolean;
  inspectionLabel?: string;
}

export type SpatialUIVisibilityMode =
  | 'CITY_ATLAS'
  | 'BUILDING_APPROACH'
  | 'BUILDING_OVERVIEW'
  | 'ROOM_ENTRY'
  | 'ROOM_ACTIVE'
  | 'OBJECT_INTERACTION'
  | 'FOCUSED_WORKSPACE'
  | 'ROOM_EXIT';

export interface AtlasStateSnapshot {
  state:
    | 'CITY_ATLAS'
    | 'BUILDING_HOVER'
    | 'BUILDING_SELECTED'
    | 'BUILDING_APPROACH'
    | 'BUILDING_OVERVIEW'
    | 'FLOOR_SELECTION'
    | 'ROOM_SELECTION'
    | 'ROOM_ENTRY'
    | 'FIRST_PERSON_INTERIOR'
    | 'RETURN_TO_BUILDING'
    | 'RETURN_TO_ATLAS';
  uiMode: SpatialUIVisibilityMode;
  hoveredDistrictId: MasterplanDistrictId | null;
  selectedDistrictId: MasterplanDistrictId | null;
  selectedFloorIndex: number;
  selectedRoomId: string | null;
  activeBuildingName: string | null;
  activeRoomName: string | null;
  progress: number;
}

export interface AtlasHoverPayload {
  districtId: MasterplanDistrictId | null;
  x: number;
  y: number;
}

export interface AtlasCommandDetail {
  type:
    | 'select-building'
    | 'hover-building'
    | 'set-floor'
    | 'set-room'
    | 'enter-room'
    | 'return-building'
    | 'return-atlas'
    | 'open-workspace'
    | 'close-workspace'
    | 'cancel';
  districtId?: MasterplanDistrictId;
  floorIndex?: number;
  roomId?: string;
  route?: string;
}

export type InteractableKind =
  | 'door'
  | 'elevator-call'
  | 'elevator-panel'
  | 'workstation'
  | 'display'
  | 'route-portal'
  | 'transit-terminal'
  | 'maglev-board'
  | 'pod-board'
  | 'social';

export interface NearbyInteractableSnapshot {
  id: string;
  kind: InteractableKind;
  label: string;
  roomId?: string;
  subtitle?: string;
  actionLabel: string;
  distanceM: number;
  districtId: MasterplanDistrictId;
  route?: string;
  doorId?: string;
  elevatorId?: string;
  targetFloor?: number;
  stationId?: string;
  podStopId?: string;
  destinationStationId?: string;
  lineId?: 'core-loop' | 'horizon-spur';
}

export interface ElevatorHudState {
  elevatorId: string;
  label: string;
  currentFloor: number;
  targetFloor: number;
  moving: boolean;
  doorOpen: boolean;
  floors: Array<{ index: number; label: string; elevationY: number }>;
}

export interface TransitJourneySnapshot {
  active: boolean;
  mode: 'maglev' | 'pod';
  lineName: string;
  fromName: string;
  toName: string;
  toStationId: string;
  progress: number;
  etaSec: number;
}

export interface TransitBoardRequest {
  mode: 'maglev' | 'pod';
  fromStationId: string;
  toStationId: string;
  lineId?: 'core-loop' | 'horizon-spur';
}

export interface TransitLiveStatusSnapshot {
  activeStationId: string | null;
  trains: Array<{
    trainId: string;
    lineId: 'core-loop' | 'horizon-spur';
    lineName: string;
    nextStationId: string;
    nextStationName: string;
    etaSec: number;
    stoppedAtStationId: string | null;
    doorsOpen: boolean;
  }>;
  discoveredStationIds: string[];
}

export interface NocturneOrientationSnapshot {
  cameraMode: 'first-person' | 'third-person' | 'orbit';
  districtId: MasterplanDistrictId;
  districtName: string;
  buildingId?: string | null;
  buildingName: string | null;
  floorIndex: number;
  floorLabel: string;
  locationId?: string;
  locationKind?: PhysicalLocationKind;
  stationId?: string | null;
  roomName: string | null;
  insideBuilding: boolean;
  grounded: boolean;
  playerX: number;
  playerY: number;
  playerZ: number;
  headingDeg: number;
  nearbyInteractable: NearbyInteractableSnapshot | null;
  activeElevator: ElevatorHudState | null;
  speedMps: number;
  isRunning: boolean;
  pointerLocked: boolean;
}

export interface SpatialTransitionSnapshot {
  type: 'environmental' | 'unfold' | 'display' | 'focused' | 'micro';
  phase: 'idle' | 'transitioning' | 'settling' | 'complete';
  label: string;
  toDistrictId: MasterplanDistrictId;
  progress: number;
}

export interface SpatialInteractionStateSnapshot {
  id: string;
  state: 'idle' | 'hover' | 'focus' | 'selected' | 'activated' | 'loading' | 'completed' | 'disabled' | 'error';
  label: string;
}

