/**
 * Single source of truth for the platform's configurable placeholder brand name.
 * Update these values to rebrand the entire application.
 */
const envMeta = (import.meta as unknown as { env?: Record<string, string | undefined> }).env ?? {};

export const BRAND_CONFIG = {
  name: envMeta.VITE_BRAND_NAME?.trim() || 'Draftwork',
  shortName: envMeta.VITE_BRAND_SHORT_NAME?.trim() || 'DW',
  tagline: 'Good ideas deserve great collaborators.',
  description:
    'Discover engineering projects, form teams around new ideas, organize tasks and discussions, and build a verifiable record of technical contributions.',
  contactEmail: envMeta.VITE_CONTACT_EMAIL?.trim() || '',
  githubUrl: envMeta.VITE_GITHUB_URL?.trim() || '',
  copyrightYear: 2026,
  isPlaceholderName: true,
} as const;
