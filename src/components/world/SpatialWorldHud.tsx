import { useEffect, useRef } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  Bell,
  ChevronLeft,
  ChevronRight,
  Compass,
  Eye,
  EyeOff,
  Map as MapIcon,
  Moon,
  PanelRightClose,
  PanelRightOpen,
  RotateCcw,
  Search,
  Sun,
} from 'lucide-react';
import { BRAND_CONFIG } from '../../config/brand';
import { useTheme } from '../../app/ThemeContext';
import { useAuth } from '../../app/AuthContext';
import { useWorld } from '../../app/WorldContext';
import {
  WORLD_DISTRICTS,
  formatDistrictCoords,
  getAdjacentDistrict,
  getDistrictByHotkey,
  getDistrictById,
  type WorldDistrictId,
} from '../../lib/spatialWorld';

function DraftworkMonolithMark() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true" className="shrink-0">
      <polygon points="12,2 21,7 12,12 3,7" stroke="currentColor" strokeWidth="1.6" />
      <polygon points="3,7 12,12 12,22 3,17" fill="currentColor" fillOpacity="0.16" stroke="currentColor" strokeWidth="1.6" />
      <polygon points="21,7 12,12 12,22 21,17" stroke="var(--accent)" strokeWidth="1.6" />
    </svg>
  );
}

function isEditable(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName.toLowerCase();
  return tag === 'input' || tag === 'textarea' || tag === 'select' || target.isContentEditable;
}

export interface SpatialWorldHudProps {
  labelRefs: React.MutableRefObject<Partial<Record<WorldDistrictId, HTMLButtonElement | null>>>;
}

export function SpatialWorldHud({ labelRefs }: SpatialWorldHudProps) {
  const { theme, toggleTheme } = useTheme();
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const {
    activeDistrict,
    viewMode,
    panelOpen,
    hudHidden,
    hoveredEntity,
    flyToDistrict,
    toggleOverview,
    togglePanel,
    toggleHudHidden,
    returnToHub,
    requestCameraReset,
  } = useWorld();

  const current = getDistrictById(activeDistrict);
  const swipeStartX = useRef<number | null>(null);
  const dockScrollRef = useRef<HTMLDivElement | null>(null);

  // Scroll active district pill into view gently on mobile
  useEffect(() => {
    const container = dockScrollRef.current;
    if (!container) return;
    const btn = container.querySelector<HTMLElement>(`[data-district-nav="${activeDistrict}"]`);
    if (btn) {
      btn.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' });
    }
  }, [activeDistrict]);

  // Global spatial keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (isEditable(e.target) || e.metaKey || e.ctrlKey || e.altKey) return;

      const byNum = getDistrictByHotkey(e.key);
      if (byNum) {
        e.preventDefault();
        flyToDistrict(byNum.id);
        return;
      }

      if (e.key === 'ArrowRight') {
        e.preventDefault();
        flyToDistrict(getAdjacentDistrict(activeDistrict, 1).id);
        return;
      }
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        flyToDistrict(getAdjacentDistrict(activeDistrict, -1).id);
        return;
      }
      const lower = e.key.toLowerCase();
      if (lower === 'o') {
        e.preventDefault();
        toggleOverview();
      } else if (lower === 'h') {
        e.preventDefault();
        toggleHudHidden();
      } else if (lower === 'r') {
        e.preventDefault();
        requestCameraReset();
      } else if (e.key === 'Escape') {
        if (hudHidden) {
          toggleHudHidden();
        } else if (viewMode === 'overview') {
          toggleOverview();
        } else if (panelOpen) {
          togglePanel();
        } else if (activeDistrict !== 'home') {
          returnToHub();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    activeDistrict,
    flyToDistrict,
    hudHidden,
    panelOpen,
    requestCameraReset,
    returnToHub,
    toggleHudHidden,
    toggleOverview,
    togglePanel,
    viewMode,
  ]);

  const handleOpenSearch = () => {
    window.dispatchEvent(new CustomEvent('draftwork:open-palette'));
  };

  const handleLogout = async () => {
    await logout();
    navigate('/');
  };

  // Touch swipe left/right on dock bar to move between adjacent districts
  const onDockTouchStart = (e: React.TouchEvent) => {
    swipeStartX.current = e.touches[0]?.clientX ?? null;
  };
  const onDockTouchEnd = (e: React.TouchEvent) => {
    if (swipeStartX.current === null) return;
    const endX = e.changedTouches[0]?.clientX ?? swipeStartX.current;
    const delta = endX - swipeStartX.current;
    swipeStartX.current = null;
    if (Math.abs(delta) > 56) {
      flyToDistrict(getAdjacentDistrict(activeDistrict, delta < 0 ? 1 : -1).id);
    }
  };

  const surfaceCls =
    theme === 'dark'
      ? 'bg-[#080a0e]/88 text-ink border-line'
      : 'bg-[#edf1f7]/92 text-ink border-line-strong';

  return (
    <>
      {/* 3D-Projected Diegetic District Labels (Updated directly via refs — zero React re-renders) */}
      <div className="pointer-events-none fixed inset-0 z-10 overflow-hidden" aria-hidden={hudHidden}>
        {WORLD_DISTRICTS.map((d) => {
          const isActive = d.id === activeDistrict;
          return (
            <button
              key={d.id}
              ref={(el) => {
                labelRefs.current[d.id] = el;
              }}
              type="button"
              onClick={() => flyToDistrict(d.id)}
              style={{ opacity: 0, pointerEvents: 'none' }}
              className={`fixed top-0 left-0 will-change-transform flex items-center gap-1.5 px-2 py-1 border text-[10px] font-mono tracking-wide uppercase transition-colors cursor-pointer whitespace-nowrap ${
                isActive
                  ? 'bg-accent-solid text-white border-accent'
                  : `${surfaceCls} hover:border-accent hover:text-accent`
              }`}
              aria-label={`Fly to ${d.label}`}
            >
              <span className={isActive ? 'text-white/80' : 'text-accent'}>{d.index}</span>
              <span>{d.shortLabel}</span>
            </button>
          );
        })}
      </div>

      {/* Hover Entity Tooltip */}
      {hoveredEntity && !hudHidden ? (
        <div
          className={`pointer-events-none fixed z-30 px-3 py-1.5 border ${surfaceCls}`}
          style={{
            left: Math.min(window.innerWidth - 220, Math.max(12, hoveredEntity.x + 14)),
            top: Math.max(56, hoveredEntity.y - 44),
          }}
        >
          <p className="text-[11px] font-display font-semibold text-ink whitespace-nowrap">
            {hoveredEntity.label}
          </p>
          <p className="text-[10px] font-mono text-ink-muted whitespace-nowrap">
            {hoveredEntity.subtitle}
          </p>
        </div>
      ) : null}

      {/* Minimal Show-HUD Restore Button when H is toggled */}
      {hudHidden ? (
        <button
          type="button"
          onClick={toggleHudHidden}
          className={`fixed top-4 right-4 z-40 h-9 px-3 border flex items-center gap-2 text-xs font-mono cursor-pointer ${surfaceCls} hover:border-accent`}
          aria-label="Show world interface"
        >
          <Eye className="w-3.5 h-3.5" />
          <span>Show HUD</span>
        </button>
      ) : null}

      {/* Top Floating Spatial Bar */}
      {!hudHidden ? (
        <header
          className="fixed top-0 inset-x-0 z-30 px-3 sm:px-5 pt-3 flex items-center justify-between gap-2 pointer-events-none"
          aria-label="Draftwork spatial controls"
        >
          {/* Left: Brand Hub Return + Live District Coordinates */}
          <div className="pointer-events-auto flex items-center gap-1.5 min-w-0">
            <button
              type="button"
              onClick={returnToHub}
              className={`h-10 px-3 border flex items-center gap-2 font-display text-sm font-bold tracking-[-0.03em] hover:border-accent transition-colors cursor-pointer shrink-0 ${surfaceCls}`}
              aria-label="Return to Central Hub"
            >
              <DraftworkMonolithMark />
              <span className="whitespace-nowrap">{BRAND_CONFIG.name}</span>
            </button>

            <div
              className={`hidden sm:flex h-10 px-3 border items-center gap-2.5 text-[11px] font-mono min-w-0 ${surfaceCls}`}
            >
              <span className="text-accent tabular-nums">{current.index}</span>
              <span className="text-ink font-medium truncate">
                {viewMode === 'overview' ? 'World Atlas' : current.label}
              </span>
              <span className="hidden md:inline text-ink-muted tabular-nums">
                {formatDistrictCoords(current)}
              </span>
            </div>
          </div>

          {/* Right: Compact Utility Controls */}
          <div className="pointer-events-auto flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={handleOpenSearch}
              className={`h-10 px-2.5 sm:px-3 border flex items-center gap-2 text-xs hover:border-accent transition-colors cursor-pointer ${surfaceCls}`}
              aria-label="Search and quick jump (Ctrl+K or Cmd+K)"
            >
              <Search className="w-3.5 h-3.5" />
              <span className="hidden md:inline font-mono text-[11px]">Jump</span>
              <span className="hidden lg:inline font-mono text-[10px] text-ink-muted">⌘K</span>
            </button>

            <button
              type="button"
              onClick={toggleOverview}
              aria-pressed={viewMode === 'overview'}
              className={`h-10 px-2.5 sm:px-3 border flex items-center gap-1.5 text-xs font-mono transition-colors cursor-pointer ${
                viewMode === 'overview'
                  ? 'bg-accent-solid text-white border-accent'
                  : `${surfaceCls} hover:border-accent`
              }`}
              aria-label={viewMode === 'overview' ? 'Exit world overview' : 'Open world overview atlas'}
              title="World Overview (O)"
            >
              <MapIcon className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">{viewMode === 'overview' ? 'Close map' : 'Atlas'}</span>
            </button>

            {activeDistrict !== 'home' ? (
              <button
                type="button"
                onClick={togglePanel}
                className={`h-10 px-2.5 sm:px-3 border flex items-center gap-1.5 text-xs font-mono transition-colors cursor-pointer ${
                  panelOpen
                    ? `${surfaceCls} hover:border-accent`
                    : 'bg-accent-solid text-white border-accent'
                }`}
                aria-label={panelOpen ? 'Hide workspace panel to explore 3D' : 'Open workspace panel'}
              >
                {panelOpen ? (
                  <>
                    <PanelRightClose className="w-3.5 h-3.5" />
                    <span className="hidden md:inline">Explore 3D</span>
                  </>
                ) : (
                  <>
                    <PanelRightOpen className="w-3.5 h-3.5" />
                    <span className="hidden md:inline">Open panel</span>
                  </>
                )}
              </button>
            ) : null}

            <button
              type="button"
              onClick={requestCameraReset}
              className={`hidden md:flex h-10 w-10 border items-center justify-center hover:border-accent transition-colors cursor-pointer ${surfaceCls}`}
              aria-label="Reset camera view (R)"
              title="Reset camera (R)"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>

            <button
              type="button"
              onClick={toggleHudHidden}
              className={`hidden md:flex h-10 w-10 border items-center justify-center hover:border-accent transition-colors cursor-pointer ${surfaceCls}`}
              aria-label="Hide HUD (H)"
              title="Hide HUD (H)"
            >
              <EyeOff className="w-3.5 h-3.5" />
            </button>

            <button
              type="button"
              onClick={toggleTheme}
              className={`h-10 w-10 border flex items-center justify-center hover:border-accent transition-colors cursor-pointer ${surfaceCls}`}
              aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
            >
              {theme === 'dark' ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
            </button>

            {user ? (
              <div className="hidden sm:flex items-center gap-1">
                <Link
                  to="/notifications"
                  aria-label="Notifications"
                  className={`h-10 w-10 border flex items-center justify-center hover:border-accent transition-colors ${surfaceCls}`}
                >
                  <Bell className="w-3.5 h-3.5" />
                </Link>
                <button
                  type="button"
                  onClick={handleLogout}
                  className={`h-10 px-3 border text-xs font-mono hover:border-accent transition-colors cursor-pointer ${surfaceCls}`}
                >
                  Sign out
                </button>
              </div>
            ) : (
              <Link
                to="/login"
                className="h-10 px-3 bg-accent-solid hover:bg-accent-solid-hover text-white border border-accent flex items-center text-xs font-medium whitespace-nowrap transition-colors"
              >
                Sign in
              </Link>
            )}
          </div>
        </header>
      ) : null}

      {/* Bottom Spatial Compass Dock (Primary Navigation Replacing Left Sidebar) */}
      {!hudHidden ? (
        <nav
          aria-label="World district compass"
          onTouchStart={onDockTouchStart}
          onTouchEnd={onDockTouchEnd}
          className="fixed bottom-3 inset-x-0 z-30 px-2 sm:px-5 flex justify-center pointer-events-none"
        >
          <div className={`pointer-events-auto max-w-full flex items-center border ${surfaceCls}`}>
            <button
              type="button"
              onClick={() => flyToDistrict(getAdjacentDistrict(activeDistrict, -1).id)}
              className="h-11 w-10 flex items-center justify-center border-r border-line hover:text-accent hover:bg-surface-hover transition-colors cursor-pointer shrink-0"
              aria-label="Previous district"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>

            <div
              ref={dockScrollRef}
              className="flex items-center overflow-x-auto no-scrollbar max-w-[calc(100vw-112px)] sm:max-w-[calc(100vw-140px)]"
            >
              {WORLD_DISTRICTS.map((d) => {
                const active = d.id === activeDistrict && viewMode !== 'overview';
                return (
                  <button
                    key={d.id}
                    type="button"
                    data-district-nav={d.id}
                    onClick={() => flyToDistrict(d.id)}
                    aria-current={active ? 'location' : undefined}
                    className={`h-11 px-3 sm:px-3.5 flex items-center gap-1.5 text-[11px] font-mono whitespace-nowrap border-r border-line last:border-r-0 transition-colors cursor-pointer shrink-0 ${
                      active
                        ? 'bg-accent-solid text-white'
                        : 'text-ink-secondary hover:text-ink hover:bg-surface-hover'
                    }`}
                  >
                    <span className={active ? 'text-white/75' : 'text-ink-muted'}>{d.index}</span>
                    <span>{d.shortLabel}</span>
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              onClick={() => flyToDistrict(getAdjacentDistrict(activeDistrict, 1).id)}
              className="h-11 w-10 flex items-center justify-center border-l border-line hover:text-accent hover:bg-surface-hover transition-colors cursor-pointer shrink-0"
              aria-label="Next district"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </nav>
      ) : null}

      {/* Minimal Hub Controls Hint (Desktop Only, when unobstructed on /) */}
      {!hudHidden && activeDistrict === 'home' && viewMode === 'district' && !panelOpen ? (
        <div className="hidden lg:flex fixed bottom-[62px] left-5 z-20 items-center gap-2 text-[10px] font-mono text-ink-muted pointer-events-none">
          <Compass className="w-3 h-3 text-accent" />
          <span>Drag to orbit · Scroll to zoom · WASD move · Click landmarks · 1–0 jump · O atlas</span>
        </div>
      ) : null}
    </>
  );
}
