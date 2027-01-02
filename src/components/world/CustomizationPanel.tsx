import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { Car, Check, RotateCcw, Sparkles, User, X } from 'lucide-react';
import { usePersonalization } from '../../app/PersonalizationContext';
import {
  AVATAR_ACCESSORY_STYLES,
  AVATAR_ACCENT_COLORS,
  AVATAR_COAT_COLORS,
  AVATAR_FOOTWEAR_COLORS,
  AVATAR_HAIR_COLORS,
  AVATAR_HAIR_STYLES,
  AVATAR_LOWER_COLORS,
  AVATAR_OUTFIT_STYLES,
  AVATAR_PRESETS,
  AVATAR_SKIN_TONES,
  AVATAR_UPPER_COLORS,
  DEFAULT_AVATAR_APPEARANCE,
  DEFAULT_VEHICLE_APPEARANCE,
  VEHICLE_BODY_COLORS,
  VEHICLE_CANOPY_TINTS,
  VEHICLE_DECAL_STYLES,
  VEHICLE_EMISSIVE_COLORS,
  VEHICLE_PRESETS,
  VEHICLE_PROPULSION_STYLES,
  VEHICLE_TRIM_COLORS,
  hexToCssColor,
  type AvatarAppearance,
  type ColorSwatch,
  type VehicleAppearance,
} from '../../lib/nocturneCustomization';
import { AVATAR_COAT_PALETTE } from '../../lib/nocturnePersonalization';
import { NOCTURNE_OPEN_CUSTOMIZATION_EVENT, type OpenCustomizationEventDetail } from '../../lib/nocturneEvents';
import { createLocalPlayerCharacter, type LocalPlayerCharacterRig } from './localPlayerCharacterMesh';
import { createHoverVehicle, type HoverVehicleRig } from './hoverVehicleMesh';
import { createInitialCharacterAnimState, stepCharacterAnimation } from '../../lib/localPlayerCharacter';

function SwatchGroup({
  label,
  swatches,
  value,
  onChange,
}: {
  label: string;
  swatches: readonly ColorSwatch[];
  value: number;
  onChange: (hex: number) => void;
}) {
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between text-[11px] font-medium tracking-wide text-slate-300/90 uppercase">
        <span>{label}</span>
        <span className="font-normal normal-case text-slate-400">
          {swatches.find((s) => s.hex === value)?.label ?? ''}
        </span>
      </div>
      <div className="flex flex-wrap gap-1.5">
        {swatches.map((s) => {
          const active = s.hex === value;
          return (
            <button
              key={s.hex}
              type="button"
              title={s.label}
              aria-label={`${label}: ${s.label}`}
              aria-pressed={active}
              onClick={() => onChange(s.hex)}
              className={`h-7 w-7 rounded-lg border transition-transform hover:scale-105 focus:outline-none focus:ring-2 focus:ring-sky-400/70 ${
                active ? 'border-white ring-2 ring-sky-400/80 scale-105' : 'border-white/15'
              }`}
              style={{ backgroundColor: hexToCssColor(s.hex) }}
            />
          );
        })}
      </div>
    </div>
  );
}

function OptionPills<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: readonly { id: T; label: string }[];
  value: T;
  onChange: (id: T) => void;
}) {
  return (
    <div className="space-y-1.5">
      <div className="text-[11px] font-medium tracking-wide text-slate-300/90 uppercase">{label}</div>
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
        {options.map((opt) => {
          const active = opt.id === value;
          return (
            <button
              key={opt.id}
              type="button"
              aria-pressed={active}
              onClick={() => onChange(opt.id)}
              className={`px-2.5 py-1.5 rounded-lg border text-xs font-medium transition-colors truncate ${
                active
                  ? 'border-sky-400/70 bg-sky-500/20 text-sky-100'
                  : 'border-white/10 bg-white/[0.04] text-slate-300 hover:bg-white/[0.08] hover:text-white'
              }`}
            >
              {opt.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function Live3DPreview({
  tab,
  avatar,
  vehicle,
}: {
  tab: 'character' | 'vehicle';
  avatar: AvatarAppearance;
  vehicle: VehicleAppearance;
}) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const avatarRigRef = useRef<LocalPlayerCharacterRig | null>(null);
  const vehicleRigRef = useRef<HoverVehicleRig | null>(null);
  const tabRef = useRef(tab);
  tabRef.current = tab;
  const yawRef = useRef(0.45);
  const draggingRef = useRef(false);
  const lastXRef = useRef(0);
  const [webglFailed, setWebglFailed] = useState(false);

  useEffect(() => {
    const container = hostRef.current;
    if (!container) return;

    const isSoftwareGl = (() => {
      try {
        const probe = document.createElement('canvas').getContext('webgl2');
        if (!probe) return true;
        const ext = probe.getExtension('WEBGL_debug_renderer_info');
        const param = ext ? ext.UNMASKED_RENDERER_WEBGL : probe.RENDERER;
        const gpu = String(probe.getParameter(param) ?? '');
        probe.getExtension('WEBGL_lose_context')?.loseContext();
        return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
      } catch {
        return true;
      }
    })();

    let renderer: THREE.WebGLRenderer | null = null;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: !isSoftwareGl,
        alpha: true,
        powerPreference: isSoftwareGl ? 'default' : 'low-power',
      });
    } catch {
      setWebglFailed(true);
      return;
    }

    const width = Math.max(240, container.clientWidth || 320);
    const height = Math.max(220, container.clientHeight || 320);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.15;
    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(34, width / height, 0.1, 40);

    // Clean studio three-point lighting + front fill so dark hulls read clearly
    scene.add(new THREE.HemisphereLight(0xdceeff, 0x2a3550, 1.85));
    const keyLight = new THREE.DirectionalLight(0xfff4e6, 2.5);
    keyLight.position.set(3.2, 5.4, 4.5);
    scene.add(keyLight);
    const fillLight = new THREE.DirectionalLight(0xa5d8ff, 1.15);
    fillLight.position.set(0, 2.0, 6.0);
    scene.add(fillLight);
    const rimLight = new THREE.DirectionalLight(0x52c8ff, 1.5);
    rimLight.position.set(-4.0, 2.8, -3.5);
    scene.add(rimLight);

    // Subtle circular studio plinth
    const plinthGeo = new THREE.CylinderGeometry(1.9, 2.1, 0.08, 40);
    const plinthMat = new THREE.MeshStandardMaterial({
      color: 0x161f30,
      metalness: 0.55,
      roughness: 0.35,
    });
    const plinth = new THREE.Mesh(plinthGeo, plinthMat);
    plinth.position.y = -0.04;
    scene.add(plinth);

    const ringGeo = new THREE.RingGeometry(1.86, 1.92, 48);
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      depthWrite: false,
      opacity: 0.45,
    });
    const ring = new THREE.Mesh(ringGeo, ringMat);
    ring.position.y = 0.005;
    scene.add(ring);

    const avatarRig = createLocalPlayerCharacter({ appearance: avatar, castShadow: false });
    const vehicleRig = createHoverVehicle();
    vehicleRig.setAppearance(vehicle);
    vehicleRig.setFirstPersonMode(false);
    vehicleRig.setBodyVisible(true);
    scene.add(avatarRig.root, vehicleRig.root);
    avatarRigRef.current = avatarRig;
    vehicleRigRef.current = vehicleRig;

    let animState = createInitialCharacterAnimState();
    let rafId = 0;
    let timerId = 0;
    let disposed = false;
    let glLost = false;
    let lastTs = performance.now();

    const scheduleNext = () => {
      if (disposed || glLost) return;
      if (isSoftwareGl) {
        timerId = window.setTimeout(() => {
          timerId = 0;
          if (!disposed && !glLost) {
            rafId = window.requestAnimationFrame(renderFrame);
          }
        }, 80);
      } else {
        rafId = window.requestAnimationFrame(renderFrame);
      }
    };

    const renderFrame = (ts: number) => {
      rafId = 0;
      if (disposed || glLost || !renderer) return;
      const dt = Math.min(0.05, Math.max(0.001, (ts - lastTs) / 1000));
      lastTs = ts;

      if (!draggingRef.current) {
        yawRef.current += dt * 0.35;
      }

      const showVehicle = tabRef.current === 'vehicle';
      avatarRig.setVisible(!showVehicle);
      vehicleRig.setVisible(showVehicle);

      if (showVehicle) {
        const aspectBoost = camera.aspect < 1 ? Math.min(1.85, 1.05 / Math.max(0.55, camera.aspect)) : 1;
        camera.position.set(0, 2.35 * (0.85 + aspectBoost * 0.15), 6.2 * aspectBoost);
        camera.lookAt(0, 0.56, 0);
        plinth.scale.set(1.26, 1, 1.26);
        ring.scale.set(1.26, 1.26, 1);
        vehicleRig.update({
          x: 0,
          y: 0.18,
          z: 0,
          yaw: yawRef.current,
          dtSec: dt,
          speedMps: 0,
          lateralSpeedMps: 0,
          boost: false,
          reducedMotion: false,
        });
      } else {
        const aspectBoost = camera.aspect < 0.85 ? Math.min(1.25, 0.85 / Math.max(0.55, camera.aspect)) : 1;
        camera.position.set(0, 1.26, 3.65 * aspectBoost);
        camera.lookAt(0, 0.90, 0);
        plinth.scale.set(0.66, 1, 0.66);
        ring.scale.set(0.66, 0.66, 1);
        avatarRig.root.rotation.y = yawRef.current;
        const stepped = stepCharacterAnimation(
          animState,
          { speedMps: 0, isRunning: false, grounded: true },
          dt,
        );
        animState = stepped.state;
        avatarRig.applyPose(stepped.pose);
      }

      renderer.render(scene, camera);
      scheduleNext();
    };
    rafId = window.requestAnimationFrame(renderFrame);

    const onContextLost = (e: Event) => {
      e.preventDefault();
      glLost = true;
      if (rafId) {
        window.cancelAnimationFrame(rafId);
        rafId = 0;
      }
      if (timerId) {
        window.clearTimeout(timerId);
        timerId = 0;
      }
      renderer?.renderLists.dispose();
    };
    const onContextRestored = () => {
      if (disposed || !renderer) return;
      glLost = false;
      avatarRig.refreshAfterContextRestore?.();
      vehicleRig.refreshAfterContextRestore?.();
      lastTs = performance.now();
      scheduleNext();
    };
    renderer.domElement.addEventListener('webglcontextlost', onContextLost);
    renderer.domElement.addEventListener('webglcontextrestored', onContextRestored);

    const onResize = () => {
      if (!renderer || !container || glLost) return;
      const w = Math.max(240, container.clientWidth || 320);
      const h = Math.max(220, container.clientHeight || 320);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };
    window.addEventListener('resize', onResize);

    return () => {
      disposed = true;
      if (rafId) window.cancelAnimationFrame(rafId);
      if (timerId) window.clearTimeout(timerId);
      renderer?.domElement.removeEventListener('webglcontextlost', onContextLost);
      renderer?.domElement.removeEventListener('webglcontextrestored', onContextRestored);
      window.removeEventListener('resize', onResize);
      avatarRig.dispose();
      vehicleRig.dispose();
      avatarRigRef.current = null;
      vehicleRigRef.current = null;
      plinthGeo.dispose();
      plinthMat.dispose();
      ringGeo.dispose();
      ringMat.dispose();
      renderer?.renderLists.dispose();
      renderer?.dispose();
      container.innerHTML = '';
    };
    // Preview mounts once per modal open; draft state updates are pushed via effects below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    avatarRigRef.current?.setAppearance(avatar);
  }, [avatar]);

  useEffect(() => {
    vehicleRigRef.current?.setAppearance(vehicle);
  }, [vehicle]);

  return (
    <div
      ref={hostRef}
      data-testid="customization-3d-preview"
      onPointerDown={(e) => {
        draggingRef.current = true;
        lastXRef.current = e.clientX;
        (e.currentTarget as HTMLDivElement).setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => {
        if (!draggingRef.current) return;
        const dx = e.clientX - lastXRef.current;
        lastXRef.current = e.clientX;
        yawRef.current += dx * 0.014;
      }}
      onPointerUp={() => {
        draggingRef.current = false;
      }}
      onPointerCancel={() => {
        draggingRef.current = false;
      }}
      className="relative h-64 lg:h-full min-h-[260px] w-full rounded-2xl border border-white/10 bg-gradient-to-b from-[#0d1424] via-[#10192b] to-[#080d17] overflow-hidden cursor-grab active:cursor-grabbing select-none"
    >
      {webglFailed ? (
        <div className="flex h-full flex-col items-center justify-center p-6 text-center text-xs text-slate-300 gap-2">
          <Sparkles className="h-5 w-5 text-sky-400" />
          <p>Live 3D preview unavailable in this browser context. Your changes still apply in World.</p>
          <div className="mt-2 flex gap-2">
            <span
              className="h-5 w-5 rounded-full border border-white/25"
              style={{
                backgroundColor: hexToCssColor(tab === 'vehicle' ? vehicle.bodyColorHex : avatar.coatColorHex),
              }}
            />
            <span
              className="h-5 w-5 rounded-full border border-white/25"
              style={{
                backgroundColor: hexToCssColor(tab === 'vehicle' ? vehicle.emissiveColorHex : avatar.accentColorHex),
              }}
            />
          </div>
        </div>
      ) : null}
      <div className="pointer-events-none absolute bottom-3 inset-x-0 text-center text-[10px] tracking-wider uppercase text-slate-400/80">
        Drag to rotate
      </div>
    </div>
  );
}

export interface CustomizationPanelProps {
  /** Monotonic request from the world shell, used when this panel is loaded on first demand. */
  openRequest?: { sequence: number; detail?: OpenCustomizationEventDetail } | null;
}

export function CustomizationPanel({ openRequest = null }: CustomizationPanelProps) {
  const { prefs, savePrefs } = usePersonalization();
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<'character' | 'vehicle'>('character');
  const [draftAvatar, setDraftAvatar] = useState<AvatarAppearance>(prefs.avatarAppearance);
  const [draftVehicle, setDraftVehicle] = useState<VehicleAppearance>(prefs.vehicleAppearance);
  const [saving, setSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  useEffect(() => {
    const onOpen = (ev: Event) => {
      const detail = (ev as CustomEvent<OpenCustomizationEventDetail | undefined>).detail;
      if (detail?.tab === 'vehicle' || detail?.tab === 'character') {
        setTab(detail.tab);
      }
      setDraftAvatar(prefs.avatarAppearance);
      setDraftVehicle(prefs.vehicleAppearance);
      setSaveMessage(null);
      setOpen(true);
    };
    window.addEventListener(NOCTURNE_OPEN_CUSTOMIZATION_EVENT, onOpen);
    return () => window.removeEventListener(NOCTURNE_OPEN_CUSTOMIZATION_EVENT, onOpen);
  }, [prefs.avatarAppearance, prefs.vehicleAppearance]);

  useEffect(() => {
    if (!openRequest) return;
    const detail = openRequest.detail;
    if (detail?.tab === 'vehicle' || detail?.tab === 'character') {
      setTab(detail.tab);
    }
    setDraftAvatar(prefs.avatarAppearance);
    setDraftVehicle(prefs.vehicleAppearance);
    setSaveMessage(null);
    setOpen(true);
  }, [openRequest, prefs.avatarAppearance, prefs.vehicleAppearance]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [open]);

  if (!open) return null;

  const handleSave = async () => {
    setSaving(true);
    setSaveMessage(null);
    const syncedLegacyCoat = AVATAR_COAT_PALETTE.includes(draftAvatar.coatColorHex)
      ? draftAvatar.coatColorHex
      : prefs.avatarColorHex;
    const result = await savePrefs({
      avatarColorHex: syncedLegacyCoat,
      avatarAppearance: draftAvatar,
      vehicleAppearance: draftVehicle,
    });
    setSaving(false);
    if (result.ok) {
      setSaveMessage({ kind: 'ok', text: 'Appearance saved.' });
      window.setTimeout(() => setOpen(false), 450);
    } else {
      setSaveMessage({ kind: 'err', text: result.error ?? 'Could not save changes.' });
    }
  };

  const handleReset = () => {
    if (tab === 'character') {
      setDraftAvatar({ ...DEFAULT_AVATAR_APPEARANCE });
    } else {
      setDraftVehicle({ ...DEFAULT_VEHICLE_APPEARANCE });
    }
    setSaveMessage(null);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Avatar and Vehicle Customization"
      data-testid="customization-panel"
      className="fixed inset-0 z-[80] flex items-center justify-center bg-[#060912]/88 p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) setOpen(false);
      }}
    >
      <div className="relative flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-3xl border border-white/15 bg-[#0c1220]/95 shadow-2xl text-slate-100">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-white/10 px-6 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-sky-500/15 text-sky-300 border border-sky-400/25">
              <Sparkles className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-base font-semibold tracking-tight text-white">Appearance Studio</h2>
              <p className="text-xs text-slate-400">Customize your avatar and hover vehicle with live sync.</p>
            </div>
          </div>
          <button
            type="button"
            aria-label="Close appearance studio"
            onClick={() => setOpen(false)}
            className="rounded-xl p-2 text-slate-400 hover:bg-white/10 hover:text-white transition-colors"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Mode Tabs */}
        <div className="flex items-center gap-2 border-b border-white/10 px-6 py-2.5 bg-white/[0.02]">
          <button
            type="button"
            data-testid="custom-tab-character"
            onClick={() => setTab('character')}
            className={`inline-flex items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-medium transition-colors ${
              tab === 'character'
                ? 'bg-sky-500/20 text-sky-100 border border-sky-400/50'
                : 'text-slate-300 border border-transparent hover:bg-white/[0.06]'
            }`}
          >
            <User className="h-3.5 w-3.5" />
            Character
          </button>
          <button
            type="button"
            data-testid="custom-tab-vehicle"
            onClick={() => setTab('vehicle')}
            className={`inline-flex items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-medium transition-colors ${
              tab === 'vehicle'
                ? 'bg-sky-500/20 text-sky-100 border border-sky-400/50'
                : 'text-slate-300 border border-transparent hover:bg-white/[0.06]'
            }`}
          >
            <Car className="h-3.5 w-3.5" />
            Hover Vehicle
          </button>
        </div>

        {/* Main Body */}
        <div className="grid flex-1 min-h-0 grid-cols-1 lg:grid-cols-12 gap-5 p-6 overflow-y-auto">
          <div className="lg:col-span-5 flex flex-col gap-3">
            <Live3DPreview tab={tab} avatar={draftAvatar} vehicle={draftVehicle} />
            <div className="text-[11px] text-slate-400 text-center">
              {tab === 'vehicle'
                ? 'Cosmetic choices never affect vehicle speed or collision handling.'
                : 'Changes sync automatically to other explorers in your district.'}
            </div>
          </div>

          <div className="lg:col-span-7 space-y-5 lg:max-h-[54vh] lg:overflow-y-auto lg:pr-2">
            {tab === 'character' ? (
              <>
                <OptionPills
                  label="Preset"
                  options={AVATAR_PRESETS.map((p) => ({ id: p.id, label: p.label }))}
                  value={draftAvatar.presetId}
                  onChange={(id) => {
                    const preset = AVATAR_PRESETS.find((p) => p.id === id);
                    if (preset) setDraftAvatar({ ...preset.appearance });
                  }}
                />
                <SwatchGroup
                  label="Coat / Outer Layer"
                  swatches={AVATAR_COAT_COLORS}
                  value={draftAvatar.coatColorHex}
                  onChange={(hex) => setDraftAvatar((prev) => ({ ...prev, coatColorHex: hex }))}
                />
                <OptionPills
                  label="Outfit Style"
                  options={AVATAR_OUTFIT_STYLES}
                  value={draftAvatar.outfitStyle}
                  onChange={(outfitStyle) => setDraftAvatar((prev) => ({ ...prev, outfitStyle }))}
                />
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <SwatchGroup
                    label="Upper Garment"
                    swatches={AVATAR_UPPER_COLORS}
                    value={draftAvatar.upperColorHex}
                    onChange={(hex) => setDraftAvatar((prev) => ({ ...prev, upperColorHex: hex }))}
                  />
                  <SwatchGroup
                    label="Trousers"
                    swatches={AVATAR_LOWER_COLORS}
                    value={draftAvatar.lowerColorHex}
                    onChange={(hex) => setDraftAvatar((prev) => ({ ...prev, lowerColorHex: hex }))}
                  />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <SwatchGroup
                    label="Skin Tone"
                    swatches={AVATAR_SKIN_TONES}
                    value={draftAvatar.skinToneHex}
                    onChange={(hex) => setDraftAvatar((prev) => ({ ...prev, skinToneHex: hex }))}
                  />
                  <SwatchGroup
                    label="Hair Color"
                    swatches={AVATAR_HAIR_COLORS}
                    value={draftAvatar.hairColorHex}
                    onChange={(hex) => setDraftAvatar((prev) => ({ ...prev, hairColorHex: hex }))}
                  />
                </div>
                <OptionPills
                  label="Hair Style"
                  options={AVATAR_HAIR_STYLES}
                  value={draftAvatar.hairStyle}
                  onChange={(hairStyle) => setDraftAvatar((prev) => ({ ...prev, hairStyle }))}
                />
                <OptionPills
                  label="Accessories"
                  options={AVATAR_ACCESSORY_STYLES}
                  value={draftAvatar.accessory}
                  onChange={(accessory) => setDraftAvatar((prev) => ({ ...prev, accessory }))}
                />
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <SwatchGroup
                    label="Accent Glow"
                    swatches={AVATAR_ACCENT_COLORS}
                    value={draftAvatar.accentColorHex}
                    onChange={(hex) => setDraftAvatar((prev) => ({ ...prev, accentColorHex: hex }))}
                  />
                  <SwatchGroup
                    label="Footwear"
                    swatches={AVATAR_FOOTWEAR_COLORS}
                    value={draftAvatar.footwearColorHex}
                    onChange={(hex) => setDraftAvatar((prev) => ({ ...prev, footwearColorHex: hex }))}
                  />
                </div>
              </>
            ) : (
              <>
                <OptionPills
                  label="Preset"
                  options={VEHICLE_PRESETS.map((p) => ({ id: p.id, label: p.label }))}
                  value={draftVehicle.presetId}
                  onChange={(id) => {
                    const preset = VEHICLE_PRESETS.find((p) => p.id === id);
                    if (preset) setDraftVehicle({ ...preset.appearance });
                  }}
                />
                <SwatchGroup
                  label="Body Paint"
                  swatches={VEHICLE_BODY_COLORS}
                  value={draftVehicle.bodyColorHex}
                  onChange={(hex) => setDraftVehicle((prev) => ({ ...prev, bodyColorHex: hex }))}
                />
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <SwatchGroup
                    label="Secondary Trim"
                    swatches={VEHICLE_TRIM_COLORS}
                    value={draftVehicle.trimColorHex}
                    onChange={(hex) => setDraftVehicle((prev) => ({ ...prev, trimColorHex: hex }))}
                  />
                  <SwatchGroup
                    label="Canopy Tint"
                    swatches={VEHICLE_CANOPY_TINTS}
                    value={draftVehicle.canopyTintHex}
                    onChange={(hex) => setDraftVehicle((prev) => ({ ...prev, canopyTintHex: hex }))}
                  />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <SwatchGroup
                    label="Emissive Light"
                    swatches={VEHICLE_EMISSIVE_COLORS}
                    value={draftVehicle.emissiveColorHex}
                    onChange={(hex) => setDraftVehicle((prev) => ({ ...prev, emissiveColorHex: hex }))}
                  />
                  <SwatchGroup
                    label="Underglow"
                    swatches={VEHICLE_EMISSIVE_COLORS}
                    value={draftVehicle.underglowColorHex}
                    onChange={(hex) => setDraftVehicle((prev) => ({ ...prev, underglowColorHex: hex }))}
                  />
                </div>
                <OptionPills
                  label="Propulsion Styling"
                  options={VEHICLE_PROPULSION_STYLES}
                  value={draftVehicle.propulsionStyle}
                  onChange={(propulsionStyle) => setDraftVehicle((prev) => ({ ...prev, propulsionStyle }))}
                />
                <OptionPills
                  label="Decals & Markings"
                  options={VEHICLE_DECAL_STYLES}
                  value={draftVehicle.decalStyle}
                  onChange={(decalStyle) => setDraftVehicle((prev) => ({ ...prev, decalStyle }))}
                />
              </>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/10 px-6 py-3.5 bg-white/[0.02]">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={handleReset}
              className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-white/[0.04] px-3 py-2 text-xs font-medium text-slate-300 hover:bg-white/[0.08] hover:text-white transition-colors"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Reset Default
            </button>
            {saveMessage ? (
              <span
                role="status"
                className={`text-xs font-medium ${saveMessage.kind === 'err' ? 'text-rose-300' : 'text-emerald-300'}`}
              >
                {saveMessage.text}
              </span>
            ) : null}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="rounded-xl border border-white/10 px-4 py-2 text-xs font-medium text-slate-300 hover:bg-white/[0.06] hover:text-white transition-colors"
            >
              Cancel
            </button>
            <button
              type="button"
              data-testid="customization-save-btn"
              disabled={saving}
              onClick={() => void handleSave()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-sky-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-sky-400 disabled:opacity-60 transition-colors"
            >
              <Check className="h-3.5 w-3.5" />
              {saving ? 'Saving…' : 'Save Appearance'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
