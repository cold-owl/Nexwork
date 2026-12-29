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
    <footer className="mt-8 border-t-2 border-[#7d5b3e]/45 bg-[var(--bg-secondary)]/45">
      <div className="px-5 sm:px-8 py-4 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5">
          <Link
            to="/"
            className="font-mono text-[10px] font-bold uppercase tracking-[0.16em] text-[#7d5b3e] dark:text-[#d4ad73] hover:text-ink transition-colors"
          >
            {BRAND_CONFIG.name} · City Directory
          </Link>
          <span className="font-mono text-[9.5px] text-ink-muted">
            &copy; {BRAND_CONFIG.copyrightYear} {BRAND_CONFIG.name} · Demo entries labeled
          </span>
        </div>

        <nav aria-label="Wall directory" className="flex flex-wrap gap-x-3.5 gap-y-1.5 text-[11px] text-ink-secondary">
          {FOOTER_INDEX.map((item) => (
            <Link key={item.to} to={item.to} className="hover:text-ink hover:underline underline-offset-4 transition-colors whitespace-nowrap">
              {item.label}
            </Link>
          ))}
          <a
            href={BRAND_CONFIG.githubUrl}
            target="_blank"
            rel="noreferrer"
            className="hover:text-ink hover:underline underline-offset-4 transition-colors whitespace-nowrap"
          >
            GitHub
          </a>
        </nav>
      </div>
    </footer>
  );
}
