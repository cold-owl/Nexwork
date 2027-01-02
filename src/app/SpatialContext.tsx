import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  SPATIAL_PREF_STORAGE_KEY,
  createFrameBudgetState,
  detectQualityTier,
  getTierConfig,
  parseSavedQualityPreference,
  probeBrowserCapabilities,
  resolveEffectiveTier,
  updateFrameBudget,
  type HardwareCapabilities,
  type QualityPreference,
  type QualityTier,
  type TierRenderConfig,
} from '../lib/spatialEngine';
import { getCurrentWorldAvailability } from '../hooks/useWorldAvailability';
import {
  DEFAULT_THIRD_PERSON_DISTANCE_M,
  clampThirdPersonDistance,
  type NocturneCameraModeId,
} from '../lib/thirdPersonCamera';

export type NocturneTimeOfDay = 'day' | 'evening' | 'night';
export type NocturneCameraMode = NocturneCameraModeId;
export type NocturneCrowdDensity = 'off' | 'low' | 'medium' | 'high';
export type NocturneDrawDistance = 'near' | 'medium' | 'far';

export interface NocturneRenderSettings {
  timeOfDay: NocturneTimeOfDay;
  cameraMode: NocturneCameraMode;
  thirdPersonDistanceM: number;
  resolutionScale: 0.65 | 0.85 | 1.0 | 1.25;
  crowdDensity: NocturneCrowdDensity;
  drawDistance: NocturneDrawDistance;
  ambientMotion: boolean;
}

export const NOCTURNE_SETTINGS_STORAGE_KEY = 'draftwork.nocturne.render-settings.v2';

export const DEFAULT_RENDER_SETTINGS: NocturneRenderSettings = {
  timeOfDay: 'day',
  cameraMode: 'third-person',
  thirdPersonDistanceM: DEFAULT_THIRD_PERSON_DISTANCE_M,
  resolutionScale: 1.0,
  crowdDensity: 'medium',
  drawDistance: 'far',
  ambientMotion: true,
};

const TIME_OF_DAY_ORDER: readonly NocturneTimeOfDay[] = ['day', 'evening', 'night'];

interface SpatialContextValue {
  preference: QualityPreference;
  setPreference: (pref: QualityPreference) => void;
  capabilities: HardwareCapabilities;
  detectedTier: QualityTier;
  effectiveTier: QualityTier;
  tierConfig: TierRenderConfig;
  thermalStepDown: number;
  resetThermal: () => void;
  reportFrameTime: (frameMs: number) => void;
  renderSettings: NocturneRenderSettings;
  updateRenderSettings: (patch: Partial<NocturneRenderSettings>) => void;
  resetRenderSettings: () => void;
  cycleTimeOfDay: () => void;
}

const DEFAULT_CAPS: HardwareCapabilities = {
  webgl2Supported: true,
  webglSupported: true,
  webgpuSupported: false,
  isSoftwareGl: false,
  rendererName: 'Probing...',
  deviceMemoryGb: null,
  hardwareConcurrency: null,
  maxTextureSize: null,
  reducedMotion: false,
  saveData: false,
  coarsePointer: false,
};

const UNPROBED_INELIGIBLE_CAPS: HardwareCapabilities = {
  webgl2Supported: false,
  webglSupported: false,
  webgpuSupported: false,
  isSoftwareGl: false,
  rendererName: 'Skipped (World unavailable on this device)',
  deviceMemoryGb: null,
  hardwareConcurrency: null,
  maxTextureSize: null,
  reducedMotion: false,
  saveData: false,
  coarsePointer: true,
};

const SpatialContext = createContext<SpatialContextValue | null>(null);
const SpatialCapabilitiesContext = createContext<HardwareCapabilities | null>(null);
type SpatialSettingsActionsContextValue = Pick<SpatialContextValue, 'updateRenderSettings'>;
const SpatialSettingsActionsContext = createContext<SpatialSettingsActionsContextValue | null>(null);
type SpatialPresentationContextValue = Pick<SpatialContextValue, 'renderSettings' | 'updateRenderSettings'>;
const SpatialPresentationContext = createContext<SpatialPresentationContextValue | null>(null);

function readSavedPreference(): QualityPreference {
  if (typeof window === 'undefined') return 'auto';
  try {
    return parseSavedQualityPreference(window.localStorage.getItem(SPATIAL_PREF_STORAGE_KEY));
  } catch {
    return 'auto';
  }
}

function readSavedRenderSettings(): NocturneRenderSettings {
  if (typeof window === 'undefined') return DEFAULT_RENDER_SETTINGS;
  try {
    const raw = window.localStorage.getItem(NOCTURNE_SETTINGS_STORAGE_KEY);
    if (!raw) return DEFAULT_RENDER_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<NocturneRenderSettings>;
    return {
      timeOfDay:
        parsed.timeOfDay === 'day' || parsed.timeOfDay === 'evening' || parsed.timeOfDay === 'night'
          ? parsed.timeOfDay
          : DEFAULT_RENDER_SETTINGS.timeOfDay,
      cameraMode:
        parsed.cameraMode === 'first-person' ||
        parsed.cameraMode === 'third-person' ||
        parsed.cameraMode === 'orbit'
          ? parsed.cameraMode
          : DEFAULT_RENDER_SETTINGS.cameraMode,
      thirdPersonDistanceM: clampThirdPersonDistance(parsed.thirdPersonDistanceM),
      resolutionScale:
        parsed.resolutionScale === 0.65 ||
        parsed.resolutionScale === 0.85 ||
        parsed.resolutionScale === 1.0 ||
        parsed.resolutionScale === 1.25
          ? parsed.resolutionScale
          : DEFAULT_RENDER_SETTINGS.resolutionScale,
      crowdDensity:
        parsed.crowdDensity === 'off' ||
        parsed.crowdDensity === 'low' ||
        parsed.crowdDensity === 'medium' ||
        parsed.crowdDensity === 'high'
          ? parsed.crowdDensity
          : DEFAULT_RENDER_SETTINGS.crowdDensity,
      drawDistance:
        parsed.drawDistance === 'near' || parsed.drawDistance === 'medium' || parsed.drawDistance === 'far'
          ? parsed.drawDistance
          : DEFAULT_RENDER_SETTINGS.drawDistance,
      ambientMotion:
        typeof parsed.ambientMotion === 'boolean' ? parsed.ambientMotion : DEFAULT_RENDER_SETTINGS.ambientMotion,
    };
  } catch {
    return DEFAULT_RENDER_SETTINGS;
  }
}

export function SpatialProvider({ children }: { children: ReactNode }) {
  const [preference, setPreferenceState] = useState<QualityPreference>(readSavedPreference);
  const [renderSettings, setRenderSettings] = useState<NocturneRenderSettings>(readSavedRenderSettings);
  const initialProbeRef = useRef<boolean>(false);
  const [capabilities, setCapabilities] = useState<HardwareCapabilities>(() => {
    if (typeof window === 'undefined') return DEFAULT_CAPS;
    if (!getCurrentWorldAvailability().eligible) {
      return {
        ...UNPROBED_INELIGIBLE_CAPS,
        reducedMotion: Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches),
      };
    }
    initialProbeRef.current = true;
    return probeBrowserCapabilities();
  });
  const [thermalStepDown, setThermalStepDown] = useState(0);
  const budgetRef = useRef(createFrameBudgetState());
  const webglProbedRef = useRef(initialProbeRef.current);

  useEffect(() => {
    const mq = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    const pointerMq = window.matchMedia?.('(pointer: fine)');

    const probeIfEligible = () => {
      if (webglProbedRef.current) return;
      if (!getCurrentWorldAvailability().eligible) {
        setCapabilities({
          ...UNPROBED_INELIGIBLE_CAPS,
          reducedMotion: Boolean(mq?.matches),
        });
        return;
      }
      webglProbedRef.current = true;
      setCapabilities(probeBrowserCapabilities());
    };

    if (!webglProbedRef.current) {
      probeIfEligible();
    }

    const onMotionChange = (e: MediaQueryListEvent) => {
      setCapabilities((prev) => ({ ...prev, reducedMotion: e.matches }));
    };
    mq?.addEventListener?.('change', onMotionChange);
    window.addEventListener('resize', probeIfEligible, { passive: true });
    window.addEventListener('orientationchange', probeIfEligible, { passive: true });
    pointerMq?.addEventListener?.('change', probeIfEligible);
    return () => {
      mq?.removeEventListener?.('change', onMotionChange);
      window.removeEventListener('resize', probeIfEligible);
      window.removeEventListener('orientationchange', probeIfEligible);
      pointerMq?.removeEventListener?.('change', probeIfEligible);
    };
  }, []);

  const detectedTier = useMemo(() => detectQualityTier(capabilities), [capabilities]);

  const effectiveTier = useMemo(
    () =>
      resolveEffectiveTier({
        preference,
        detectedTier,
        webglSupported: capabilities.webgl2Supported || capabilities.webglSupported,
        thermalStepDown,
      }),
    [preference, detectedTier, capabilities.webgl2Supported, capabilities.webglSupported, thermalStepDown],
  );

  const tierConfig = useMemo(
    () =>
      getTierConfig(effectiveTier, {
        isSoftwareGl: capabilities.isSoftwareGl,
        reducedMotion: capabilities.reducedMotion,
      }),
    [effectiveTier, capabilities.isSoftwareGl, capabilities.reducedMotion],
  );

  useEffect(() => {
    const root = document.documentElement;
    root.dataset.spatialTier = effectiveTier;
    root.dataset.spatialPreference = preference;
    root.dataset.reducedMotion = capabilities.reducedMotion ? 'true' : 'false';
    root.dataset.timeOfDay = renderSettings.timeOfDay;
    root.dataset.cameraMode = renderSettings.cameraMode;
  }, [effectiveTier, preference, capabilities.reducedMotion, renderSettings.timeOfDay, renderSettings.cameraMode]);

  const updateRenderSettings = useCallback((patch: Partial<NocturneRenderSettings>) => {
    setRenderSettings((prev) => {
      const next = { ...prev, ...patch };
      try {
        window.localStorage.setItem(NOCTURNE_SETTINGS_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // Ignore storage restrictions
      }
      return next;
    });
  }, []);

  const resetRenderSettings = useCallback(() => {
    setRenderSettings(DEFAULT_RENDER_SETTINGS);
    try {
      window.localStorage.removeItem(NOCTURNE_SETTINGS_STORAGE_KEY);
    } catch {
      // Ignore storage restrictions
    }
  }, []);

  const cycleTimeOfDay = useCallback(() => {
    setRenderSettings((prev) => {
      const idx = TIME_OF_DAY_ORDER.indexOf(prev.timeOfDay);
      const nextTime = TIME_OF_DAY_ORDER[(idx + 1) % TIME_OF_DAY_ORDER.length];
      const next = { ...prev, timeOfDay: nextTime };
      try {
        window.localStorage.setItem(NOCTURNE_SETTINGS_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // Ignore storage restrictions
      }
      return next;
    });
  }, []);

  const setPreference = useCallback((pref: QualityPreference) => {
    setPreferenceState(pref);
    budgetRef.current = createFrameBudgetState();
    setThermalStepDown(0);
    try {
      window.localStorage.setItem(SPATIAL_PREF_STORAGE_KEY, pref);
    } catch {
      // Ignore storage access restriction
    }
  }, []);

  const resetThermal = useCallback(() => {
    budgetRef.current = createFrameBudgetState();
    setThermalStepDown(0);
  }, []);

  const reportFrameTime = useCallback(
    (frameMs: number) => {
      if (capabilities.isSoftwareGl || effectiveTier === 'lite') return;
      const next = updateFrameBudget(budgetRef.current, frameMs, tierConfig.targetFrameBudgetMs);
      budgetRef.current = next;
      if (next.stepDown !== thermalStepDown) {
        setThermalStepDown(next.stepDown);
      }
    },
    [capabilities.isSoftwareGl, effectiveTier, tierConfig.targetFrameBudgetMs, thermalStepDown],
  );

  const value = useMemo<SpatialContextValue>(
    () => ({
      preference,
      setPreference,
      capabilities,
      detectedTier,
      effectiveTier,
      tierConfig,
      thermalStepDown,
      resetThermal,
      reportFrameTime,
      renderSettings,
      updateRenderSettings,
      resetRenderSettings,
      cycleTimeOfDay,
    }),
    [
      preference,
      setPreference,
      capabilities,
      detectedTier,
      effectiveTier,
      tierConfig,
      thermalStepDown,
      resetThermal,
      reportFrameTime,
      renderSettings,
      updateRenderSettings,
      resetRenderSettings,
      cycleTimeOfDay,
    ],
  );

  const settingsActionsValue = useMemo<SpatialSettingsActionsContextValue>(
    () => ({ updateRenderSettings }),
    [updateRenderSettings],
  );
  const presentationValue = useMemo<SpatialPresentationContextValue>(
    () => ({ renderSettings, updateRenderSettings }),
    [renderSettings, updateRenderSettings],
  );

  return (
    <SpatialCapabilitiesContext.Provider value={capabilities}>
      <SpatialSettingsActionsContext.Provider value={settingsActionsValue}>
        <SpatialPresentationContext.Provider value={presentationValue}>
          <SpatialContext.Provider value={value}>{children}</SpatialContext.Provider>
        </SpatialPresentationContext.Provider>
      </SpatialSettingsActionsContext.Provider>
    </SpatialCapabilitiesContext.Provider>
  );
}

export function useSpatialSettingsActions(): SpatialSettingsActionsContextValue {
  const ctx = useContext(SpatialSettingsActionsContext);
  if (!ctx) {
    throw new Error('useSpatialSettingsActions must be used within SpatialProvider');
  }
  return ctx;
}

export function useSpatialPresentation(): SpatialPresentationContextValue {
  const ctx = useContext(SpatialPresentationContext);
  if (!ctx) {
    throw new Error('useSpatialPresentation must be used within SpatialProvider');
  }
  return ctx;
}

export function useSpatialCapabilities(): HardwareCapabilities {
  const ctx = useContext(SpatialCapabilitiesContext);
  if (!ctx) {
    throw new Error('useSpatialCapabilities must be used within SpatialProvider');
  }
  return ctx;
}

export function useSpatial(): SpatialContextValue {
  const ctx = useContext(SpatialContext);
  if (!ctx) {
    throw new Error('useSpatial must be used within SpatialProvider');
  }
  return ctx;
}
