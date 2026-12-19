export type SupportedLocale = 'en';

const EN_MESSAGES = {
  'nav.discover': 'Discover',
  'nav.community': 'Community',
  'nav.mentorship': 'Mentorship',
  'nav.organizations': 'Organizations',
  'nav.opportunities': 'Opportunities',
  'nav.assistant': 'AI Assistant',
  'nav.admin': 'Admin',
  'common.loading': 'Loading…',
  'common.signIn': 'Sign in',
  'common.unconfigured': 'Not configured',
} as const;

export type MessageKey = keyof typeof EN_MESSAGES;

/**
 * Internationalization foundation — centralizes UI strings so future locales
 * can plug in without refactoring component trees.
 */
export function t(key: MessageKey, _locale: SupportedLocale = 'en'): string {
  return EN_MESSAGES[key];
}
