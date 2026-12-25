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
    panelOpen,
    hudHidden,
    shortcutsOpen,
    setShortcutsOpen,
    toggleShortcuts,
    hoveredEntity,
    flyToDistrict,
    toggleOverview,
    togglePanel,
    toggleHudHidden,
    returnToHub,
    requestCameraReset,
    recentDistricts,
    projects,
    posts,
  } = useWorld();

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

  // Close mobile menu on district/mode transitions
  useEffect(() => {
    setMobileMenuOpen(false);
  }, [activeDistrict, viewMode]);

  // Global spatial keyboard shortcuts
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
        } else if (hudHidden) {
          toggleHudHidden();
        } else if (viewMode === 'overview') {
          toggleOverview();
        } else if (panelOpen) {
          togglePanel();
        } else if (activeDistrict !== 'home') {
          returnToHub();
        }
        return;
      }

      if (shortcutsOpen) return;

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
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    activeDistrict,
    flyToDistrict,
    hudHidden,
    mobileMenuOpen,
    panelOpen,
    requestCameraReset,
    returnToHub,
    setShortcutsOpen,
    shortcutsOpen,
    toggleHudHidden,
    toggleOverview,
    togglePanel,
    toggleShortcuts,
    viewMode,
  ]);

  const handleOpenSearch = () => {
    window.dispatchEvent(new CustomEvent('draftwork:open-palette'));
  };

  const handleLogout = async () => {
    setMobileMenuOpen(false);
    await logout();
    navigate('/');
  };

  const surfaceCls =
    theme === 'dark'
      ? 'bg-[#0b0f17] text-ink border-white/[0.12]'
      : 'bg-[#f4f7fb] text-ink border-[#0f172a]/[0.13]';

  const subtleBtnCls =
    theme === 'dark'
      ? 'text-[#edf1f7]/80 hover:text-white hover:bg-white/[0.08]'
      : 'text-[#0f131a]/80 hover:text-[#0f131a] hover:bg-[#0f131a]/[0.06]';

  const labelShadow =
    theme === 'dark'
      ? '0 1px 10px rgba(4, 7, 12, 0.92), 0 0 2px rgba(4, 7, 12, 0.95)'
      : '0 1px 8px rgba(240, 244, 250, 0.96), 0 0 2px rgba(255, 255, 255, 0.95)';

  const vpW = typeof window !== 'undefined' ? window.innerWidth : 1440;
  const vpH = typeof window !== 'undefined' ? window.innerHeight : 900;

  return (
    <>
      {/* 3D-Projected Editorial Wayfinding Labels (Zero boxed stickers, zero React re-renders) */}
      <div className="pointer-events-none fixed inset-0 z-10 overflow-hidden" aria-hidden={hudHidden}>
        {WORLD_DISTRICTS.map((d) => {
          const isActive = d.id === activeDistrict;
          const isRecent = recentDistricts.includes(d.id);
          return (
            <button
              key={d.id}
              ref={(el) => {
                labelRefs.current[d.id] = el;
              }}
              type="button"
              onClick={() => flyToDistrict(d.id)}
              style={{ opacity: 0, pointerEvents: 'none' }}
              className={`group fixed top-0 left-0 will-change-transform flex flex-col items-center gap-1 cursor-pointer whitespace-nowrap bg-transparent border-0 p-1 focus-visible:outline-none ${
                isActive
                  ? 'text-accent'
                  : theme === 'dark'
                    ? 'text-[#eef2f8]/88 hover:text-white'
                    : 'text-[#111827]/85 hover:text-[#0f172a]'
              }`}
              aria-label={`Open ${d.label} — ${d.purpose}`}
              title={`${d.label}: ${d.purpose}`}
            >
              <span
                className={`text-[11.5px] tracking-[0.025em] transition-transform duration-150 group-hover:-translate-y-0.5 ${
                  isActive ? 'font-semibold' : 'font-medium'
                }`}
                style={{ textShadow: labelShadow }}
              >
                {d.shortLabel}
              </span>
              <span
                aria-hidden="true"
                className={`w-[5px] h-[5px] rotate-45 transition-colors ${
                  isActive
                    ? 'bg-accent shadow-[0_0_8px_rgba(95,151,255,0.7)]'
                    : isRecent
                      ? 'bg-accent/70'
                      : theme === 'dark'
                        ? 'bg-white/45 group-hover:bg-accent'
                        : 'bg-[#0f172a]/35 group-hover:bg-accent'
                }`}
              />
            </button>
          );
        })}
      </div>

      {/* Viewport-aware Desktop Hover Tooltip */}
      {hoveredEntity && !hudHidden && !capabilities.coarsePointer ? (
        <div
          className={`pointer-events-none fixed z-30 max-w-[240px] px-3 py-2 border ${surfaceCls}`}
          style={{
            left: Math.min(vpW - 256, Math.max(12, hoveredEntity.x + 14)),
            top: Math.min(vpH - 130, Math.max(58, hoveredEntity.y - 52)),
          }}
        >
          <p className="text-xs font-display font-semibold text-ink truncate">
            {hoveredEntity.label}
          </p>
          <p className="text-[11px] text-ink-muted line-clamp-2 mt-0.5">
            {hoveredEntity.subtitle}
          </p>
        </div>
      ) : null}

      {/* Minimal Show-HUD Restore Button when H is toggled */}
      {hudHidden ? (
        <button
          type="button"
          onClick={toggleHudHidden}
          className={`fixed top-4 right-4 z-40 h-10 px-3.5 border flex items-center gap-2 text-xs font-mono cursor-pointer ${surfaceCls} hover:border-accent`}
          aria-label="Show world interface"
        >
          <Eye className="w-3.5 h-3.5" />
          <span>Show HUD</span>
        </button>
      ) : null}

      {/* Serene Top Architectural Bar (No boxed borders or debug coordinates) */}
      {!hudHidden ? (
        <>
          <div
            aria-hidden="true"
            className="pointer-events-none fixed inset-x-0 top-0 h-20 z-20"
            style={{
              background:
                theme === 'dark'
                  ? 'linear-gradient(to bottom, rgba(7,12,22,0.72) 0%, rgba(7,12,22,0.28) 58%, rgba(7,12,22,0) 100%)'
                  : 'linear-gradient(to bottom, rgba(226,233,242,0.78) 0%, rgba(226,233,242,0.28) 60%, rgba(226,233,242,0) 100%)',
            }}
          />
          <header
            className="fixed top-0 inset-x-0 z-30 px-4 sm:px-7 pt-3 sm:pt-4 flex items-center justify-between gap-4 pointer-events-none"
            aria-label="Draftwork spatial controls"
          >
          {/* Left: Clean Brand Wordmark + Quiet Active Space Context */}
          <div className="pointer-events-auto flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={returnToHub}
              className={`h-9 px-1.5 flex items-center gap-2.5 font-display text-[15px] font-semibold tracking-[-0.025em] transition-opacity hover:opacity-80 cursor-pointer shrink-0 ${
                theme === 'dark' ? 'text-[#f3f6fb]' : 'text-[#0f131a]'
              }`}
              aria-label="Return to Central Hub"
            >
              <DraftworkMonolithMark />
              <span className={`whitespace-nowrap ${activeDistrict !== 'home' ? 'hidden sm:inline' : 'inline'}`}>
                {BRAND_CONFIG.name}
              </span>
            </button>

            <span
              aria-hidden="true"
              className={`hidden sm:block w-px h-3.5 ${
                theme === 'dark' ? 'bg-white/20' : 'bg-[#0f131a]/18'
              }`}
            />

            <div className="hidden sm:flex items-center gap-2 text-[12.5px] min-w-0">
              <span
                className={`font-medium tracking-[-0.01em] truncate ${
                  theme === 'dark' ? 'text-[#edf1f7]/92' : 'text-[#0f131a]/90'
                }`}
              >
                {viewMode === 'overview' ? 'World Atlas' : current.label}
              </span>
              <span
                className={`hidden lg:inline text-[12px] truncate ${
                  theme === 'dark' ? 'text-[#a8b3c7]/75' : 'text-[#475569]/85'
                }`}
              >
                {viewMode === 'overview' ? '— Select a space' : `— ${current.purpose}`}
              </span>
            </div>
          </div>

          {/* Right: Quiet Borderless Utility Actions + Crisp Sign In */}
          <div className="pointer-events-auto relative flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={handleOpenSearch}
              className={`h-9 px-2.5 flex items-center gap-2 text-[12px] font-medium transition-colors cursor-pointer ${subtleBtnCls}`}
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
              className={`h-9 px-2.5 flex items-center gap-1.5 text-[12px] font-medium transition-colors cursor-pointer ${
                viewMode === 'overview'
                  ? 'bg-accent-solid text-white'
                  : subtleBtnCls
              }`}
              aria-label={viewMode === 'overview' ? 'Close world map' : 'Open world map atlas'}
              title="World map (O)"
            >
              <MapIcon className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">{viewMode === 'overview' ? 'Close' : 'Atlas'}</span>
            </button>

            {activeDistrict !== 'home' ? (
              <button
                type="button"
                onClick={togglePanel}
                className={`h-9 px-2.5 flex items-center gap-1.5 text-[12px] font-medium transition-colors cursor-pointer ${
                  panelOpen
                    ? subtleBtnCls
                    : 'bg-accent-solid text-white'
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
                    <span className="hidden md:inline">Panel</span>
                  </>
                )}
              </button>
            ) : null}

            <button
              type="button"
              onClick={requestCameraReset}
              className={`hidden md:flex h-9 w-9 items-center justify-center transition-colors cursor-pointer ${subtleBtnCls}`}
              aria-label="Reset camera view (R)"
              title="Reset camera (R)"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>

            <button
              type="button"
              onClick={toggleShortcuts}
              className={`hidden md:flex h-9 w-9 items-center justify-center transition-colors cursor-pointer ${subtleBtnCls}`}
              aria-label="Keyboard and navigation help (?)"
              title="Controls & shortcuts (?)"
            >
              <HelpCircle className="w-3.5 h-3.5" />
            </button>

            <button
              type="button"
              onClick={toggleHudHidden}
              className={`hidden lg:flex h-9 w-9 items-center justify-center transition-colors cursor-pointer ${subtleBtnCls}`}
              aria-label="Hide HUD (H)"
              title="Hide HUD (H)"
            >
              <EyeOff className="w-3.5 h-3.5" />
            </button>

            <button
              type="button"
              onClick={toggleTheme}
              className={`h-9 w-9 flex items-center justify-center transition-colors cursor-pointer ${subtleBtnCls}`}
              aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
            >
              {theme === 'dark' ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
            </button>

            <button
              type="button"
              onClick={() => setMobileMenuOpen((v) => !v)}
              aria-expanded={mobileMenuOpen}
              aria-label="More navigation options"
              className={`md:hidden h-9 w-9 flex items-center justify-center transition-colors cursor-pointer ${subtleBtnCls}`}
            >
              {mobileMenuOpen ? <X className="w-4 h-4" /> : <MoreHorizontal className="w-4 h-4" />}
            </button>

            {user ? (
              <div className="hidden md:flex items-center gap-1 ml-1">
                <Link
                  to="/notifications"
                  aria-label="Notifications"
                  className={`h-9 w-9 flex items-center justify-center transition-colors ${subtleBtnCls}`}
                >
                  <Bell className="w-3.5 h-3.5" />
                </Link>
                <button
                  type="button"
                  onClick={handleLogout}
                  className={`h-9 px-3 text-[12px] font-medium transition-colors cursor-pointer border ${surfaceCls} hover:border-accent`}
                >
                  Sign out
                </button>
              </div>
            ) : (
              <Link
                to="/login"
                className="ml-1.5 h-9 px-3.5 bg-accent-solid hover:bg-accent-solid-hover text-white flex items-center text-[12px] font-medium tracking-[-0.01em] whitespace-nowrap transition-colors"
              >
                Sign in
              </Link>
            )}

            {/* Mobile More Menu Sheet */}
            {mobileMenuOpen ? (
              <div
                role="menu"
                aria-label="Additional controls"
                className={`md:hidden absolute right-0 top-12 w-56 border shadow-lg divide-y divide-line ${surfaceCls}`}
              >
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    requestCameraReset();
                  }}
                  className="w-full h-11 px-3.5 flex items-center gap-2.5 text-xs text-ink hover:bg-surface-hover cursor-pointer"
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
                  className="w-full h-11 px-3.5 flex items-center gap-2.5 text-xs text-ink hover:bg-surface-hover cursor-pointer"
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
                  className="w-full h-11 px-3.5 flex items-center gap-2.5 text-xs text-ink hover:bg-surface-hover cursor-pointer"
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
                      className="w-full h-11 px-3.5 flex items-center gap-2.5 text-xs text-ink hover:bg-surface-hover"
                    >
                      <Bell className="w-3.5 h-3.5 text-ink-muted" />
                      <span>Notifications</span>
                    </Link>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={handleLogout}
                      className="w-full h-11 px-3.5 flex items-center gap-2.5 text-xs text-ink hover:bg-surface-hover cursor-pointer"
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

      {/* Sleek World Atlas Directory Overlay */}
      {!hudHidden && viewMode === 'overview' ? (
        <aside
          aria-label="World atlas directory"
          className={`fixed left-3 right-3 sm:right-auto sm:left-6 bottom-[70px] sm:bottom-[76px] z-20 sm:w-[300px] max-h-[42vh] sm:max-h-[calc(100vh-156px)] border flex flex-col overflow-hidden ${surfaceCls}`}
        >
          <div className="px-4 py-3 border-b border-line flex items-center justify-between gap-2 shrink-0">
            <div>
              <p className="text-[13px] font-display font-semibold tracking-[-0.015em] text-ink">World Atlas</p>
              <p className="text-[11px] text-ink-muted">Choose a destination</p>
            </div>
            <button
              type="button"
              onClick={toggleOverview}
              aria-label="Close world map"
              className="w-8 h-8 -mr-1 flex items-center justify-center text-ink-muted hover:text-ink cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="overflow-y-auto divide-y divide-line">
            {WORLD_DISTRICTS.map((d) => {
              const isCurrent = d.id === activeDistrict;
              const isRecent = recentDistricts.includes(d.id);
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
                  className={`w-full px-4 py-2.5 text-left flex items-center justify-between gap-3 transition-colors cursor-pointer ${
                    isCurrent ? 'bg-accent-soft/70 text-ink' : 'hover:bg-surface-hover/55 text-ink-secondary'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-[12.5px] font-medium text-ink truncate">{d.label}</span>
                      {countNote ? (
                        <span className="font-mono text-[10px] text-ink-muted tabular-nums">{countNote}</span>
                      ) : isRecent && !isCurrent ? (
                        <span className="w-1.5 h-1.5 bg-accent rounded-full shrink-0" aria-hidden="true" />
                      ) : null}
                    </div>
                    <p className="text-[11px] text-ink-muted truncate">{d.purpose}</p>
                  </div>
                  <ChevronRight className="w-3.5 h-3.5 text-ink-muted shrink-0" />
                </button>
              );
            })}
          </div>
        </aside>
      ) : null}

      {/* Minimal Architectural Floating Navigation Rail (Zero spreadsheet borders or numeric prefixes) */}
      {!hudHidden ? (
        <nav
          aria-label="World district navigation"
          className="fixed bottom-3 sm:bottom-4 inset-x-0 z-30 px-2.5 sm:px-6 flex justify-center pointer-events-none"
        >
          <div className={`pointer-events-auto max-w-full flex items-center border ${surfaceCls}`}>
            <button
              type="button"
              onClick={() => flyToDistrict(getAdjacentDistrict(activeDistrict, -1).id)}
              className="h-10 w-9 flex items-center justify-center text-ink-muted hover:text-ink transition-colors cursor-pointer shrink-0"
              aria-label="Previous space"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
            </button>

            <div
              ref={dockScrollRef}
              className="flex items-center overflow-x-auto no-scrollbar max-w-[calc(100vw-92px)] sm:max-w-[calc(100vw-132px)]"
            >
              {WORLD_DISTRICTS.map((d) => {
                const active = d.id === activeDistrict && viewMode !== 'overview';
                const recent = !active && recentDistricts.includes(d.id);
                return (
                  <button
                    key={d.id}
                    type="button"
                    data-district-nav={d.id}
                    onClick={() => flyToDistrict(d.id)}
                    aria-current={active ? 'location' : undefined}
                    title={`${d.label}: ${d.purpose}`}
                    className={`relative h-10 px-3 sm:px-3.5 flex items-center text-[11.5px] font-medium tracking-[0.005em] whitespace-nowrap transition-colors cursor-pointer shrink-0 ${
                      active
                        ? 'text-ink'
                        : 'text-ink-muted hover:text-ink'
                    }`}
                  >
                    <span>{d.shortLabel}</span>
                    {active ? (
                      <span
                        className="absolute bottom-0 inset-x-2.5 h-[2px] bg-accent"
                        aria-hidden="true"
                      />
                    ) : recent ? (
                      <span
                        className="absolute bottom-1.5 left-1/2 -translate-x-1/2 w-1 h-1 bg-accent/65"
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
              className="h-10 w-9 flex items-center justify-center text-ink-muted hover:text-ink transition-colors cursor-pointer shrink-0"
              aria-label="Next space"
            >
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </nav>
      ) : null}

      {/* Whisper-Quiet Desktop Interaction Cue */}
      {!hudHidden && activeDistrict === 'home' && viewMode === 'district' && !panelOpen ? (
        <div
          className={`hidden lg:flex fixed bottom-[20px] right-7 z-20 items-center gap-2 text-[11px] font-medium tracking-[0.01em] pointer-events-none ${
            theme === 'dark' ? 'text-[#a8b3c7]/62' : 'text-[#334155]/65'
          }`}
        >
          <Compass className="w-3 h-3 opacity-70" />
          <span>Drag to orbit · Scroll to zoom</span>
        </div>
      ) : null}

      {/* Accessible Navigation & Shortcuts Dialog */}
      {shortcutsOpen ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 px-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="shortcuts-dialog-title"
          onClick={() => setShortcutsOpen(false)}
        >
          <div
            className={`w-full max-w-md border shadow-xl overflow-hidden ${surfaceCls}`}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="h-12 px-4 border-b border-line flex items-center justify-between">
              <h2 id="shortcuts-dialog-title" className="font-display text-sm font-semibold text-ink">
                Navigation &amp; controls
              </h2>
              <button
                type="button"
                onClick={() => setShortcutsOpen(false)}
                aria-label="Close navigation help"
                className="w-10 h-10 -mr-2 flex items-center justify-center text-ink-muted hover:text-ink cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 space-y-4 text-xs">
              <div className="space-y-2">
                <p className="font-mono text-[11px] text-accent">Pointer &amp; touch</p>
                <ul className="space-y-1.5 text-ink-secondary">
                  <li className="flex justify-between gap-4"><span>Orbit around landmark</span><span className="font-mono text-ink">Drag</span></li>
                  <li className="flex justify-between gap-4"><span>Zoom in or out</span><span className="font-mono text-ink">Scroll / Pinch</span></li>
                  <li className="flex justify-between gap-4"><span>Open space or project</span><span className="font-mono text-ink">Click / Tap</span></li>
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
                  <li className="flex justify-between gap-4"><span>Reset camera framing</span><span className="font-mono text-ink">R</span></li>
                  <li className="flex justify-between gap-4"><span>Hide or show interface</span><span className="font-mono text-ink">H</span></li>
                  <li className="flex justify-between gap-4"><span>Close panel or return</span><span className="font-mono text-ink">Esc</span></li>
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
