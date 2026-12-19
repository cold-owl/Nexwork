import { Link } from 'react-router-dom';
import { BRAND_CONFIG } from '../../config/brand';

export function SiteFooter() {
  return (
    <footer className="border-t border-line bg-canvas-subtle">
      <div className="max-w-[1240px] mx-auto px-5 md:px-8 py-12">
        <div className="grid grid-cols-1 md:grid-cols-12 gap-10">
          <div className="md:col-span-5">
            <Link to="/" className="text-base font-semibold tracking-tight text-ink">
              {BRAND_CONFIG.name}
            </Link>
            <p className="mt-3 max-w-sm text-sm leading-relaxed text-ink-secondary">
              A collaborative engineering environment for turning early ideas into maintained, verifiable software and hardware projects.
            </p>
            <p className="mt-4 font-mono text-xs text-ink-muted">
              Placeholder brand name configured in src/config/brand.ts
            </p>
          </div>

          <div className="md:col-span-2">
            <h3 className="text-xs font-semibold text-ink">Platform</h3>
            <ul className="mt-3 space-y-2.5 text-sm text-ink-secondary">
              <li><Link to="/discover" className="hover:text-ink transition-colors">Discover projects</Link></li>
              <li><Link to="/projects/create" className="hover:text-ink transition-colors">Start a project</Link></li>
              <li><Link to="/community" className="hover:text-ink transition-colors">Community</Link></li>
              <li><Link to="/about" className="hover:text-ink transition-colors">About</Link></li>
            </ul>
          </div>

          <div className="md:col-span-3">
            <h3 className="text-xs font-semibold text-ink">Governance</h3>
            <ul className="mt-3 space-y-2.5 text-sm text-ink-secondary">
              <li><Link to="/guidelines" className="hover:text-ink transition-colors">Community guidelines</Link></li>
              <li><Link to="/privacy" className="hover:text-ink transition-colors">Privacy policy</Link></li>
              <li><Link to="/terms" className="hover:text-ink transition-colors">Terms of use</Link></li>
              <li><Link to="/contact" className="hover:text-ink transition-colors">Contact</Link></li>
            </ul>
          </div>

          <div className="md:col-span-2">
            <h3 className="text-xs font-semibold text-ink">Links</h3>
            <ul className="mt-3 space-y-2.5 text-sm text-ink-secondary">
              <li>
                <a
                  href={BRAND_CONFIG.githubUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="hover:text-ink transition-colors"
                >
                  GitHub
                </a>
              </li>
              <li>
                <a
                  href={`mailto:${BRAND_CONFIG.contactEmail}`}
                  className="hover:text-ink transition-colors"
                >
                  Email
                </a>
              </li>
            </ul>
          </div>
        </div>

        <div className="mt-12 pt-6 border-t border-line flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-ink-muted">
          <span>
            &copy; {BRAND_CONFIG.copyrightYear} {BRAND_CONFIG.name}. Demonstration entries are labeled as sample data.
          </span>
          <span className="font-mono">
            Architecture: Cloudflare Workers &middot; D1 &middot; R2 &middot; KV
          </span>
        </div>
      </div>
    </footer>
  );
}
