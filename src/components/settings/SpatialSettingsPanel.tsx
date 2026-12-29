import {
  useSpatial,
  type NocturneCameraMode,
  type NocturneCrowdDensity,
  type NocturneDrawDistance,
  type NocturneTimeOfDay,
} from '../../app/SpatialContext';
import { usePersonalization } from '../../app/PersonalizationContext';
import {
  AVATAR_COAT_PALETTE,
  type InterfaceDensity,
  type PreferredWorkspaceLayout,
  type PresenceAvailability,
  type PresenceVisibility,
  type ReducedMotionPreference,
} from '../../lib/nocturnePersonalization';
import { getEndpointRoomByRoomId } from '../../lib/nocturneEndpointRegistry';
import type { MasterplanDistrictId } from '../../lib/nocturneMasterplan';
import { TIER_CONFIGS, type QualityPreference } from '../../lib/spatialEngine';
import { SpatialStage } from '../spatial/SpatialStage';
import { PWAInstallRow } from '../pwa/PWAInstallRow';
import { Button } from '../ui/Button';
import {
  MAX_THIRD_PERSON_DISTANCE_M,
  MIN_THIRD_PERSON_DISTANCE_M,
  THIRD_PERSON_DISTANCE_STEP_M,
  clampThirdPersonDistance,
} from '../../lib/thirdPersonCamera';

const PREF_OPTIONS: Array<{ id: QualityPreference; label: string; hint: string }> = [
  { id: 'auto', label: 'Auto', hint: 'Matches device GPU capability' },
  { id: 'full', label: 'Full', hint: 'Shadows, reflections & detail' },
  { id: 'balanced', label: 'Balanced', hint: 'Optimized for mobile GPUs' },
  { id: 'lite', label: 'Lite', hint: 'Zero-GPU CSS & SVG depth' },
];

const TIME_OPTIONS: Array<{ id: NocturneTimeOfDay; label: string }> = [
  { id: 'day', label: 'Day' },
  { id: 'evening', label: 'Evening' },
  { id: 'night', label: 'Night' },
];

const CAMERA_OPTIONS: Array<{ id: NocturneCameraMode; label: string }> = [
  { id: 'orbit', label: 'Orbit' },
  { id: 'first-person', label: 'First-person' },
  { id: 'third-person', label: 'Third-person' },
];

const RES_OPTIONS: Array<0.65 | 0.85 | 1.0 | 1.25> = [0.65, 0.85, 1.0, 1.25];

const CROWD_OPTIONS: Array<{ id: NocturneCrowdDensity; label: string }> = [
  { id: 'off', label: 'Off' },
  { id: 'low', label: 'Low' },
  { id: 'medium', label: 'Medium' },
  { id: 'high', label: 'High' },
];

const DRAW_OPTIONS: Array<{ id: NocturneDrawDistance; label: string }> = [
  { id: 'near', label: 'Near' },
  { id: 'medium', label: 'Medium' },
  { id: 'far', label: 'Far' },
];

const START_DISTRICTS: Array<{ id: MasterplanDistrictId; label: string }> = [
  { id: 'central-nexus', label: 'Central Nexus' },
  { id: 'project-district', label: 'Project District' },
  { id: 'task-court', label: 'Task Court' },
  { id: 'archive', label: 'Archive' },
  { id: 'observatory', label: 'Observatory' },
  { id: 'commons', label: 'Commons' },
  { id: 'frontier', label: 'Frontier' },
  { id: 'exchange', label: 'Exchange' },
  { id: 'the-academy', label: 'The Academy' },
];

export function SpatialSettingsPanel() {
  const {
    preference,
    setPreference,
    detectedTier,
    effectiveTier,
    capabilities,
    thermalStepDown,
    resetThermal,
    renderSettings,
    updateRenderSettings,
    resetRenderSettings,
  } = useSpatial();
  const {
    prefs,
    updatePrefs,
    toggleFavorite,
    clearDismissedRecommendations,
    resetPersonalization,
  } = usePersonalization();

  return (
    <section
      id="spatial"
      aria-labelledby="spatial-settings-heading"
      className="border-y border-line bg-canvas-subtle"
    >
      <div className="max-w-[1360px] mx-auto px-5 md:px-10 py-10 lg:py-12 grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
        <div className="lg:col-span-6 space-y-6">
          <div>
            <p className="text-[11px] font-mono uppercase tracking-[0.16em] text-accent">
              Display calibration
            </p>
            <h2
              id="spatial-settings-heading"
              className="mt-2 font-display text-3xl font-semibold tracking-[-0.025em] text-ink"
            >
              Rendering &amp; depth tier
            </h2>
            <p className="mt-2.5 text-sm text-ink-secondary leading-relaxed max-w-lg">
              Draftwork tunes geometry, reflections, and frame pacing to your hardware automatically. Every workflow stays complete without WebGL.
            </p>
          </div>

          {/* Machined hairline datum rows */}
          <div
            role="radiogroup"
            aria-label="3D rendering quality tier"
            className="border-y border-line divide-y divide-line"
          >
            {PREF_OPTIONS.map((opt, idx) => {
              const active = preference === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  onClick={() => setPreference(opt.id)}
                  className={`relative w-full px-4 py-4 flex items-center justify-between gap-4 text-left transition-colors cursor-pointer ${
                    active ? 'bg-surface/80 text-ink' : 'hover:bg-surface/35 text-ink-secondary'
                  }`}
                >
                  {active ? (
                    <span className="absolute left-0 top-0 bottom-0 w-[2px] bg-accent" aria-hidden="true" />
                  ) : null}
                  <div className="min-w-0">
                    <div className="flex items-center gap-3">
                      <span className={`font-mono text-[11px] ${active ? 'text-accent' : 'text-ink-muted'}`}>
                        0{idx + 1}
                      </span>
                      <span className="font-display text-base font-medium text-ink">
                        {opt.label}
                      </span>
                    </div>
                    <p className="mt-0.5 pl-7 text-xs text-ink-muted">
                      {opt.hint}
                    </p>
                  </div>
                  <span className={`font-mono text-[11px] uppercase tracking-[0.12em] shrink-0 ${active ? 'text-accent' : 'text-ink-muted'}`}>
                    {active ? 'Active' : 'Select'}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Capability readout ledger */}
          <dl className="grid grid-cols-2 sm:grid-cols-3 gap-x-6 gap-y-4 text-xs">
            <div>
              <dt className="font-mono text-[10px] uppercase tracking-[0.14em] text-ink-muted">Active tier</dt>
              <dd className="mt-1 font-mono text-ink">
                {TIER_CONFIGS[effectiveTier].label}
                {preference === 'auto' ? ` (${detectedTier})` : ''}
              </dd>
            </div>
            <div>
              <dt className="font-mono text-[10px] uppercase tracking-[0.14em] text-ink-muted">Backend</dt>
              <dd className="mt-1 font-mono text-ink">
                {effectiveTier === 'lite'
                  ? 'CSS / SVG'
                  : capabilities.webgpuSupported
                    ? 'WebGL2 (WebGPU)'
                    : capabilities.webgl2Supported
                      ? 'WebGL2'
                      : capabilities.webglSupported
                        ? 'WebGL1'
                        : 'Unavailable'}
              </dd>
            </div>
            <div>
              <dt className="font-mono text-[10px] uppercase tracking-[0.14em] text-ink-muted">Motion</dt>
              <dd className="mt-1 font-mono text-ink">
                {capabilities.reducedMotion ? 'Reduced' : 'Standard'}
              </dd>
            </div>
            <div className="col-span-2 sm:col-span-3 pt-3 border-t border-line">
              <dt className="font-mono text-[10px] uppercase tracking-[0.14em] text-ink-muted">Detected GPU / renderer</dt>
              <dd className="mt-1 font-mono text-ink-secondary truncate" title={capabilities.rendererName}>
                {capabilities.rendererName}
                {capabilities.isSoftwareGl ? ' · Software rendering' : ''}
              </dd>
            </div>
          </dl>

          {thermalStepDown > 0 ? (
            <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-line text-xs">
              <span className="text-warn">
                Quality stepped down automatically due to sustained frame pressure.
              </span>
              <Button size="sm" variant="secondary" onClick={resetThermal}>
                Restore tier
              </Button>
            </div>
          ) : null}
        </div>

        <div className="lg:col-span-6">
          <SpatialStage
            kind="settings"
            frameless
            data={{ previewTier: effectiveTier }}
            caption={`${TIER_CONFIGS[effectiveTier].label} tier · ${TIER_CONFIGS[effectiveTier].description}`}
            heightClass="h-[300px] sm:h-[360px] lg:h-[420px]"
          />
        </div>
      </div>

      {/* Live World & Atmosphere Settings — applied immediately without reload */}
      <div className="max-w-[1360px] mx-auto px-5 md:px-10 pb-10 lg:pb-12 pt-8 border-t border-line">
        <div className="flex flex-wrap items-end justify-between gap-4 mb-6">
          <div>
            <p className="text-[11px] font-mono uppercase tracking-[0.16em] text-accent">
              Nocturne megacity
            </p>
            <h3 className="mt-1 font-display text-xl font-semibold tracking-[-0.02em] text-ink">
              World &amp; atmosphere controls
            </h3>
            <p className="mt-1 text-xs text-ink-secondary">
              Changes persist in your browser and update the live 3D city immediately.
            </p>
          </div>
          <Button size="sm" variant="secondary" onClick={resetRenderSettings}>
            Reset defaults
          </Button>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
          {/* Segmented hairline option rows */}
          <div className="lg:col-span-7 border-y border-line divide-y divide-line">
            <div className="py-3.5 flex flex-wrap items-center justify-between gap-3">
              <span className="text-xs font-medium text-ink">Time of day</span>
              <div className="flex items-center gap-4" role="radiogroup" aria-label="Time of day">
                {TIME_OPTIONS.map((opt) => {
                  const active = renderSettings.timeOfDay === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      onClick={() => updateRenderSettings({ timeOfDay: opt.id })}
                      className={`relative py-1 font-mono text-[11px] transition-colors cursor-pointer ${
                        active ? 'text-accent font-medium' : 'text-ink-muted hover:text-ink'
                      }`}
                    >
                      {opt.label}
                      {active ? <span className="absolute bottom-0 inset-x-0 h-[1.5px] bg-accent" aria-hidden="true" /> : null}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="py-3.5 flex flex-wrap items-center justify-between gap-3">
              <span className="text-xs font-medium text-ink">Camera mode</span>
              <div className="flex items-center gap-4" role="radiogroup" aria-label="Camera mode">
                {CAMERA_OPTIONS.map((opt) => {
                  const active = renderSettings.cameraMode === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      onClick={() => updateRenderSettings({ cameraMode: opt.id })}
                      className={`relative py-1 font-mono text-[11px] transition-colors cursor-pointer ${
                        active ? 'text-accent font-medium' : 'text-ink-muted hover:text-ink'
                      }`}
                    >
                      {opt.label}
                      {active ? <span className="absolute bottom-0 inset-x-0 h-[1.5px] bg-accent" aria-hidden="true" /> : null}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="py-3.5 flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <label htmlFor="third-person-distance" className="text-xs font-medium text-ink block">
                  Follow distance
                </label>
                <span className="text-[11px] text-ink-muted">
                  Camera boom length in third-person mode
                </span>
              </div>
              <div className="flex items-center gap-3">
                <input
                  id="third-person-distance"
                  type="range"
                  min={MIN_THIRD_PERSON_DISTANCE_M}
                  max={MAX_THIRD_PERSON_DISTANCE_M}
                  step={THIRD_PERSON_DISTANCE_STEP_M}
                  value={renderSettings.thirdPersonDistanceM}
                  onChange={(e) =>
                    updateRenderSettings({
                      thirdPersonDistanceM: clampThirdPersonDistance(Number(e.target.value)),
                    })
                  }
                  aria-label="Third-person follow distance"
                  className="w-28 accent-[var(--color-accent)] cursor-pointer"
                />
                <span className="font-mono text-[11px] text-ink w-10 text-right tabular-nums">
                  {renderSettings.thirdPersonDistanceM.toFixed(1)}m
                </span>
              </div>
            </div>

            <div className="py-3.5 flex flex-wrap items-center justify-between gap-3">
              <span className="text-xs font-medium text-ink">Resolution scale</span>
              <div className="flex items-center gap-4" role="radiogroup" aria-label="Resolution scale">
                {RES_OPTIONS.map((val) => {
                  const active = renderSettings.resolutionScale === val;
                  return (
                    <button
                      key={val}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      onClick={() => updateRenderSettings({ resolutionScale: val })}
                      className={`relative py-1 font-mono text-[11px] transition-colors cursor-pointer ${
                        active ? 'text-accent font-medium' : 'text-ink-muted hover:text-ink'
                      }`}
                    >
                      {val.toFixed(2).replace(/\.00$/, '.0')}×
                      {active ? <span className="absolute bottom-0 inset-x-0 h-[1.5px] bg-accent" aria-hidden="true" /> : null}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="py-3.5 flex flex-wrap items-center justify-between gap-3">
              <span className="text-xs font-medium text-ink">Crowd density</span>
              <div className="flex items-center gap-4" role="radiogroup" aria-label="Crowd density">
                {CROWD_OPTIONS.map((opt) => {
                  const active = renderSettings.crowdDensity === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      onClick={() => updateRenderSettings({ crowdDensity: opt.id })}
                      className={`relative py-1 font-mono text-[11px] transition-colors cursor-pointer ${
                        active ? 'text-accent font-medium' : 'text-ink-muted hover:text-ink'
                      }`}
                    >
                      {opt.label}
                      {active ? <span className="absolute bottom-0 inset-x-0 h-[1.5px] bg-accent" aria-hidden="true" /> : null}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="py-3.5 flex flex-wrap items-center justify-between gap-3">
              <span className="text-xs font-medium text-ink">Draw distance</span>
              <div className="flex items-center gap-4" role="radiogroup" aria-label="Draw distance">
                {DRAW_OPTIONS.map((opt) => {
                  const active = renderSettings.drawDistance === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      onClick={() => updateRenderSettings({ drawDistance: opt.id })}
                      className={`relative py-1 font-mono text-[11px] transition-colors cursor-pointer ${
                        active ? 'text-accent font-medium' : 'text-ink-muted hover:text-ink'
                      }`}
                    >
                      {opt.label}
                      {active ? <span className="absolute bottom-0 inset-x-0 h-[1.5px] bg-accent" aria-hidden="true" /> : null}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Toggle hairline rows */}
          <div className="lg:col-span-5 border-y border-line divide-y divide-line">
            {(
              [
                { key: 'shadows', label: 'Directional shadows', hint: 'Real-time architectural shadow maps' },
                { key: 'reflections', label: 'Water & glass reflections', hint: 'Procedural IBL environment response' },
                { key: 'bloom', label: 'Restrained bloom', hint: 'Selective glow on accent trim & beacons' },
                { key: 'ambientMotion', label: 'Living city motion', hint: 'Transit pods, shuttles, elevators & fountains' },
                { key: 'particles', label: 'Atmospheric accents', hint: 'Subtle sky particles & depth cues' },
              ] as const
            ).map((item) => {
              const checked = renderSettings[item.key];
              return (
                <button
                  key={item.key}
                  type="button"
                  role="switch"
                  aria-checked={checked}
                  onClick={() => updateRenderSettings({ [item.key]: !checked })}
                  className="w-full py-3 flex items-center justify-between gap-4 text-left cursor-pointer hover:bg-surface/35 transition-colors px-1"
                >
                  <div className="min-w-0">
                    <div className="text-xs font-medium text-ink">{item.label}</div>
                    <div className="text-[11px] text-ink-muted truncate">{item.hint}</div>
                  </div>
                  <span
                    className={`font-mono text-[10.5px] uppercase tracking-[0.12em] shrink-0 ${
                      checked ? 'text-accent' : 'text-ink-muted'
                    }`}
                  >
                    {checked ? 'On' : 'Off'}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
        <div className="mt-8">
          <PWAInstallRow />
        </div>
      </div>

      {/* Phase 5 & 6 Personalization & Presence Controls — zero duplicate settings systems */}
      <div className="max-w-[1360px] mx-auto px-5 md:px-10 pb-12 pt-8 border-t border-line">
        <div className="flex flex-wrap items-end justify-between gap-4 mb-6">
          <div>
            <p className="text-[11px] font-mono uppercase tracking-[0.16em] text-accent">
              Personal environment &amp; presence
            </p>
            <h3 className="mt-1 font-display text-xl font-semibold tracking-[-0.02em] text-ink">
              Personalization &amp; collaboration
            </h3>
            <p className="mt-1 text-xs text-ink-secondary">
              Saved to your browser and synced to your account when signed in.
            </p>
          </div>
          <Button size="sm" variant="secondary" onClick={resetPersonalization}>
            Reset personalization
          </Button>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
          <div className="lg:col-span-7 border-y border-line divide-y divide-line">
            <div className="py-3.5 flex flex-wrap items-center justify-between gap-3">
              <label htmlFor="pref-start-district" className="text-xs font-medium text-ink">
                Preferred starting district
              </label>
              <select
                id="pref-start-district"
                value={prefs.preferredStartDistrict}
                onChange={(e) => updatePrefs({ preferredStartDistrict: e.target.value as MasterplanDistrictId })}
                className="bg-surface border border-line px-2.5 py-1.5 text-xs text-ink focus:outline-none focus:border-accent"
              >
                {START_DISTRICTS.map((d) => (
                  <option key={d.id} value={d.id}>{d.label}</option>
                ))}
              </select>
            </div>

            <div className="py-3.5 flex flex-wrap items-center justify-between gap-3">
              <span className="text-xs font-medium text-ink">Preferred workspace layout</span>
              <div className="flex items-center gap-4" role="radiogroup" aria-label="Preferred workspace layout">
                {(['split', 'world', 'focus'] as PreferredWorkspaceLayout[]).map((mode) => {
                  const active = prefs.preferredLayout === mode;
                  return (
                    <button
                      key={mode}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      onClick={() => updatePrefs({ preferredLayout: mode })}
                      className={`relative py-1 font-mono text-[11px] capitalize cursor-pointer ${
                        active ? 'text-accent font-medium' : 'text-ink-muted hover:text-ink'
                      }`}
                    >
                      {mode}
                      {active ? <span className="absolute bottom-0 inset-x-0 h-[1.5px] bg-accent" aria-hidden="true" /> : null}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="py-3.5 flex flex-wrap items-center justify-between gap-3">
              <span className="text-xs font-medium text-ink">Interface density</span>
              <div className="flex items-center gap-4" role="radiogroup" aria-label="Interface density">
                {(['comfortable', 'compact'] as InterfaceDensity[]).map((d) => {
                  const active = prefs.interfaceDensity === d;
                  return (
                    <button
                      key={d}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      onClick={() => updatePrefs({ interfaceDensity: d })}
                      className={`relative py-1 font-mono text-[11px] capitalize cursor-pointer ${
                        active ? 'text-accent font-medium' : 'text-ink-muted hover:text-ink'
                      }`}
                    >
                      {d}
                      {active ? <span className="absolute bottom-0 inset-x-0 h-[1.5px] bg-accent" aria-hidden="true" /> : null}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="py-3.5 flex flex-wrap items-center justify-between gap-3">
              <label htmlFor="pref-cam-sens" className="text-xs font-medium text-ink">
                Camera sensitivity ({prefs.cameraSensitivity.toFixed(1)}×)
              </label>
              <input
                id="pref-cam-sens"
                type="range"
                min={0.5}
                max={2.0}
                step={0.1}
                value={prefs.cameraSensitivity}
                onChange={(e) => updatePrefs({ cameraSensitivity: Number(e.target.value) })}
                className="w-40 accent-accent"
              />
            </div>

            <div className="py-3.5 flex flex-wrap items-center justify-between gap-3">
              <label htmlFor="pref-move-speed" className="text-xs font-medium text-ink">
                Movement speed ({prefs.movementSpeed.toFixed(1)}×)
              </label>
              <input
                id="pref-move-speed"
                type="range"
                min={0.7}
                max={1.4}
                step={0.1}
                value={prefs.movementSpeed}
                onChange={(e) => updatePrefs({ movementSpeed: Number(e.target.value) })}
                className="w-40 accent-accent"
              />
            </div>

            <div className="py-3.5 flex flex-wrap items-center justify-between gap-3">
              <span className="text-xs font-medium text-ink">Motion override</span>
              <div className="flex items-center gap-4" role="radiogroup" aria-label="Reduced motion override">
                {(['system', 'reduced', 'standard'] as ReducedMotionPreference[]).map((opt) => {
                  const active = prefs.reducedMotionOverride === opt;
                  return (
                    <button
                      key={opt}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      onClick={() => updatePrefs({ reducedMotionOverride: opt })}
                      className={`relative py-1 font-mono text-[11px] capitalize cursor-pointer ${
                        active ? 'text-accent font-medium' : 'text-ink-muted hover:text-ink'
                      }`}
                    >
                      {opt}
                      {active ? <span className="absolute bottom-0 inset-x-0 h-[1.5px] bg-accent" aria-hidden="true" /> : null}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="py-3.5 flex items-center justify-between gap-4">
              <div>
                <div className="text-xs font-medium text-ink">Adaptive recommendations</div>
                <div className="text-[11px] text-ink-muted">
                  Show explainable next-step suggestions from real tasks and projects
                </div>
              </div>
              <div className="flex items-center gap-3">
                {prefs.dismissedRecommendationIds.length > 0 ? (
                  <button
                    type="button"
                    onClick={clearDismissedRecommendations}
                    className="font-mono text-[10.5px] text-ink-muted hover:text-ink cursor-pointer"
                  >
                    Restore ({prefs.dismissedRecommendationIds.length})
                  </button>
                ) : null}
                <button
                  type="button"
                  role="switch"
                  aria-checked={prefs.adaptiveRecommendations}
                  onClick={() => updatePrefs({ adaptiveRecommendations: !prefs.adaptiveRecommendations })}
                  className={`font-mono text-[10.5px] uppercase tracking-[0.12em] cursor-pointer ${
                    prefs.adaptiveRecommendations ? 'text-accent' : 'text-ink-muted'
                  }`}
                >
                  {prefs.adaptiveRecommendations ? 'On' : 'Off'}
                </button>
              </div>
            </div>
          </div>

          <div className="lg:col-span-5 border-y border-line divide-y divide-line">
            <div className="py-3.5 flex flex-wrap items-center justify-between gap-3">
              <span className="text-xs font-medium text-ink">Presence visibility</span>
              <div className="flex items-center gap-3" role="radiogroup" aria-label="Presence visibility">
                {(['everyone', 'team', 'invisible'] as PresenceVisibility[]).map((v) => {
                  const active = prefs.presenceVisibility === v;
                  return (
                    <button
                      key={v}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      onClick={() => updatePrefs({ presenceVisibility: v })}
                      className={`relative py-1 font-mono text-[11px] capitalize cursor-pointer ${
                        active ? 'text-accent font-medium' : 'text-ink-muted hover:text-ink'
                      }`}
                    >
                      {v}
                      {active ? <span className="absolute bottom-0 inset-x-0 h-[1.5px] bg-accent" aria-hidden="true" /> : null}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="py-3.5 flex flex-wrap items-center justify-between gap-3">
              <span className="text-xs font-medium text-ink">Availability</span>
              <div className="flex items-center gap-3" role="radiogroup" aria-label="Availability">
                {(['available', 'focusing', 'busy', 'away'] as PresenceAvailability[]).map((av) => {
                  const active = prefs.availability === av;
                  return (
                    <button
                      key={av}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      onClick={() => updatePrefs({ availability: av })}
                      className={`relative py-1 font-mono text-[11px] capitalize cursor-pointer ${
                        active ? 'text-accent font-medium' : 'text-ink-muted hover:text-ink'
                      }`}
                    >
                      {av}
                      {active ? <span className="absolute bottom-0 inset-x-0 h-[1.5px] bg-accent" aria-hidden="true" /> : null}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="py-3.5 space-y-2">
              <label htmlFor="pref-status-msg" className="block text-xs font-medium text-ink">
                Status message
              </label>
              <input
                id="pref-status-msg"
                type="text"
                maxLength={80}
                value={prefs.statusMessage}
                onChange={(e) => updatePrefs({ statusMessage: e.target.value })}
                placeholder="e.g. Reviewing pull requests in Task Court"
                className="w-full bg-surface border border-line px-2.5 py-1.5 text-xs text-ink placeholder:text-ink-muted focus:outline-none focus:border-accent"
              />
            </div>

            <div className="py-3.5 flex items-center justify-between gap-3">
              <span className="text-xs font-medium text-ink">Avatar coat</span>
              <div className="flex items-center gap-1.5" role="radiogroup" aria-label="Avatar coat color">
                {AVATAR_COAT_PALETTE.map((hex) => {
                  const active = prefs.avatarColorHex === hex;
                  const css = `#${hex.toString(16).padStart(6, '0')}`;
                  return (
                    <button
                      key={hex}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      aria-label={`Coat color ${css}`}
                      onClick={() => updatePrefs({ avatarColorHex: hex })}
                      className={`w-5 h-5 cursor-pointer border transition-transform ${
                        active ? 'border-accent scale-110' : 'border-line hover:scale-105'
                      }`}
                      style={{ backgroundColor: css }}
                    />
                  );
                })}
              </div>
            </div>

            <div className="py-3.5 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-ink">Pinned favorite rooms</span>
                <span className="font-mono text-[10.5px] text-ink-muted tabular-nums">
                  {prefs.favoriteRoomIds.length}/8
                </span>
              </div>
              {prefs.favoriteRoomIds.length === 0 ? (
                <p className="text-[11px] text-ink-muted">
                  Star any room from the bottom Room Dock to pin it to Home and Quick Jump.
                </p>
              ) : (
                <div className="flex flex-wrap gap-1.5">
                  {prefs.favoriteRoomIds.map((id) => {
                    const rm = getEndpointRoomByRoomId(id);
                    if (!rm) return null;
                    return (
                      <button
                        key={id}
                        type="button"
                        onClick={() => toggleFavorite(id)}
                        className="px-2 py-1 text-[11px] bg-surface border border-line text-ink hover:border-danger hover:text-danger transition-colors cursor-pointer"
                        title="Click to remove favorite"
                      >
                        {rm.roomName} ×
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
