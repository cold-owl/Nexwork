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
              Freedom to build, customize, and connect. A calm, modular ecosystem for turning ideas into maintained software and hardware projects.
            </p>
          </div>

          <div className="md:col-span-2">
            <h3 className="text-xs font-semibold text-ink">Platform</h3>
            <ul className="mt-3 space-y-2.5 text-sm text-ink-secondary">
              <li><Link to="/discover" className="hover:text-ink transition-colors">Explore projects</Link></li>
              <li><Link to="/challenges" className="hover:text-ink transition-colors">Challenges</Link></li>
              <li><Link to="/guilds" className="hover:text-ink transition-colors">Guilds &amp; squads</Link></li>
              <li><Link to="/collaboration" className="hover:text-ink transition-colors">Open roles</Link></li>
              <li><Link to="/talent" className="hover:text-ink transition-colors">Talent marketplace</Link></li>
              <li><Link to="/leaderboards" className="hover:text-ink transition-colors">Leaderboards</Link></li>
              <li><Link to="/projects/create" className="hover:text-ink transition-colors">Start a project</Link></li>
              <li><Link to="/network?tab=discover" className="hover:text-ink transition-colors">Find people</Link></li>
              <li><Link to="/community" className="hover:text-ink transition-colors">Community</Link></li>
              <li><Link to="/gaming" className="hover:text-ink transition-colors">Gaming hub</Link></li>
              <li><Link to="/nysor" className="hover:text-ink transition-colors">Nysor lobby</Link></li>
              <li><Link to="/about" className="hover:text-ink transition-colors">About</Link></li>
            </ul>
          </div>

          <div className="md:col-span-3">
            <h3 className="text-xs font-semibold text-ink">Ecosystem &amp; Governance</h3>
            <ul className="mt-3 space-y-2.5 text-sm text-ink-secondary">
              <li><Link to="/mentorship" className="hover:text-ink transition-colors">Mentorship &amp; learning</Link></li>
              <li><Link to="/organizations" className="hover:text-ink transition-colors">Organizations</Link></li>
              <li><Link to="/opportunities" className="hover:text-ink transition-colors">Opportunities</Link></li>
              <li><Link to="/services" className="hover:text-ink transition-colors">Services &amp; orders</Link></li>
              <li><Link to="/extensions" className="hover:text-ink transition-colors">Extensions &amp; tools</Link></li>
              <li><Link to="/credits" className="hover:text-ink transition-colors">Credits ledger</Link></li>
              <li><Link to="/cloud" className="hover:text-ink transition-colors">Draftwork Cloud</Link></li>
              <li><Link to="/achievements" className="hover:text-ink transition-colors">Achievements</Link></li>
              <li><Link to="/ecosystem" className="hover:text-ink transition-colors">Ecosystem &amp; modularity</Link></li>
              <li><Link to="/assistant" className="hover:text-ink transition-colors">AI Assistant (optional)</Link></li>
              <li><Link to="/admin" className="hover:text-ink transition-colors">Admin &amp; operations</Link></li>
              <li><Link to="/guidelines" className="hover:text-ink transition-colors">Community guidelines</Link></li>
              <li><Link to="/privacy" className="hover:text-ink transition-colors">Privacy policy</Link></li>
              <li><Link to="/terms" className="hover:text-ink transition-colors">Terms of use</Link></li>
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
              <li>
                <Link to="/contact" className="hover:text-ink transition-colors">
                  Contact
                </Link>
              </li>
            </ul>
          </div>
        </div>

        <div className="mt-12 pt-6 border-t border-line flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-ink-muted">
          <span>
            &copy; {BRAND_CONFIG.copyrightYear} {BRAND_CONFIG.name}. Demonstration entries are labeled as sample data.
          </span>
          <span className="font-mono">
            Open-world developer ecosystem
          </span>
        </div>
      </div>
    </footer>
  );
}
