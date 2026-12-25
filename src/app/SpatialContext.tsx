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

const SpatialContext = createContext<SpatialContextValue | null>(null);

function readSavedPreference(): QualityPreference {
  if (typeof window === 'undefined') return 'auto';
  try {
    return parseSavedQualityPreference(window.localStorage.getItem(SPATIAL_PREF_STORAGE_KEY));
  } catch {
    return 'auto';
  }
}

export function SpatialProvider({ children }: { children: ReactNode }) {
  const [preference, setPreferenceState] = useState<QualityPreference>(readSavedPreference);
  const [capabilities, setCapabilities] = useState<HardwareCapabilities>(DEFAULT_CAPS);
  const [thermalStepDown, setThermalStepDown] = useState(0);
  const budgetRef = useRef(createFrameBudgetState());

  useEffect(() => {
    const probed = probeBrowserCapabilities();
    setCapabilities(probed);

    const mq = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    const onMotionChange = (e: MediaQueryListEvent) => {
      setCapabilities((prev) => ({ ...prev, reducedMotion: e.matches }));
    };
    mq?.addEventListener?.('change', onMotionChange);
    return () => {
      mq?.removeEventListener?.('change', onMotionChange);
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
  }, [effectiveTier, preference, capabilities.reducedMotion]);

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
    }),
    [preference, setPreference, capabilities, detectedTier, effectiveTier, tierConfig, thermalStepDown, resetThermal, reportFrameTime],
  );

  return <SpatialContext.Provider value={value}>{children}</SpatialContext.Provider>;
}

export function useSpatial(): SpatialContextValue {
  const ctx = useContext(SpatialContext);
  if (!ctx) {
    throw new Error('useSpatial must be used within SpatialProvider');
  }
  return ctx;
}
