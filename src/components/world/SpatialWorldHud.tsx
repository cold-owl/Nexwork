import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  Bell,
  ChevronLeft,
  ChevronRight,
  Compass,
  Eye,
  EyeOff,
  HelpCircle,
  LogOut,
  Map as MapIcon,
  Moon,
  MoreHorizontal,
  PanelRightClose,
  PanelRightOpen,
  RotateCcw,
  Search,
  Sun,
  X,
} from 'lucide-react';
import { BRAND_CONFIG } from '../../config/brand';
import { useTheme } from '../../app/ThemeContext';
import { useAuth } from '../../app/AuthContext';
import { useSpatial } from '../../app/SpatialContext';
import { useWorld } from '../../app/WorldContext';
import {
  WORLD_DISTRICTS,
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
  const { capabilities } = useSpatial();
  const navigate = useNavigate();
  const {
    activeDistrict,
    viewMode,
    workspaceMode,
    setWorkspaceMode,
    toggleFocusedWorkspace,
    hudHidden,
    shortcutsOpen,
    setShortcutsOpen,
    toggleShortcuts,
    hoveredEntity,
    sanctuaryEditing,
    flyToDistrict,
    toggleOverview,
    toggleHudHidden,
    returnToHub,
    requestCameraReset,
    recentDistricts,
    projects,
    posts,
    isProjectSanctuary,
    sanctuarySelection,
  } = useWorld();
  const isFocusedMode = workspaceMode === 'focused' && activeDistrict !== 'home' && viewMode === 'district';

  const current = getDistrictById(activeDistrict);
  const dockScrollRef = useRef<HTMLDivElement | null>(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  // Scroll active district into view cleanly, respecting reduced motion
  useEffect(() => {
    const container = dockScrollRef.current;
    if (!container) return;
    const btn = container.querySelector<HTMLElement>(`[data-district-nav="${activeDistrict}"]`);
    if (btn) {
      btn.scrollIntoView({
        behavior: capabilities.reducedMotion ? 'auto' : 'smooth',
        block: 'nearest',
        inline: 'center',
      });
    }
  }, [activeDistrict, capabilities.reducedMotion]);

  useEffect(() => {
    setMobileMenuOpen(false);
  }, [activeDistrict, viewMode]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (isEditable(e.target) || e.metaKey || e.ctrlKey || e.altKey) return;

      if (e.key === '?' || (e.shiftKey && e.key === '/')) {
        e.preventDefault();
        toggleShortcuts();
        return;
      }

      if (e.key === 'Escape') {
        if (shortcutsOpen) {
          e.preventDefault();
          setShortcutsOpen(false);
        } else if (mobileMenuOpen) {
          e.preventDefault();
          setMobileMenuOpen(false);
        } else if (isProjectSanctuary && viewMode !== 'overview') {
          return;
        } else if (hudHidden) {
          toggleHudHidden();
        } else if (viewMode === 'overview') {
          toggleOverview();
        } else if (workspaceMode === 'focused' && activeDistrict !== 'home') {
          setWorkspaceMode('destination');
        } else if (workspaceMode === 'destination' && activeDistrict !== 'home') {
          setWorkspaceMode('explore');
        } else if (activeDistrict !== 'home') {
          returnToHub();
        }
        return;
      }

      if (shortcutsOpen) return;

      if (isProjectSanctuary && viewMode !== 'overview') {
        const lowerS = e.key.toLowerCase();
        if (lowerS === 'o') {
          e.preventDefault();
          toggleOverview();
        } else if (lowerS === 'h') {
          e.preventDefault();
          toggleHudHidden();
        } else if (lowerS === 'r' && (sanctuarySelection.zone !== 'tasks' || e.shiftKey)) {
          e.preventDefault();
          requestCameraReset();
        }
        return;
      }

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
      } else if (lower === 'f' && activeDistrict !== 'home') {
        e.preventDefault();
        toggleFocusedWorkspace();
      } else if (lower === 'e' && activeDistrict !== 'home') {
        e.preventDefault();
        setWorkspaceMode(workspaceMode === 'explore' ? 'destination' : 'explore');
      } else if (lower === 'h') {
        e.preventDefault();
        toggleHudHidden();
      } else if (lower === 'r') {
        e.preventDefault();
        requestCameraReset();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    activeDistrict,
    flyToDistrict,
    hudHidden,
    isProjectSanctuary,
    mobileMenuOpen,
    requestCameraReset,
    returnToHub,
    sanctuarySelection.zone,
    setShortcutsOpen,
    setWorkspaceMode,
    shortcutsOpen,
    toggleFocusedWorkspace,
    toggleHudHidden,
    toggleOverview,
    toggleShortcuts,
    viewMode,
    workspaceMode,
  ]);

  const handleOpenSearch = () => {
    window.dispatchEvent(new CustomEvent('draftwork:open-palette'));
  };

  const handleLogout = async () => {
    setMobileMenuOpen(false);
    await logout();
    navigate('/');
  };

  const subtleBtnCls =
    theme === 'dark'
      ? 'text-[#d8d2e2]/78 hover:text-[#eae5f2]'
      : 'text-[#160d25]/76 hover:text-[#0f0a17]';

  const labelShadow =
    theme === 'dark'
      ? '0 1px 14px rgba(8, 6, 13, 0.96), 0 0 4px rgba(8, 6, 13, 0.92)'
      : '0 1px 10px rgba(243, 241, 247, 0.96), 0 0 2px rgba(255, 255, 255, 0.95)';

  const atlasScrim =
    theme === 'dark'
      ? 'linear-gradient(90deg, rgba(6,4,10,0.95) 0%, rgba(8,6,13,0.86) 68%, rgba(8,6,13,0) 100%)'
      : 'linear-gradient(90deg, rgba(243,241,247,0.96) 0%, rgba(243,241,247,0.86) 68%, rgba(243,241,247,0) 100%)';

  const bottomScrim =
    theme === 'dark'
      ? 'linear-gradient(to top, rgba(6,4,10,0.94) 0%, rgba(8,6,13,0.58) 54%, rgba(8,6,13,0) 100%)'
      : 'linear-gradient(to top, rgba(243,241,247,0.95) 0%, rgba(243,241,247,0.6) 54%, rgba(243,241,247,0) 100%)';

  const sheetBg =
    theme === 'dark'
      ? 'bg-[#0b0712]/96 text-ink'
      : 'bg-[#f6f4fa]/97 text-ink';

  const vpW = typeof window !== 'undefined' ? window.innerWidth : 1440;
  const vpH = typeof window !== 'undefined' ? window.innerHeight : 900;

  return (
    <>
      {/* 3D-Projected Editorial Wayfinding Labels (Zero boxed stickers, zero React re-renders) */}
      <div className="pointer-events-none fixed inset-0 z-10 overflow-hidden" aria-hidden={hudHidden}>
        {WORLD_DISTRICTS.map((d) => {
          const isActive = d.id === activeDistrict;
          const isRecent = recentDistricts.includes(d.id);
          const dAccent = theme === 'dark' ? d.accentCss : d.accentCssLight;
          return (
            <button
              key={d.id}
              ref={(el) => {
                labelRefs.current[d.id] = el;
              }}
              type="button"
              onClick={() => flyToDistrict(d.id)}
              style={{ opacity: 0, pointerEvents: 'none', color: isActive ? dAccent : undefined }}
              className={`group fixed top-0 left-0 will-change-transform flex flex-col items-center gap-1 cursor-pointer whitespace-nowrap bg-transparent border-0 p-1 focus-visible:outline-none transition-opacity duration-300 ${
                isActive
                  ? ''
                  : theme === 'dark'
                    ? 'text-[#d8d2e2]/88 hover:text-[#eae5f2]'
                    : 'text-[#160d25]/84 hover:text-[#0f0a17]'
              }`}
              aria-label={`Open ${d.label} — ${d.purpose}`}
              title={`${d.label}: ${d.purpose}`}
            >
              <span
                className={`text-[11.5px] tracking-[0.03em] transition-transform duration-200 group-hover:-translate-y-0.5 ${
                  isActive ? 'font-semibold' : 'font-medium'
                }`}
                style={{ textShadow: labelShadow }}
              >
                {d.shortLabel}
              </span>
              <span
                aria-hidden="true"
                className="w-[4px] h-[4px] rotate-45 transition-transform duration-200 group-hover:scale-125"
                style={{
                  backgroundColor: isActive || isRecent ? dAccent : theme === 'dark' ? 'rgba(216,210,226,0.42)' : 'rgba(22,13,37,0.34)',
                }}
              />
            </button>
          );
        })}
      </div>

      {/* Unboxed Floating Typographic Hover Caption */}
      {hoveredEntity &&
      !hudHidden &&
      !sanctuaryEditing &&
      !capabilities.coarsePointer &&
      !(isProjectSanctuary && hoveredEntity.kind === 'district') ? (
        <div
          className="pointer-events-none fixed z-30 max-w-[240px] pl-2.5 border-l border-accent/60"
          style={{
            left: Math.min(vpW - 256, Math.max(12, hoveredEntity.x + 16)),
            top: Math.min(vpH - 120, Math.max(58, hoveredEntity.y - 44)),
            textShadow: labelShadow,
          }}
        >
          <p className="text-xs font-display font-semibold text-ink truncate">
            {hoveredEntity.label}
          </p>
          <p className="text-[11px] text-ink-secondary line-clamp-2 mt-0.5">
            {hoveredEntity.subtitle}
          </p>
        </div>
      ) : null}

      {/* Minimal Show-HUD Restore Trigger when H is toggled */}
      {hudHidden ? (
        <button
          type="button"
          onClick={toggleHudHidden}
          className="fixed top-4 right-5 z-40 h-9 px-1 flex items-center gap-2 text-xs font-mono text-ink hover:text-accent border-b border-line-strong hover:border-accent cursor-pointer transition-colors"
          aria-label="Show world interface"
        >
          <Eye className="w-3.5 h-3.5" />
          <span>Show HUD</span>
        </button>
      ) : null}

      {/* Serene Top Architectural Bar */}
      {!hudHidden ? (
        <>
          <div
            aria-hidden="true"
            className="pointer-events-none fixed inset-x-0 top-0 h-20 z-20"
            style={{
              background:
                theme === 'dark'
                  ? 'linear-gradient(to bottom, rgba(6,4,10,0.88) 0%, rgba(8,6,13,0.34) 58%, rgba(8,6,13,0) 100%)'
                  : 'linear-gradient(to bottom, rgba(243,241,247,0.9) 0%, rgba(243,241,247,0.3) 60%, rgba(243,241,247,0) 100%)',
            }}
          />
          <header
            className="fixed top-0 inset-x-0 z-30 px-5 sm:px-8 pt-3 sm:pt-3.5 flex items-center justify-between gap-4 pointer-events-none"
            aria-label="Draftwork spatial controls"
          >
            {/* Left: Clean Brand Wordmark + Quiet Active Space Context */}
            <div className="pointer-events-auto flex items-center gap-3 min-w-0">
              <button
                type="button"
                onClick={returnToHub}
                className={`h-9 px-0.5 flex items-center gap-2.5 font-display text-[15px] font-semibold tracking-[-0.025em] transition-opacity hover:opacity-80 cursor-pointer shrink-0 ${
                  theme === 'dark' ? 'text-[#eae5f2]' : 'text-[#0f0a17]'
                }`}
                aria-label="Return to Atrium"
              >
                <DraftworkMonolithMark />
                <span className={`whitespace-nowrap ${activeDistrict !== 'home' ? 'hidden sm:inline' : 'inline'}`}>
                  {BRAND_CONFIG.name}
                </span>
              </button>

              <span
                aria-hidden="true"
                className={`hidden sm:block w-px h-3.5 ${
                  theme === 'dark' ? 'bg-[#d8d2e2]/20' : 'bg-[#160d25]/18'
                }`}
              />

              <div className="hidden sm:flex items-center gap-2 text-[12.5px] min-w-0">
                <span
                  className={`font-medium tracking-[-0.01em] truncate ${
                    theme === 'dark' ? 'text-[#eae5f2]/92' : 'text-[#0f0a17]/90'
                  }`}
                >
                  {viewMode === 'overview' ? 'World Atlas' : current.label}
                </span>
                {!isFocusedMode ? (
                  <span
                    className={`hidden lg:inline text-[12px] truncate ${
                      theme === 'dark' ? 'text-[#b9b0c9]/70' : 'text-[#3b3349]/80'
                    }`}
                  >
                    — {viewMode === 'overview' ? 'Select a destination' : current.purpose}
                  </span>
                ) : null}
              </div>
            </div>

            {/* Right: Pure Typographic Utility Actions */}
            <div className="pointer-events-auto relative flex items-center gap-2 sm:gap-3 shrink-0">
              <button
                type="button"
                onClick={handleOpenSearch}
                className={`h-9 px-1 flex items-center gap-1.5 text-[12px] font-medium transition-colors cursor-pointer ${subtleBtnCls}`}
                aria-label="Search and quick jump (Ctrl+K or Cmd+K)"
              >
                <Search className="w-3.5 h-3.5" />
                <span className="hidden md:inline">Jump</span>
                <span className="hidden lg:inline text-[10.5px] opacity-55 font-mono">⌘K</span>
              </button>

              <button
                type="button"
                onClick={toggleOverview}
                aria-pressed={viewMode === 'overview'}
                className={`relative h-9 px-1 flex items-center gap-1.5 text-[12px] font-medium transition-colors cursor-pointer ${
                  viewMode === 'overview'
                    ? 'text-accent'
                    : subtleBtnCls
                }`}
                aria-label={viewMode === 'overview' ? 'Close world map' : 'Open world map atlas'}
                title="World map (O)"
              >
                <MapIcon className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">{viewMode === 'overview' ? 'Close' : 'Atlas'}</span>
                {viewMode === 'overview' ? (
                  <span className="absolute bottom-1 inset-x-0 h-[1.5px] bg-accent" aria-hidden="true" />
                ) : null}
              </button>

              {activeDistrict !== 'home' && workspaceMode === 'explore' ? (
                <button
                  type="button"
                  onClick={() => setWorkspaceMode('destination')}
                  className="relative h-9 px-1 flex items-center gap-1.5 text-[12px] font-medium text-accent transition-colors cursor-pointer"
                  aria-label="Open workspace stage"
                  title="Return to workspace stage (E)"
                >
                  <PanelRightOpen className="w-3.5 h-3.5" />
                  <span className="hidden md:inline">Open stage</span>
                  <span className="absolute bottom-1 inset-x-0 h-[1.5px] bg-accent" aria-hidden="true" />
                </button>
              ) : null}

              <button
                type="button"
                onClick={requestCameraReset}
                className={`hidden md:flex h-9 w-7 items-center justify-center transition-colors cursor-pointer ${subtleBtnCls}`}
                aria-label="Reset camera view (R)"
                title="Reset camera (R)"
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </button>

              <button
                type="button"
                onClick={toggleShortcuts}
                className={`hidden md:flex h-9 w-7 items-center justify-center transition-colors cursor-pointer ${subtleBtnCls}`}
                aria-label="Keyboard and navigation help (?)"
                title="Controls & shortcuts (?)"
              >
                <HelpCircle className="w-3.5 h-3.5" />
              </button>

              <button
                type="button"
                onClick={toggleHudHidden}
                className={`hidden lg:flex h-9 w-7 items-center justify-center transition-colors cursor-pointer ${subtleBtnCls}`}
                aria-label="Hide HUD (H)"
                title="Hide HUD (H)"
              >
                <EyeOff className="w-3.5 h-3.5" />
              </button>

              <button
                type="button"
                onClick={toggleTheme}
                className={`h-9 w-7 flex items-center justify-center transition-colors cursor-pointer ${subtleBtnCls}`}
                aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
              >
                {theme === 'dark' ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
              </button>

              <button
                type="button"
                onClick={() => setMobileMenuOpen((v) => !v)}
                aria-expanded={mobileMenuOpen}
                aria-label="More navigation options"
                className={`md:hidden h-9 w-8 flex items-center justify-center transition-colors cursor-pointer ${subtleBtnCls}`}
              >
                {mobileMenuOpen ? <X className="w-4 h-4" /> : <MoreHorizontal className="w-4 h-4" />}
              </button>

              {user ? (
                <div className="hidden md:flex items-center gap-3 ml-1 pl-3 border-l border-line">
                  <Link
                    to="/notifications"
                    aria-label="Notifications"
                    className={`h-9 w-7 flex items-center justify-center transition-colors ${subtleBtnCls}`}
                  >
                    <Bell className="w-3.5 h-3.5" />
                  </Link>
                  <button
                    type="button"
                    onClick={handleLogout}
                    className="h-9 text-[12px] font-medium text-ink-secondary hover:text-ink transition-colors cursor-pointer"
                  >
                    Sign out
                  </button>
                </div>
              ) : (
                <Link
                  to="/login"
                  className="ml-1.5 h-8 px-3.5 bg-accent-solid hover:bg-accent-solid-hover text-white flex items-center text-[12px] font-medium tracking-[-0.01em] whitespace-nowrap transition-colors"
                >
                  Sign in
                </Link>
              )}

              {/* Open Mobile Sheet */}
              {mobileMenuOpen ? (
                <div
                  role="menu"
                  aria-label="Additional controls"
                  className={`md:hidden absolute right-0 top-11 w-56 border-l border-line pl-1 divide-y divide-line ${sheetBg}`}
                >
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMobileMenuOpen(false);
                      requestCameraReset();
                    }}
                    className="w-full h-11 px-3 flex items-center gap-2.5 text-xs text-ink hover:text-accent cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5 text-ink-muted" />
                    <span>Reset camera view</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMobileMenuOpen(false);
                      toggleShortcuts();
                    }}
                    className="w-full h-11 px-3 flex items-center gap-2.5 text-xs text-ink hover:text-accent cursor-pointer"
                  >
                    <HelpCircle className="w-3.5 h-3.5 text-ink-muted" />
                    <span>Navigation help</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMobileMenuOpen(false);
                      toggleHudHidden();
                    }}
                    className="w-full h-11 px-3 flex items-center gap-2.5 text-xs text-ink hover:text-accent cursor-pointer"
                  >
                    <EyeOff className="w-3.5 h-3.5 text-ink-muted" />
                    <span>Hide interface</span>
                  </button>
                  {user ? (
                    <>
                      <Link
                        to="/notifications"
                        role="menuitem"
                        onClick={() => setMobileMenuOpen(false)}
                        className="w-full h-11 px-3 flex items-center gap-2.5 text-xs text-ink hover:text-accent"
                      >
                        <Bell className="w-3.5 h-3.5 text-ink-muted" />
                        <span>Notifications</span>
                      </Link>
                      <button
                        type="button"
                        role="menuitem"
                        onClick={handleLogout}
                        className="w-full h-11 px-3 flex items-center gap-2.5 text-xs text-ink hover:text-accent cursor-pointer"
                      >
                        <LogOut className="w-3.5 h-3.5 text-ink-muted" />
                        <span>Sign out</span>
                      </button>
                    </>
                  ) : null}
                </div>
              ) : null}
            </div>
          </header>
        </>
      ) : null}

      {/* Open Borderless World Atlas Directory (Feathered Left Scrim, Zero Box) */}
      {!hudHidden && viewMode === 'overview' ? (
        <>
          <div
            aria-hidden="true"
            className="pointer-events-none fixed inset-y-0 left-0 w-[min(440px,88vw)] z-10"
            style={{ background: atlasScrim }}
          />
          <aside
            aria-label="World atlas directory"
            className="fixed left-5 sm:left-8 top-[76px] bottom-[66px] z-20 w-[min(290px,calc(100vw-40px))] flex flex-col overflow-hidden"
          >
            <div className="pb-3 border-b border-line flex items-baseline justify-between gap-2 shrink-0">
              <div>
                <p className="text-[13px] font-display font-semibold tracking-[-0.015em] text-ink">World Atlas</p>
                <p className="text-[11px] text-ink-muted">Choose a destination</p>
              </div>
              <button
                type="button"
                onClick={toggleOverview}
                aria-label="Close world map"
                className="w-8 h-8 -mr-2 flex items-center justify-center text-ink-muted hover:text-ink cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="overflow-y-auto divide-y divide-line no-scrollbar">
              {WORLD_DISTRICTS.map((d) => {
                const isCurrent = d.id === activeDistrict;
                const isRecent = recentDistricts.includes(d.id);
                const dAccent = theme === 'dark' ? d.accentCss : d.accentCssLight;
                const countNote =
                  d.id === 'discover' && projects.length > 0
                    ? `${projects.length}`
                    : d.id === 'community' && posts.length > 0
                      ? `${posts.length}`
                      : null;
                return (
                  <button
                    key={d.id}
                    type="button"
                    onClick={() => flyToDistrict(d.id)}
                    className={`group relative w-full py-2.5 text-left flex items-center justify-between gap-3 transition-colors cursor-pointer ${
                      isCurrent ? 'text-ink' : 'text-ink-secondary hover:text-ink'
                    }`}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span
                        aria-hidden="true"
                        className="w-[3px] h-3 shrink-0 transition-opacity"
                        style={{
                          backgroundColor: dAccent,
                          opacity: isCurrent ? 1 : isRecent ? 0.55 : 0.16,
                        }}
                      />
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className={`text-[13px] truncate ${isCurrent ? 'font-semibold text-ink' : 'font-medium'}`}>
                            {d.label}
                          </span>
                          {countNote ? (
                            <span className="font-mono text-[10px] text-ink-muted tabular-nums">{countNote}</span>
                          ) : null}
                        </div>
                        <p className="text-[11px] text-ink-muted truncate">{d.purpose}</p>
                      </div>
                    </div>
                    <ChevronRight className="w-3.5 h-3.5 text-ink-muted group-hover:text-accent group-hover:translate-x-0.5 transition-all shrink-0" />
                  </button>
                );
              })}
            </div>
          </aside>
        </>
      ) : null}

      {/* Open Full-Bleed Horizon Navigation Rail — gracefully recedes in Focused workspace & Project Sanctuary */}
      {!hudHidden && !isFocusedMode && !(isProjectSanctuary && viewMode !== 'overview') ? (
        <>
          <div
            aria-hidden="true"
            className="pointer-events-none fixed inset-x-0 bottom-0 h-20 z-20"
            style={{ background: bottomScrim }}
          />
          <nav
            aria-label="World district navigation"
            className="fixed bottom-0 inset-x-0 z-30 border-t border-line/70 flex justify-center pointer-events-none"
          >
            <div className="pointer-events-auto max-w-full flex items-center px-2 sm:px-6">
              <button
                type="button"
                onClick={() => flyToDistrict(getAdjacentDistrict(activeDistrict, -1).id)}
                className="h-12 w-9 flex items-center justify-center text-ink-muted hover:text-ink transition-colors cursor-pointer shrink-0"
                aria-label="Previous space"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
              </button>

              <div
                ref={dockScrollRef}
                className="flex items-center overflow-x-auto no-scrollbar max-w-[calc(100vw-88px)] sm:max-w-[calc(100vw-136px)]"
              >
                {WORLD_DISTRICTS.map((d) => {
                  const active = d.id === activeDistrict && viewMode !== 'overview';
                  const recent = !active && recentDistricts.includes(d.id);
                  const dAccent = theme === 'dark' ? d.accentCss : d.accentCssLight;
                  return (
                    <button
                      key={d.id}
                      type="button"
                      data-district-nav={d.id}
                      onClick={() => flyToDistrict(d.id)}
                      aria-current={active ? 'location' : undefined}
                      title={`${d.label}: ${d.purpose}`}
                      className={`relative h-12 px-3 sm:px-4 flex items-center text-[11.5px] font-medium tracking-[0.015em] whitespace-nowrap transition-colors cursor-pointer shrink-0 ${
                        active ? 'text-ink' : 'text-ink-muted hover:text-ink'
                      }`}
                    >
                      <span>{d.shortLabel}</span>
                      {active ? (
                        <span
                          className="absolute top-[-1px] inset-x-3 h-[2px] transition-all duration-300"
                          style={{ backgroundColor: dAccent }}
                          aria-hidden="true"
                        />
                      ) : recent ? (
                        <span
                          className="absolute bottom-2 inset-x-4 h-[1px]"
                          style={{ backgroundColor: dAccent, opacity: 0.45 }}
                          aria-hidden="true"
                        />
                      ) : null}
                    </button>
                  );
                })}
              </div>

              <button
                type="button"
                onClick={() => flyToDistrict(getAdjacentDistrict(activeDistrict, 1).id)}
                className="h-12 w-9 flex items-center justify-center text-ink-muted hover:text-ink transition-colors cursor-pointer shrink-0"
                aria-label="Next space"
              >
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </nav>
        </>
      ) : null}

      {/* Whisper-Quiet Desktop Interaction Cue */}
      {!hudHidden && activeDistrict === 'home' && viewMode === 'district' && workspaceMode === 'explore' ? (
        <div
          className={`hidden lg:flex fixed bottom-[58px] right-8 z-20 items-center gap-2 text-[11px] font-medium tracking-[0.01em] pointer-events-none ${
            theme === 'dark' ? 'text-[#b9b0c9]/55' : 'text-[#3b3349]/65'
          }`}
        >
          <Compass className="w-3 h-3 opacity-70" />
          <span>Click basin to ripple · Drag to orbit · Scroll to zoom</span>
        </div>
      ) : null}

      {/* Accessible Navigation & Shortcuts Dialog (Minimalist Hairline Sheet) */}
      {shortcutsOpen ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 px-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="shortcuts-dialog-title"
          onClick={() => setShortcutsOpen(false)}
        >
          <div
            className={`w-full max-w-md border-t-2 border-accent p-6 ${sheetBg}`}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="pb-3 border-b border-line flex items-center justify-between">
              <h2 id="shortcuts-dialog-title" className="font-display text-sm font-semibold text-ink">
                Navigation &amp; controls
              </h2>
              <button
                type="button"
                onClick={() => setShortcutsOpen(false)}
                aria-label="Close navigation help"
                className="w-8 h-8 -mr-2 flex items-center justify-center text-ink-muted hover:text-ink cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="pt-4 space-y-4 text-xs">
              <div className="space-y-2">
                <p className="font-mono text-[11px] text-accent">Pointer &amp; touch</p>
                <ul className="space-y-1.5 text-ink-secondary">
                  <li className="flex justify-between gap-4"><span>Ripple basin / open space</span><span className="font-mono text-ink">Click / Tap</span></li>
                  <li className="flex justify-between gap-4"><span>Orbit around landmark</span><span className="font-mono text-ink">Drag</span></li>
                  <li className="flex justify-between gap-4"><span>Zoom in or out</span><span className="font-mono text-ink">Scroll / Pinch</span></li>
                </ul>
              </div>
              <div className="space-y-2 pt-3 border-t border-line">
                <p className="font-mono text-[11px] text-accent">Keyboard</p>
                <ul className="space-y-1.5 text-ink-secondary">
                  <li className="flex justify-between gap-4"><span>Jump to any page or project</span><span className="font-mono text-ink">Ctrl / ⌘K</span></li>
                  <li className="flex justify-between gap-4"><span>Jump directly to space 1–10</span><span className="font-mono text-ink">1–9, 0</span></li>
                  <li className="flex justify-between gap-4"><span>Previous / next space</span><span className="font-mono text-ink">← / →</span></li>
                  <li className="flex justify-between gap-4"><span>Move across the plateau</span><span className="font-mono text-ink">W A S D</span></li>
                  <li className="flex justify-between gap-4"><span>Toggle world map atlas</span><span className="font-mono text-ink">O</span></li>
                  <li className="flex justify-between gap-4"><span>Toggle focused workspace</span><span className="font-mono text-ink">F</span></li>
                  <li className="flex justify-between gap-4"><span>Toggle Explore 3D / Stage</span><span className="font-mono text-ink">E</span></li>
                  <li className="flex justify-between gap-4"><span>Reset camera framing</span><span className="font-mono text-ink">R (Shift+R in Tasks)</span></li>
                  <li className="flex justify-between gap-4"><span>Hide or show interface</span><span className="font-mono text-ink">H</span></li>
                  <li className="flex justify-between gap-4"><span>Step back or return</span><span className="font-mono text-ink">Esc</span></li>
                </ul>
              </div>
              <p className="pt-3 border-t border-line text-[11px] text-ink-muted">
                Motion preference: <span className="font-mono text-ink">{capabilities.reducedMotion ? 'Reduced (instant transitions)' : 'Standard'}</span>. Switch to Lite 2D mode anytime in Settings.
              </p>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
