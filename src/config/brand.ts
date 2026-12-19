/**
 * Single source of truth for the platform's configurable placeholder brand name.
 * Update these values to rebrand the entire application.
 */
export const BRAND_CONFIG = {
  name: 'Draftwork',
  shortName: 'DW',
  tagline: 'Good ideas deserve great collaborators.',
  description:
    'Discover engineering projects, form teams around new ideas, organize tasks and discussions, and build a verifiable record of technical contributions.',
  contactEmail: 'hello@draftwork.example',
  githubUrl: 'https://github.com/example-org/draftwork',
  copyrightYear: 2026,
  isPlaceholderName: true,
} as const;
