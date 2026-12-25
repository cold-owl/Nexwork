import { Link } from 'react-router-dom';
import { BRAND_CONFIG } from '../../config/brand';

const FOOTER_INDEX = [
  { label: 'Explore', to: '/discover' },
  { label: 'Challenges', to: '/challenges' },
  { label: 'Guilds', to: '/guilds' },
  { label: 'Talent', to: '/talent' },
  { label: 'Mentorship', to: '/mentorship' },
  { label: 'Organizations', to: '/organizations' },
  { label: 'Opportunities', to: '/opportunities' },
  { label: 'Services', to: '/services' },
  { label: 'Leaderboards', to: '/leaderboards' },
  { label: 'Extensions', to: '/extensions' },
  { label: 'Wallet', to: '/wallet' },
  { label: 'Cloud', to: '/cloud' },
  { label: 'Achievements', to: '/achievements' },
  { label: '3D quality', to: '/settings#spatial' },
  { label: 'Guidelines', to: '/guidelines' },
  { label: 'Privacy', to: '/privacy' },
  { label: 'Terms', to: '/terms' },
  { label: 'Contact', to: '/contact' },
];

export function SiteFooter() {
  return (
    <footer className="border-t border-line bg-canvas-subtle">
      <div className="px-6 md:px-10 py-10 space-y-6">
        <div className="flex flex-col md:flex-row md:items-baseline justify-between gap-4">
          <Link to="/" className="font-display text-lg font-bold tracking-[-0.03em] text-ink">
            {BRAND_CONFIG.name}
          </Link>
          <p className="text-xs text-ink-muted max-w-md">
            Modular architectural environment for collaborative software, hardware, and verifiable engineering records.
          </p>
        </div>

        <nav aria-label="Footer directory" className="pt-5 border-t border-line flex flex-wrap gap-x-5 gap-y-2.5 text-xs text-ink-secondary">
          {FOOTER_INDEX.map((item) => (
            <Link key={item.to} to={item.to} className="hover:text-ink transition-colors whitespace-nowrap">
              {item.label}
            </Link>
          ))}
          <a
            href={BRAND_CONFIG.githubUrl}
            target="_blank"
            rel="noreferrer"
            className="hover:text-ink transition-colors whitespace-nowrap"
          >
            GitHub
          </a>
        </nav>

        <div className="pt-4 border-t border-line flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-[11px] font-mono text-ink-muted">
          <span>
            &copy; {BRAND_CONFIG.copyrightYear} {BRAND_CONFIG.name}
          </span>
          <span>Demonstration entries labeled individually</span>
        </div>
      </div>
    </footer>
  );
}
