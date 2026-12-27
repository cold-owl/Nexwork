import type { IllustratedArtifactKind } from '../../lib/illustratedSpatialSystem';

interface IllustratedSketchEmblemProps {
  kind: IllustratedArtifactKind;
  color?: string;
  secondary?: string;
  className?: string;
}

/**
 * Hand-sketched vector emblem matching each real 3D cel-shaded artifact.
 * Used as crisp notebook tab stamps and as the graceful non-WebGL fallback.
 */
export function IllustratedSketchEmblem({
  kind,
  color = 'currentColor',
  secondary = '#e6b85c',
  className = 'w-6 h-6',
}: IllustratedSketchEmblemProps) {
  switch (kind) {
    case 'compass-folio':
      return (
        <svg viewBox="0 0 40 40" className={className} fill="none" aria-hidden="true">
          <rect x="6" y="18" width="28" height="15" rx="2" fill={color} fillOpacity="0.2" stroke="currentColor" strokeWidth="2.2" strokeLinejoin="round" />
          <line x1="20" y1="18" x2="20" y2="33" stroke="currentColor" strokeWidth="2" />
          <circle cx="20" cy="14" r="9" fill={secondary} fillOpacity="0.85" stroke="currentColor" strokeWidth="2.2" />
          <polygon points="20,7 22.8,14 20,17 17.2,14" fill="#e07a5f" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
        </svg>
      );
    case 'grimoire-stack':
      return (
        <svg viewBox="0 0 40 40" className={className} fill="none" aria-hidden="true">
          <rect x="6" y="23" width="28" height="9" rx="2" fill={color} fillOpacity="0.85" stroke="currentColor" strokeWidth="2.2" />
          <rect x="9" y="14" width="23" height="9" rx="2" fill={secondary} fillOpacity="0.9" stroke="currentColor" strokeWidth="2.2" />
          <rect x="11" y="6" width="20" height="8" rx="2" fill="#5ca37d" fillOpacity="0.9" stroke="currentColor" strokeWidth="2.2" />
          <line x1="12" y1="27.5" x2="28" y2="27.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
        </svg>
      );
    case 'blueprint-maquette':
      return (
        <svg viewBox="0 0 40 40" className={className} fill="none" aria-hidden="true">
          <rect x="5" y="29" width="30" height="5" rx="1.5" fill={secondary} fillOpacity="0.45" stroke="currentColor" strokeWidth="2.1" />
          <rect x="9" y="12" width="11" height="17" fill={color} fillOpacity="0.85" stroke="currentColor" strokeWidth="2.1" />
          <rect x="22" y="18" width="9" height="11" fill="#6a9e8f" fillOpacity="0.85" stroke="currentColor" strokeWidth="2.1" />
          <path d="M18 11 L24 4 L30 11" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
    case 'alchemical-terminal':
      return (
        <svg viewBox="0 0 40 40" className={className} fill="none" aria-hidden="true">
          <rect x="5" y="8" width="23" height="17" rx="2.5" fill={color} fillOpacity="0.25" stroke="currentColor" strokeWidth="2.2" />
          <rect x="9" y="12" width="15" height="9" rx="1" fill="#57b894" fillOpacity="0.75" stroke="currentColor" strokeWidth="1.8" />
          <path d="M6 29 L27 29 L29 33 L4 33 Z" fill={secondary} fillOpacity="0.55" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
          <path d="M31 19 L34 19 L36 31 L29 31 Z" fill="#57b894" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
        </svg>
      );
    case 'archive-shelf':
      return (
        <svg viewBox="0 0 40 40" className={className} fill="none" aria-hidden="true">
          <rect x="7" y="6" width="26" height="28" rx="2" fill={color} fillOpacity="0.3" stroke="currentColor" strokeWidth="2.2" />
          <line x1="7" y1="20" x2="33" y2="20" stroke="currentColor" strokeWidth="2.2" />
          <rect x="11" y="10" width="4" height="10" fill={secondary} stroke="currentColor" strokeWidth="1.6" />
          <rect x="17" y="11" width="4" height="9" fill="#5ca37d" stroke="currentColor" strokeWidth="1.6" />
          <rect x="23" y="9" width="4" height="11" fill="#c45e66" stroke="currentColor" strokeWidth="1.6" />
          <rect x="12" y="23" width="4" height="11" fill="#4f7a9e" stroke="currentColor" strokeWidth="1.6" />
          <rect x="19" y="24" width="5" height="10" fill={secondary} stroke="currentColor" strokeWidth="1.6" />
        </svg>
      );
    case 'lecture-lectern':
      return (
        <svg viewBox="0 0 40 40" className={className} fill="none" aria-hidden="true">
          <ellipse cx="20" cy="31" rx="13" ry="3.5" fill={color} fillOpacity="0.3" stroke="currentColor" strokeWidth="2" />
          <path d="M16 30 L18 16 L22 16 L24 30 Z" fill={color} fillOpacity="0.85" stroke="currentColor" strokeWidth="2" />
          <polygon points="10,12 30,10 28,17 12,18" fill={secondary} stroke="currentColor" strokeWidth="2.1" strokeLinejoin="round" />
          <polygon points="18,20 25,24 18,28" fill="#fbf6eb" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
        </svg>
      );
    case 'quest-tablet':
      return (
        <svg viewBox="0 0 40 40" className={className} fill="none" aria-hidden="true">
          <rect x="8" y="6" width="21" height="28" rx="2.5" fill={color} fillOpacity="0.7" stroke="currentColor" strokeWidth="2.2" />
          <line x1="12" y1="13" x2="25" y2="13" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
          <line x1="12" y1="19" x2="23" y2="19" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
          <circle cx="26" cy="27" r="5" fill={secondary} stroke="currentColor" strokeWidth="2" />
          <path d="M29 14 L35 6" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
        </svg>
      );
    case 'forum-totem':
      return (
        <svg viewBox="0 0 40 40" className={className} fill="none" aria-hidden="true">
          <path d="M6 10 H24 V22 H13 L8 27 V22 H6 Z" fill={color} fillOpacity="0.8" stroke="currentColor" strokeWidth="2.1" strokeLinejoin="round" />
          <path d="M18 17 H34 V28 H29 L25 32 V28 H18 Z" fill={secondary} fillOpacity="0.92" stroke="currentColor" strokeWidth="2.1" strokeLinejoin="round" />
        </svg>
      );
    case 'mentor-astrolabe':
      return (
        <svg viewBox="0 0 40 40" className={className} fill="none" aria-hidden="true">
          <ellipse cx="20" cy="21" rx="15" ry="6" transform="rotate(-18 20 21)" stroke={secondary} strokeWidth="2.4" />
          <circle cx="20" cy="21" r="8.5" fill={color} fillOpacity="0.9" stroke="currentColor" strokeWidth="2.2" />
          <circle cx="17.2" cy="20.5" r="1.6" fill="#fbf6eb" />
          <circle cx="22.8" cy="20.5" r="1.6" fill="#fbf6eb" />
          <polygon points="20,5 25,13 15,13" fill={secondary} stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
        </svg>
      );
    case 'trophy-laurel':
      return (
        <svg viewBox="0 0 40 40" className={className} fill="none" aria-hidden="true">
          <path d="M12 8 H28 V17 C28 22.5 24.5 25.5 20 25.5 C15.5 25.5 12 22.5 12 17 Z" fill={color} stroke="currentColor" strokeWidth="2.2" strokeLinejoin="round" />
          <path d="M12 11 H8 C8 16 10 18 12.5 18" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
          <path d="M28 11 H32 C32 16 30 18 27.5 18" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
          <line x1="20" y1="25.5" x2="20" y2="31" stroke="currentColor" strokeWidth="2.4" />
          <rect x="13" y="30" width="14" height="5" rx="1.5" fill={secondary} stroke="currentColor" strokeWidth="2" />
        </svg>
      );
    case 'world-waystone':
      return (
        <svg viewBox="0 0 40 40" className={className} fill="none" aria-hidden="true">
          <ellipse cx="20" cy="22" rx="14" ry="5.5" transform="rotate(-14 20 22)" stroke={secondary} strokeWidth="2.4" />
          <polygon points="20,5 28,20 20,35 12,20" fill={color} stroke="currentColor" strokeWidth="2.2" strokeLinejoin="round" />
          <line x1="20" y1="5" x2="20" y2="35" stroke="currentColor" strokeWidth="1.4" strokeOpacity="0.45" />
        </svg>
      );
  }
}
