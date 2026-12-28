import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeft, LogOut, Maximize2, Minimize2, RotateCcw } from 'lucide-react';
import type { SpatialHudSurfaceSpec } from '../../lib/spatialHudSurface';
import {
  NOCTURNE_CAMERA_PRESET_EVENT,
  NOCTURNE_CAMERA_STATE_EVENT,
  NOCTURNE_RESET_WALL_VIEW_EVENT,
  type CameraPresetCommandAction,
  type CameraPresetCommandDetail,
  type CameraStateSnapshot,
} from '../../lib/nocturneEvents';

interface SpatialHudSurfaceRegistryValue {
  registerSurfaceElement: (surfaceId: string, element: HTMLDivElement | null) => void;
  getSurfaceElement: (surfaceId: string) => HTMLDivElement | null;
  registryVersion: number;
}

const SpatialHudSurfaceContext = createContext<SpatialHudSurfaceRegistryValue>({
  registerSurfaceElement: () => {},
  getSurfaceElement: () => null,
  registryVersion: 0,
});

/**
 * @deprecated Retired from active app shell in Diegetic Workspace Phase 1.
 * Live React routes are no longer mounted into Three.js `CSS3DObject` hosts.
 * `SpatialCameraPresetBar` in this file remains active for room camera presets.
 */
export function SpatialHudSurfaceProvider({ children }: { children: ReactNode }) {
  const elementsRef = useRef<Map<string, HTMLDivElement>>(new Map());
  const [registryVersion, setRegistryVersion] = useState(0);

  const registerSurfaceElement = useCallback(
    (surfaceId: string, element: HTMLDivElement | null) => {
      const prev = elementsRef.current.get(surfaceId) ?? null;
      if (prev === element) return;
      if (element) {
        elementsRef.current.set(surfaceId, element);
      } else {
        elementsRef.current.delete(surfaceId);
      }
      setRegistryVersion((v) => v + 1);
    },
    [],
  );

  const getSurfaceElement = useCallback((surfaceId: string): HTMLDivElement | null => {
    return elementsRef.current.get(surfaceId) ?? null;
  }, []);

  const value = useMemo(
    () => ({ registerSurfaceElement, getSurfaceElement, registryVersion }),
    [registerSurfaceElement, getSurfaceElement, registryVersion],
  );

  return (
    <SpatialHudSurfaceContext.Provider value={value}>
      {children}
    </SpatialHudSurfaceContext.Provider>
  );
}

export function useSpatialHudSurfaceRegistry(): SpatialHudSurfaceRegistryValue {
  return useContext(SpatialHudSurfaceContext);
}

interface SpatialHudPortalProps {
  spec: SpatialHudSurfaceSpec;
  roomLabel: string;
  floorLabel: string;
  bayLabel: string;
  economyLabel: string | null;
  noticeBanner: ReactNode;
  scrollRef: RefObject<HTMLDivElement | null>;
  children: ReactNode;
}

/**
 * @deprecated Retired in Diegetic Workspace Phase 1 — do not mount live React pages
 * inside CSS3D geometry. Ordinary responsive React DOM routes render directly inside
 * `ArchitecturalRoomStage`.
 */
export function SpatialHudPortal({
  spec,
  roomLabel,
  floorLabel,
  bayLabel,
  economyLabel,
  noticeBanner,
  scrollRef,
  children,
}: SpatialHudPortalProps) {
  const { getSurfaceElement, registryVersion } = useSpatialHudSurfaceRegistry();
  const wrapperRef = useRef<HTMLDivElement | null>(null);

  const hostEl = useMemo(() => {
    void registryVersion;
    return getSurfaceElement(spec.id);
  }, [getSurfaceElement, spec.id, registryVersion]);

  // Native non-passive wheel listener so internal scrolling stops before reaching canvas or window
  useEffect(() => {
    const node = wrapperRef.current;
    if (!node) return;
    const stopEvent = (e: Event) => {
      e.stopPropagation();
    };
    const stopKeyIfEditableOrInteractive = (e: KeyboardEvent) => {
      // Always keep WASD/E typing inside the wall surface from moving the player capsule
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === 'Escape') return;
      e.stopPropagation();
    };
    node.addEventListener('wheel', stopEvent, { passive: true });
    node.addEventListener('pointerdown', stopEvent);
    node.addEventListener('pointermove', stopEvent);
    node.addEventListener('pointerup', stopEvent);
    node.addEventListener('touchstart', stopEvent, { passive: true });
    node.addEventListener('touchmove', stopEvent, { passive: true });
    node.addEventListener('keydown', stopKeyIfEditableOrInteractive);
    return () => {
      node.removeEventListener('wheel', stopEvent);
      node.removeEventListener('pointerdown', stopEvent);
      node.removeEventListener('pointermove', stopEvent);
      node.removeEventListener('pointerup', stopEvent);
      node.removeEventListener('touchstart', stopEvent);
      node.removeEventListener('touchmove', stopEvent);
      node.removeEventListener('keydown', stopKeyIfEditableOrInteractive);
    };
  }, [hostEl]);

  if (!hostEl) return null;

  return createPortal(
    <div
      ref={wrapperRef}
      role="region"
      aria-label={`${roomLabel} wall display`}
      data-testid="spatial-hud-surface"
      data-surface-id={spec.id}
      data-room-id={spec.roomId}
      className="w-full h-full flex flex-col overflow-hidden bg-canvas text-ink border border-[var(--sketch-outline)]/40 select-text"
      style={{
        touchAction: 'pan-y',
        userSelect: 'text',
        WebkitUserSelect: 'text',
        boxShadow: 'inset 0 0 0 1px rgba(255,255,255,0.08)',
      }}
    >
      {/* Thin architectural wall display header strip */}
      <div className="shrink-0 border-b border-[var(--sketch-outline)]/22 bg-[var(--bg-secondary)]">
        <span
          aria-hidden="true"
          className="block h-[3px] w-full"
          style={{ backgroundColor: spec.accentHex }}
        />
        <div className="px-5 py-2 flex items-center justify-between gap-4">
          <div className="font-mono text-[10.5px] uppercase tracking-[0.11em] text-ink-muted flex items-center gap-2 min-w-0">
            <span className="font-bold shrink-0" style={{ color: spec.accentHex }}>
              {bayLabel}
            </span>
            <span aria-hidden="true">/</span>
            <span className="shrink-0">{floorLabel}</span>
            <span aria-hidden="true">·</span>
            <span className="text-ink font-semibold truncate">{roomLabel}</span>
            {economyLabel ? (
              <>
                <span aria-hidden="true">·</span>
                <span className="shrink-0 font-semibold" style={{ color: spec.accentHex }}>
                  {economyLabel}
                </span>
              </>
            ) : null}
          </div>
          <span className="font-mono text-[9.5px] uppercase tracking-[0.12em] text-ink-muted shrink-0">
            Wall Display · Live View
          </span>
        </div>
      </div>

      {noticeBanner ? <div className="shrink-0">{noticeBanner}</div> : null}

      {/* Scrollable internal application plane — real React route children */}
      <div
        ref={scrollRef}
        data-testid="spatial-hud-surface-scroll"
        className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden overscroll-contain px-4 py-3"
      >
        <main
          id="main-content"
          tabIndex={-1}
          className="focus:outline-none w-full"
        >
          {children}
        </main>
      </div>
    </div>,
    hostEl,
  );
}

interface SpatialHudSurfaceBarProps {
  surfaceId: string;
  readMode: boolean;
  onToggleReadMode: () => void;
  canMountOnWall: boolean;
}

/**
 * Minimal hairline bottom-right control bar for wall-mounted rooms:
 * lets users recenter on the wall display or toggle flat reading mode without reloading state.
 */
export function SpatialHudSurfaceBar({
  surfaceId,
  readMode,
  onToggleReadMode,
  canMountOnWall,
}: SpatialHudSurfaceBarProps) {
  const handleResetView = () => {
    window.dispatchEvent(
      new CustomEvent(NOCTURNE_RESET_WALL_VIEW_EVENT, { detail: { surfaceId } }),
    );
  };

  if (!canMountOnWall) return null;

  return (
    <div
      data-testid="spatial-hud-controls"
      className="fixed bottom-4 right-4 z-30 flex items-center bg-canvas/92 border border-[var(--sketch-outline)]/35 text-ink divide-x divide-[var(--sketch-outline)]/22"
    >
      {!readMode ? (
        <>
          <span className="hidden sm:inline px-2.5 py-1.5 font-mono text-[9.5px] uppercase tracking-[0.09em] text-ink-muted">
            WASD move · Drag outside to look
          </span>
          <button
            type="button"
            onClick={handleResetView}
            data-testid="spatial-hud-reset-view"
            className="h-8 px-2.5 inline-flex items-center gap-1.5 text-[11px] font-medium hover:bg-accent-soft transition-colors cursor-pointer"
          >
            <RotateCcw className="w-3 h-3" aria-hidden="true" />
            <span>Reset view</span>
          </button>
        </>
      ) : null}
      <button
        type="button"
        onClick={onToggleReadMode}
        data-testid="spatial-hud-toggle-read"
        className="h-8 px-2.5 inline-flex items-center gap-1.5 text-[11px] font-medium hover:bg-accent-soft transition-colors cursor-pointer"
      >
        {readMode ? (
          <>
            <Minimize2 className="w-3 h-3" aria-hidden="true" />
            <span>Mount on wall</span>
          </>
        ) : (
          <>
            <Maximize2 className="w-3 h-3" aria-hidden="true" />
            <span>Read flat</span>
          </>
        )}
      </button>
    </div>
  );
}

const PRESET_BAR_ITEMS: Array<{ id: CameraPresetCommandAction; label: string }> = [
  { id: 'establishing', label: 'Wide' },
  { id: 'entry', label: 'Entry' },
  { id: 'hud', label: 'HUD' },
  { id: 'workstation', label: 'Desk' },
  { id: 'inspection', label: 'Detail' },
];

/**
 * Minimal hairline bottom-left spatial camera preset strip active inside any of the 79 rooms.
 * Drives smooth quaternion-slerped transitions, history return, and building exit cleanly.
 */
export function SpatialCameraPresetBar({
  hasWallControls,
  visible = true,
}: {
  hasWallControls?: boolean;
  visible?: boolean;
}) {
  const [camState, setCamState] = useState<CameraStateSnapshot | null>(null);

  useEffect(() => {
    const onState = (e: Event) => {
      const detail = (e as CustomEvent<CameraStateSnapshot>).detail;
      if (detail) setCamState(detail);
    };
    window.addEventListener(NOCTURNE_CAMERA_STATE_EVENT, onState);
    return () => {
      window.removeEventListener(NOCTURNE_CAMERA_STATE_EVENT, onState);
    };
  }, []);

  if (!visible || !camState?.inBuilding || !camState.roomId) return null;

  const dispatchPreset = (preset: CameraPresetCommandAction) => {
    window.dispatchEvent(
      new CustomEvent<CameraPresetCommandDetail>(NOCTURNE_CAMERA_PRESET_EVENT, {
        detail: { preset, roomId: camState.roomId ?? undefined },
      }),
    );
  };

  return (
    <div
      role="toolbar"
      aria-label="Room camera views"
      data-testid="spatial-camera-preset-bar"
      className={`fixed bottom-4 ${hasWallControls ? 'left-4' : 'left-4'} z-30 flex items-center bg-canvas/92 border border-[var(--sketch-outline)]/35 text-ink divide-x divide-[var(--sketch-outline)]/22 max-w-[calc(100vw-2rem)] overflow-x-auto`}
    >
      {PRESET_BAR_ITEMS.map((item) => {
        const active = camState.activePreset === item.id;
        return (
          <button
            key={item.id}
            type="button"
            onClick={() => dispatchPreset(item.id)}
            aria-pressed={active}
            data-testid={`camera-preset-${item.id}`}
            title={item.id === 'inspection' && camState.inspectionLabel ? camState.inspectionLabel : undefined}
            className={`h-8 px-2.5 font-mono text-[10px] uppercase tracking-[0.08em] transition-colors cursor-pointer shrink-0 ${
              active
                ? 'bg-accent text-white font-semibold'
                : 'text-ink-muted hover:text-ink hover:bg-accent-soft'
            }`}
          >
            {item.label}
          </button>
        );
      })}
      {camState.canReturn ? (
        <button
          type="button"
          onClick={() => dispatchPreset('return')}
          data-testid="camera-preset-return"
          className="h-8 px-2.5 inline-flex items-center gap-1 font-mono text-[10px] uppercase tracking-[0.08em] text-ink hover:bg-accent-soft transition-colors cursor-pointer shrink-0"
        >
          <ArrowLeft className="w-3 h-3" aria-hidden="true" />
          <span>Return</span>
        </button>
      ) : null}
      <button
        type="button"
        onClick={() => dispatchPreset('exit-building')}
        data-testid="camera-preset-exit-building"
        className="h-8 px-2.5 inline-flex items-center gap-1 font-mono text-[10px] uppercase tracking-[0.08em] text-ink-muted hover:text-ink hover:bg-accent-soft transition-colors cursor-pointer shrink-0"
      >
        <LogOut className="w-3 h-3" aria-hidden="true" />
        <span>Exit</span>
      </button>
    </div>
  );
}
