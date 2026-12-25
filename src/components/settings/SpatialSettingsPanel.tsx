import { useSpatial } from '../../app/SpatialContext';
import { TIER_CONFIGS, type QualityPreference } from '../../lib/spatialEngine';
import { SpatialStage } from '../spatial/SpatialStage';
import { Button } from '../ui/Button';

const PREF_OPTIONS: Array<{ id: QualityPreference; label: string; hint: string }> = [
  { id: 'auto', label: 'Auto', hint: 'Matches device GPU capability' },
  { id: 'full', label: 'Full', hint: 'Shadows, reflections & detail' },
  { id: 'balanced', label: 'Balanced', hint: 'Optimized for mobile GPUs' },
  { id: 'lite', label: 'Lite', hint: 'Zero-GPU CSS & SVG depth' },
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
  } = useSpatial();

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
    </section>
  );
}
