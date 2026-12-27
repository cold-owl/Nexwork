/**
 * Lightweight client-side SEO updater for public projects, profiles, and ecosystem routes.
 * Syncs <title>, meta description, og:title, og:description, and canonical link.
 */
export function updatePageSeo(input: {
  title: string;
  description: string;
  path?: string;
  robots?: 'index,follow' | 'noindex,nofollow';
}): void {
  if (typeof document === 'undefined') return;
  const fullTitle = input.title.includes('Draftwork') ? input.title : `${input.title} — Draftwork`;
  document.title = fullTitle;

  const setMeta = (selector: string, attr: 'name' | 'property', key: string, content: string) => {
    let el = document.querySelector<HTMLMetaElement>(selector);
    if (!el) {
      el = document.createElement('meta');
      el.setAttribute(attr, key);
      document.head.appendChild(el);
    }
    el.content = content;
  };

  setMeta('meta[name="description"]', 'name', 'description', input.description);
  setMeta('meta[property="og:title"]', 'property', 'og:title', fullTitle);
  setMeta('meta[property="og:description"]', 'property', 'og:description', input.description);
  setMeta('meta[name="twitter:title"]', 'name', 'twitter:title', fullTitle);
  setMeta('meta[name="twitter:description"]', 'name', 'twitter:description', input.description);
  setMeta('meta[name="robots"]', 'name', 'robots', input.robots ?? 'index,follow');

  if (typeof window !== 'undefined') {
    const canonicalUrl = `${window.location.origin}${input.path ?? window.location.pathname}`;
    let link = document.querySelector<HTMLLinkElement>('link[rel="canonical"]');
    if (!link) {
      link = document.createElement('link');
      link.rel = 'canonical';
      document.head.appendChild(link);
    }
    link.href = canonicalUrl;
    setMeta('meta[property="og:url"]', 'property', 'og:url', canonicalUrl);
    setMeta('meta[property="og:image"]', 'property', 'og:image', `${window.location.origin}/og-image.png`);
    setMeta('meta[name="twitter:image"]', 'name', 'twitter:image', `${window.location.origin}/og-image.png`);
  }
}
