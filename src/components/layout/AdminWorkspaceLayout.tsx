import { Link } from 'react-router-dom';
import type { ReactNode } from 'react';
import {
  Activity,
  ArrowLeft,
  Bell,
  Blocks,
  Database,
  LayoutDashboard,
  Network,
  ShieldCheck,
  Users,
  Webhook,
} from 'lucide-react';
import { useAuth } from '../../app/AuthContext';

const NAV_ITEMS = [
  { id: 'admin-overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'admin-projects', label: 'Platform', icon: Activity },
  { id: 'admin-integrations', label: 'Integrations', icon: Blocks },
  { id: 'admin-notices', label: 'Announcements', icon: Bell },
  { id: 'admin-security', label: 'Security', icon: ShieldCheck },
  { id: 'admin-moderation', label: 'Moderation', icon: ShieldCheck },
  { id: 'admin-network', label: 'Network reports', icon: Network },
  { id: 'admin-webhooks', label: 'Webhooks', icon: Webhook },
  { id: 'admin-accounts', label: 'Accounts', icon: Users },
];

export function AdminWorkspaceLayout({ children }: { children: ReactNode }) {
  const { user } = useAuth();

  return (
    <div className="min-h-[calc(100vh-60px)] bg-canvas">
      <header className="border-b border-line bg-surface">
        <div className="mx-auto max-w-[1600px] px-5 md:px-8 h-14 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-accent/10 text-accent flex items-center justify-center">
              <Database className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <p className="text-[10px] uppercase tracking-[0.18em] font-semibold text-ink-muted">Draftwork</p>
              <p className="text-sm font-semibold text-ink leading-tight">Control Center</p>
            </div>
          </div>
          <div className="flex items-center gap-3">
            <span className="hidden sm:inline-flex rounded-full border border-line bg-surface-muted px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wide text-ink-secondary">
              {user?.platformRole ?? 'staff'}
            </span>
            <Link to="/dashboard" className="inline-flex items-center gap-1.5 text-xs font-medium text-ink-secondary hover:text-ink">
              <ArrowLeft className="w-3.5 h-3.5" />
              Back to Draftwork
            </Link>
          </div>
        </div>
      </header>

      <div className="mx-auto max-w-[1600px] lg:grid lg:grid-cols-[230px_minmax(0,1fr)]">
        <aside className="border-b lg:border-b-0 lg:border-r border-line bg-surface/70 lg:min-h-[calc(100vh-116px)]">
          <nav aria-label="Administration navigation" className="p-3 lg:sticky lg:top-4">
            <p className="hidden lg:block px-3 pt-2 pb-3 text-[10px] font-semibold uppercase tracking-[0.16em] text-ink-muted">
              Workspace
            </p>
            <div className="flex lg:flex-col gap-1 overflow-x-auto">
              {NAV_ITEMS.map(({ id, label, icon: Icon }) => (
                <a
                  key={id}
                  href={`#${id}`}
                  className="shrink-0 flex items-center gap-2.5 rounded-lg px-3 py-2.5 text-xs font-medium text-ink-secondary hover:text-ink hover:bg-surface-hover transition-colors"
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  <span>{label}</span>
                </a>
              ))}
            </div>
            <div className="hidden lg:block mt-6 mx-2 rounded-lg border border-line bg-surface p-3">
              <p className="text-[11px] font-semibold text-ink">Privileged workspace</p>
              <p className="mt-1 text-[11px] leading-relaxed text-ink-muted">
                Administrative actions are validated by the API. Navigation visibility is not an authorization boundary.
              </p>
            </div>
          </nav>
        </aside>

        <div className="min-w-0">{children}</div>
      </div>
    </div>
  );
}
