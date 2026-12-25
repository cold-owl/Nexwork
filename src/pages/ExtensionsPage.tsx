import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, ExternalLink, Search } from 'lucide-react';
import { apiRequest } from '../services/api';
import { useAuth } from '../app/AuthContext';
import { updatePageSeo } from '../lib/seo';
import { isSafeHttpUrl } from '../lib/validation';
import { formatShortDate } from '../lib/format';
import {
  ALLOWED_SPDX_LICENSES,
  DRAFTWORK_EXTENSION_API_VERSION,
  EXTENSION_KIND_META,
  EXTENSION_PERMISSION_SCOPES,
  validateExtensionManifest,
  type ExtensionKind,
  type ExtensionPermissionScope,
  type PermissionRisk,
} from '../lib/ecoExtensions';
import type { ExtensionQualificationStatus } from '../lib/ecosystem';
import { Button, LinkButton } from '../components/ui/Button';
import { EmptyState, SkeletonRow } from '../components/ui/StateViews';
import { GithubRepoPicker } from '../components/github/GithubRepoPicker';

type ExtensionsTab = 'browse' | 'installed' | 'publish';

interface ExtensionItem {
  id: string;
  slug: string;
  creatorUserId: string;
  creatorUsername: string;
  creatorDisplayName: string;
  name: string;
  kind: ExtensionKind;
  summary: string;
  description: string;
  license: string;
  repositoryUrl: string | null;
  documentationUrl: string | null;
  latestVersion: string;
  minDraftworkApiVersion: string;
  permissions: ExtensionPermissionScope[];
  dependencies: Array<{ slug: string; versionRange: string }>;
  highestRisk: PermissionRisk;
  qualificationStatus: ExtensionQualificationStatus;
  isSample: boolean;
  installCount: number;
  isInstalled: boolean;
  installedVersion: string | null;
  updateAvailable: boolean;
  apiCompatible: boolean;
  ratingCount: number;
  averageRatings: {
    quality: number | null;
    maintenance: number | null;
    compatibility: number | null;
    security: number | null;
  };
  updatedAt: string;
}

interface ExtensionVersion {
  id: string;
  version: string;
  changelog: string;
  createdAt: string;
}

interface QualificationReview {
  id: string;
  fromStatus: string;
  toStatus: string;
  reviewerUsername: string;
  note: string;
  createdAt: string;
}

interface ExtensionRating {
  id: string;
  raterUsername: string;
  quality: number;
  maintenance: number;
  compatibility: number;
  security: number;
  comment: string;
  createdAt: string;
}

const QUAL_LABELS: Record<ExtensionQualificationStatus, string> = {
  submitted: 'Submitted (draft)',
  listed: 'Listed (unverified)',
  verified: 'Verified',
  featured: 'Featured',
};

function qualToneClass(status: ExtensionQualificationStatus): string {
  if (status === 'verified' || status === 'featured') return 'text-ok';
  if (status === 'listed') return 'text-warn';
  return 'text-ink-muted';
}

function riskToneClass(risk: PermissionRisk): string {
  if (risk === 'high') return 'text-warn';
  if (risk === 'medium') return 'text-ink-secondary';
  return 'text-ok';
}

export default function ExtensionsPage() {
  const { user } = useAuth();
  const [tab, setTab] = useState<ExtensionsTab>('browse');
  const [query, setQuery] = useState('');
  const [kindFilter, setKindFilter] = useState<string>('all');
  const [qualFilter, setQualFilter] = useState<string>('all');

  const [items, setItems] = useState<ExtensionItem[]>([]);
  const [installedItems, setInstalledItems] = useState<ExtensionItem[]>([]);
  const [myPublished, setMyPublished] = useState<ExtensionItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Selected manifest inspector
  const [selectedSlug, setSelectedSlug] = useState<string | null>(null);
  const [detail, setDetail] = useState<{
    extension: ExtensionItem;
    versions: ExtensionVersion[];
    qualificationReviews: QualificationReview[];
    ratings: ExtensionRating[];
  } | null>(null);

  // Rating form (human-only, post-install)
  const [rQuality, setRQuality] = useState(5);
  const [rMaintenance, setRMaintenance] = useState(4);
  const [rCompatibility, setRCompatibility] = useState(5);
  const [rSecurity, setRSecurity] = useState(4);
  const [rComment, setRComment] = useState('');

  // Qualification transition note
  const [qualNote, setQualNote] = useState('');

  // Publish form
  const [slug, setSlug] = useState('');
  const [name, setName] = useState('');
  const [kind, setKind] = useState<ExtensionKind>('workflow_template');
  const [version, setVersion] = useState('1.0.0');
  const [summary, setSummary] = useState('');
  const [description, setDescription] = useState('');
  const [license, setLicense] = useState<string>('MIT');
  const [repositoryUrl, setRepositoryUrl] = useState('');
  const [permissions, setPermissions] = useState<ExtensionPermissionScope[]>(['read:public_projects']);
  const [publishBusy, setPublishBusy] = useState(false);

  // New version form
  const [nextVer, setNextVer] = useState('');
  const [nextChangelog, setNextChangelog] = useState('');

  useEffect(() => {
    updatePageSeo({
      title: 'Extensions & Tools Registry',
      description:
        'Discover declarative workflow templates, UI widgets, documentation themes, integration adapters, and Nysor block packs with explicit permission manifests and qualification review.',
      path: '/extensions',
    });
  }, []);

  const loadBrowse = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams();
      if (query.trim()) qs.set('q', query.trim());
      if (kindFilter !== 'all') qs.set('kind', kindFilter);
      if (qualFilter !== 'all') qs.set('qualification', qualFilter);
      const res = await apiRequest<{ extensions: ExtensionItem[] }>(`/api/extensions?${qs.toString()}`);
      setItems(res.extensions);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load extensions right now.');
    } finally {
      setLoading(false);
    }
  }, [query, kindFilter, qualFilter]);

  const loadMine = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    setError(null);
    try {
      const [inst, pub] = await Promise.all([
        apiRequest<{ extensions: ExtensionItem[] }>('/api/extensions/me/installed'),
        apiRequest<{ extensions: ExtensionItem[] }>('/api/extensions/me/published'),
      ]);
      setInstalledItems(inst.extensions);
      setMyPublished(pub.extensions);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load your extensions.');
    } finally {
      setLoading(false);
    }
  }, [user]);

  const loadDetail = useCallback(async (targetSlug: string) => {
    try {
      const res = await apiRequest<{
        extension: ExtensionItem;
        versions: ExtensionVersion[];
        qualificationReviews: QualificationReview[];
        ratings: ExtensionRating[];
      }>(`/api/extensions/${encodeURIComponent(targetSlug)}`);
      setDetail(res);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Unable to load extension manifest.');
    }
  }, []);

  useEffect(() => {
    if (tab === 'browse') loadBrowse();
    else loadMine();
  }, [tab, loadBrowse, loadMine]);

  useEffect(() => {
    if (!selectedSlug) {
      setDetail(null);
      return;
    }
    loadDetail(selectedSlug);
  }, [selectedSlug, loadDetail]);

  const togglePermission = (scope: ExtensionPermissionScope) => {
    setPermissions((prev) =>
      prev.includes(scope) ? prev.filter((p) => p !== scope) : [...prev, scope],
    );
  };

  const handleInstall = async (extSlug: string, targetVersion?: string) => {
    if (!user) {
      setNotice('Sign in to install extensions into your workspace profile.');
      return;
    }
    setNotice(null);
    try {
      await apiRequest(`/api/extensions/${encodeURIComponent(extSlug)}/install`, {
        method: 'POST',
        body: JSON.stringify(targetVersion ? { version: targetVersion } : {}),
      });
      setNotice('Extension installed in your profile manifest.');
      await Promise.all([loadBrowse(), loadMine(), selectedSlug === extSlug ? loadDetail(extSlug) : Promise.resolve()]);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Could not install extension.');
    }
  };

  const handleUninstall = async (extSlug: string) => {
    setNotice(null);
    try {
      await apiRequest(`/api/extensions/${encodeURIComponent(extSlug)}/install`, {
        method: 'DELETE',
      });
      setNotice('Extension removed from your profile.');
      await Promise.all([loadBrowse(), loadMine(), selectedSlug === extSlug ? loadDetail(extSlug) : Promise.resolve()]);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Could not remove extension.');
    }
  };

  const handleRate = async (event: FormEvent) => {
    event.preventDefault();
    if (!detail) return;
    setNotice(null);
    try {
      await apiRequest(`/api/extensions/${encodeURIComponent(detail.extension.slug)}/rate`, {
        method: 'POST',
        body: JSON.stringify({
          quality: rQuality,
          maintenance: rMaintenance,
          compatibility: rCompatibility,
          security: rSecurity,
          comment: rComment,
        }),
      });
      setRComment('');
      setNotice('Your human-only rating was recorded.');
      await loadDetail(detail.extension.slug);
      await loadBrowse();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Unable to submit rating.');
    }
  };

  const handleQualify = async (extSlug: string, nextStatus: ExtensionQualificationStatus) => {
    setNotice(null);
    try {
      await apiRequest(`/api/extensions/${encodeURIComponent(extSlug)}/qualify`, {
        method: 'POST',
        body: JSON.stringify({ status: nextStatus, note: qualNote }),
      });
      setQualNote('');
      setNotice(`Qualification updated to ${QUAL_LABELS[nextStatus]}.`);
      await Promise.all([loadBrowse(), loadMine(), loadDetail(extSlug)]);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Unable to update qualification.');
    }
  };

  const handlePublish = async (event: FormEvent) => {
    event.preventDefault();
    setNotice(null);
    const localValidation = validateExtensionManifest({
      slug: slug.trim().toLowerCase(),
      name: name.trim(),
      kind,
      version: version.trim(),
      summary: summary.trim(),
      description: description.trim(),
      license,
      repositoryUrl: repositoryUrl.trim() || null,
      permissions,
      dependencies: [],
      minDraftworkApiVersion: DRAFTWORK_EXTENSION_API_VERSION,
    });
    if (!localValidation.ok) {
      setNotice(localValidation.errors[0]);
      return;
    }
    setPublishBusy(true);
    try {
      const res = await apiRequest<{ extension: ExtensionItem }>('/api/extensions', {
        method: 'POST',
        body: JSON.stringify({
          slug: slug.trim().toLowerCase(),
          name: name.trim(),
          kind,
          version: version.trim(),
          summary: summary.trim(),
          description: description.trim(),
          license,
          repositoryUrl: repositoryUrl.trim() || null,
          permissions,
          dependencies: [],
          minDraftworkApiVersion: DRAFTWORK_EXTENSION_API_VERSION,
        }),
      });
      setSlug('');
      setName('');
      setSummary('');
      setDescription('');
      setRepositoryUrl('');
      setNotice(`Draft "${res.extension.name}" submitted. Request public listing when ready.`);
      await loadMine();
      setSelectedSlug(res.extension.slug);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Could not publish extension manifest.');
    } finally {
      setPublishBusy(false);
    }
  };

  const handleReleaseVersion = async (event: FormEvent) => {
    event.preventDefault();
    if (!detail) return;
    setNotice(null);
    try {
      await apiRequest(`/api/extensions/${encodeURIComponent(detail.extension.slug)}/versions`, {
        method: 'POST',
        body: JSON.stringify({
          version: nextVer.trim(),
          changelog: nextChangelog.trim(),
        }),
      });
      setNextVer('');
      setNextChangelog('');
      setNotice('New extension version published.');
      await Promise.all([loadDetail(detail.extension.slug), loadBrowse(), loadMine()]);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Could not release version.');
    }
  };

  const isModOrAdmin = Boolean(user && (user.platformRole === 'admin' || user.platformRole === 'moderator'));

  return (
    <div className="max-w-[1240px] mx-auto px-5 md:px-8 py-12 md:py-16">
      <header className="max-w-3xl pb-8 border-b border-line">
        <p className="text-xs font-medium text-ink-muted">Ecosystem registry</p>
        <h1 className="mt-2 text-3xl md:text-4xl font-semibold tracking-tight text-ink text-balance">
          Extensions &amp; creator tools
        </h1>
        <p className="mt-3 text-base leading-relaxed text-ink-secondary max-w-[65ch]">
          Discover declarative workflow templates, UI widgets, themes, integration adapters, and Nysor block catalogs. Every listing declares its permissions, license, compatibility, and transparent qualification status — no arbitrary code executes inside Draftwork Core.
        </p>
        <div className="mt-5 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-ink-muted">
          <span>API compatibility: <span className="font-mono text-ink">{DRAFTWORK_EXTENSION_API_VERSION}</span></span>
          <span aria-hidden="true">·</span>
          <Link to="/ecosystem" className="text-accent hover:text-accent-hover transition-colors inline-flex items-center gap-1">
            Qualification &amp; trust model
            <ArrowRight className="w-3 h-3" aria-hidden="true" />
          </Link>
        </div>
      </header>

      <div className="mt-8 flex flex-wrap items-center justify-between gap-4">
        <div
          role="tablist"
          aria-label="Extensions sections"
          className="inline-flex items-center gap-1 p-1 rounded-lg bg-canvas-subtle border border-line"
        >
          {(
            [
              { id: 'browse', label: 'Browse registry' },
              { id: 'installed', label: 'Installed' },
              { id: 'publish', label: 'Creator studio' },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={tab === t.id}
              onClick={() => setTab(t.id)}
              className={`px-3.5 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                tab === t.id
                  ? 'bg-surface text-ink border border-line'
                  : 'text-ink-secondary hover:text-ink border border-transparent'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {notice ? (
          <p role="status" className="text-xs text-accent font-medium">
            {notice}
          </p>
        ) : null}
      </div>

      {/* Browse Registry */}
      {tab === 'browse' ? (
        <div className="mt-6 space-y-6">
          <div className="flex flex-wrap items-center gap-3">
            <div className="relative flex-1 min-w-[220px] max-w-sm">
              <Search className="w-3.5 h-3.5 text-ink-muted absolute left-3 top-1/2 -translate-y-1/2" aria-hidden="true" />
              <input
                type="search"
                aria-label="Search extensions"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search extensions…"
                className="w-full h-9 pl-9 pr-3 text-xs rounded-md border border-line bg-surface text-ink"
              />
            </div>
            <select
              aria-label="Filter by extension type"
              value={kindFilter}
              onChange={(e) => setKindFilter(e.target.value)}
              className="h-9 px-2.5 text-xs rounded-md border border-line bg-surface text-ink"
            >
              <option value="all">All types</option>
              {Object.entries(EXTENSION_KIND_META).map(([key, meta]) => (
                <option key={key} value={key}>{meta.label}</option>
              ))}
            </select>
            <select
              aria-label="Filter by qualification status"
              value={qualFilter}
              onChange={(e) => setQualFilter(e.target.value)}
              className="h-9 px-2.5 text-xs rounded-md border border-line bg-surface text-ink"
            >
              <option value="all">All qualification states</option>
              <option value="verified_only">Verified &amp; featured only</option>
              <option value="listed">Listed (unverified)</option>
            </select>
          </div>

          {error ? (
            <EmptyState
              title="Could not load extensions"
              description={error}
              action={<Button variant="secondary" size="sm" onClick={loadBrowse}>Retry</Button>}
            />
          ) : loading ? (
            <div className="divide-y divide-line border border-line rounded-lg bg-surface">
              {[1, 2, 3].map((i) => (
                <div key={i} className="p-5 space-y-2">
                  <SkeletonRow className="h-4 w-1/3" />
                  <SkeletonRow className="h-3.5 w-2/3" />
                </div>
              ))}
            </div>
          ) : items.length === 0 ? (
            <EmptyState
              title="No matching extensions"
              description="Adjust your search filters or submit the first declarative extension in Creator studio."
              action={<Button variant="secondary" size="sm" onClick={() => setTab('publish')}>Open Creator studio</Button>}
            />
          ) : (
            <div className="divide-y divide-line border border-line rounded-lg bg-surface">
              {items.map((ext) => (
                <article
                  key={ext.id}
                  className="p-5 flex flex-col md:flex-row md:items-center justify-between gap-4"
                >
                  <div className="min-w-0 max-w-2xl">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                      <h2 className="text-sm font-semibold text-ink">{ext.name}</h2>
                      <span className="text-ink-muted" aria-hidden="true">·</span>
                      <span className="text-ink-muted">{EXTENSION_KIND_META[ext.kind].label}</span>
                      <span className="text-ink-muted" aria-hidden="true">·</span>
                      <span className={`font-medium ${qualToneClass(ext.qualificationStatus)}`}>
                        {QUAL_LABELS[ext.qualificationStatus]}
                      </span>
                      <span className="text-ink-muted" aria-hidden="true">·</span>
                      <span className="font-mono text-ink-muted tabular-nums">v{ext.latestVersion}</span>
                      {ext.isSample ? (
                        <>
                          <span className="text-ink-muted" aria-hidden="true">·</span>
                          <span className="text-ink-muted">Sample entry</span>
                        </>
                      ) : null}
                    </div>
                    <p className="mt-1.5 text-sm text-ink-secondary leading-relaxed">{ext.summary}</p>
                    <p className="mt-1.5 text-xs text-ink-muted tabular-nums">
                      By{' '}
                      <Link to={`/u/${ext.creatorUsername}/portfolio`} className="text-ink-secondary hover:text-accent">
                        {ext.creatorDisplayName}
                      </Link>
                      {' · '}License: {ext.license}
                      {' · '}Permission risk:{' '}
                      <span className={riskToneClass(ext.highestRisk)}>{ext.highestRisk}</span>
                      {' · '}{ext.installCount} {ext.installCount === 1 ? 'install' : 'installs'}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <Button
                      size="sm"
                      variant={ext.isInstalled ? 'secondary' : 'primary'}
                      onClick={() => (ext.isInstalled && !ext.updateAvailable ? handleUninstall(ext.slug) : handleInstall(ext.slug))}
                    >
                      {ext.isInstalled ? (ext.updateAvailable ? 'Update' : 'Installed') : 'Install'}
                    </Button>
                    <Button size="sm" variant="secondary" onClick={() => setSelectedSlug(ext.slug)}>
                      Inspect
                    </Button>
                  </div>
                </article>
              ))}
            </div>
          )}
        </div>
      ) : null}

      {/* Installed tab */}
      {tab === 'installed' ? (
        <div className="mt-6">
          {!user ? (
            <EmptyState
              title="Sign in to view installed extensions"
              description="Manage pinned versions, updates, and human-only ratings for tools installed in your profile."
              action={<LinkButton to="/login?next=/extensions">Sign in</LinkButton>}
            />
          ) : installedItems.length === 0 ? (
            <EmptyState
              title="No extensions installed yet"
              description="Install a workflow template, UI widget, or theme from the registry to inspect and rate it."
              action={<Button variant="secondary" size="sm" onClick={() => setTab('browse')}>Browse registry</Button>}
            />
          ) : (
            <div className="divide-y divide-line border border-line rounded-lg bg-surface">
              {installedItems.map((ext) => (
                <div key={ext.id} className="p-5 flex flex-wrap items-center justify-between gap-4">
                  <div>
                    <div className="flex flex-wrap items-center gap-x-2 text-xs">
                      <span className="text-sm font-semibold text-ink">{ext.name}</span>
                      <span className="text-ink-muted" aria-hidden="true">·</span>
                      <span className="font-mono text-ink-muted tabular-nums">
                        Pinned v{ext.installedVersion} (latest v{ext.latestVersion})
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-ink-secondary">{ext.summary}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    {ext.updateAvailable ? (
                      <Button size="sm" onClick={() => handleInstall(ext.slug, ext.latestVersion)}>
                        Update to v{ext.latestVersion}
                      </Button>
                    ) : null}
                    <Button size="sm" variant="secondary" onClick={() => setSelectedSlug(ext.slug)}>
                      Inspect &amp; rate
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => handleUninstall(ext.slug)}>
                      Remove
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : null}

      {/* Creator studio */}
      {tab === 'publish' ? (
        <div className="mt-6 grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          {!user ? (
            <div className="lg:col-span-12">
              <EmptyState
                title="Sign in to publish an extension manifest"
                description="All submissions start as unverified drafts and declare their exact permission scopes and license."
                action={<LinkButton to="/login?next=/extensions">Sign in</LinkButton>}
              />
            </div>
          ) : (
            <>
              <form onSubmit={handlePublish} className="lg:col-span-7 border border-line bg-surface rounded-lg p-6 space-y-4">
                <div>
                  <h2 className="text-base font-semibold text-ink">Submit declarative extension</h2>
                  <p className="mt-1 text-xs text-ink-secondary">
                    {EXTENSION_KIND_META[kind].trustBoundary}
                  </p>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="ext-name" className="block text-xs font-medium text-ink-secondary mb-1">Display name</label>
                    <input id="ext-name" required value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Sprint Retro Template" className="w-full h-9 px-3 text-xs bg-canvas border border-line rounded-md text-ink" />
                  </div>
                  <div>
                    <label htmlFor="ext-slug" className="block text-xs font-medium text-ink-secondary mb-1">Slug</label>
                    <input id="ext-slug" required value={slug} onChange={(e) => setSlug(e.target.value)} placeholder="sprint-retro-template" className="w-full h-9 px-3 text-xs font-mono bg-canvas border border-line rounded-md text-ink" />
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label htmlFor="ext-kind" className="block text-xs font-medium text-ink-secondary mb-1">Type</label>
                    <select id="ext-kind" value={kind} onChange={(e) => setKind(e.target.value as ExtensionKind)} className="w-full h-9 px-2.5 text-xs bg-canvas border border-line rounded-md text-ink">
                      {Object.entries(EXTENSION_KIND_META).map(([k, meta]) => (
                        <option key={k} value={k}>{meta.label}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label htmlFor="ext-version" className="block text-xs font-medium text-ink-secondary mb-1">Version</label>
                    <input id="ext-version" required value={version} onChange={(e) => setVersion(e.target.value)} placeholder="1.0.0" className="w-full h-9 px-3 text-xs font-mono bg-canvas border border-line rounded-md text-ink" />
                  </div>
                  <div>
                    <label htmlFor="ext-license" className="block text-xs font-medium text-ink-secondary mb-1">SPDX license</label>
                    <select id="ext-license" value={license} onChange={(e) => setLicense(e.target.value)} className="w-full h-9 px-2.5 text-xs bg-canvas border border-line rounded-md text-ink">
                      {ALLOWED_SPDX_LICENSES.map((lic) => <option key={lic} value={lic}>{lic}</option>)}
                    </select>
                  </div>
                </div>
                <div>
                  <label htmlFor="ext-summary" className="block text-xs font-medium text-ink-secondary mb-1">Short summary (12–160 chars)</label>
                  <input id="ext-summary" required value={summary} onChange={(e) => setSummary(e.target.value)} placeholder="Concise overview of what this extension helps builders do." className="w-full h-9 px-3 text-xs bg-canvas border border-line rounded-md text-ink" />
                </div>
                <div>
                  <label htmlFor="ext-desc" className="block text-xs font-medium text-ink-secondary mb-1">Full description &amp; maintenance notes (min 24 chars)</label>
                  <textarea id="ext-desc" required rows={3} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Document behavior, compatibility expectations, and update cadence…" className="w-full px-3 py-2 text-xs bg-canvas border border-line rounded-md text-ink" />
                </div>
                <div>
                  <label htmlFor="ext-repo" className="block text-xs font-medium text-ink-secondary mb-1">Repository (optional)</label>
                  <GithubRepoPicker
                    id="ext-repo"
                    value={repositoryUrl}
                    onChange={setRepositoryUrl}
                    compact
                    placeholder="Select a GitHub repository (optional)…"
                    manualPlaceholder="https://github.com/..."
                  />
                </div>
                <fieldset>
                  <legend className="text-xs font-medium text-ink-secondary mb-2">Declared permission scopes</legend>
                  <div className="divide-y divide-line border-t border-b border-line">
                    {Object.entries(EXTENSION_PERMISSION_SCOPES).map(([scopeKey, spec]) => {
                      const key = scopeKey as ExtensionPermissionScope;
                      const checked = permissions.includes(key);
                      return (
                        <label key={key} className="py-2 flex items-start gap-2.5 text-xs cursor-pointer">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => togglePermission(key)}
                            className="mt-0.5"
                          />
                          <span>
                            <span className="font-medium text-ink">{spec.label}</span>{' '}
                            <span className="font-mono text-ink-muted">({key} · {spec.risk} risk)</span>
                            <span className="block text-ink-secondary mt-0.5">{spec.description}</span>
                          </span>
                        </label>
                      );
                    })}
                  </div>
                </fieldset>
                <Button type="submit" size="sm" disabled={publishBusy}>
                  {publishBusy ? 'Submitting…' : 'Submit draft manifest'}
                </Button>
              </form>

              <aside className="lg:col-span-5 space-y-4">
                <h2 className="text-sm font-semibold text-ink">Your submissions ({myPublished.length})</h2>
                {myPublished.length === 0 ? (
                  <p className="text-xs text-ink-muted">You have not published any extensions yet.</p>
                ) : (
                  <div className="divide-y divide-line border border-line rounded-lg bg-surface">
                    {myPublished.map((ext) => (
                      <div key={ext.id} className="p-4 flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-ink truncate">{ext.name}</p>
                          <p className="text-xs text-ink-muted tabular-nums">
                            v{ext.latestVersion} · <span className={qualToneClass(ext.qualificationStatus)}>{QUAL_LABELS[ext.qualificationStatus]}</span>
                          </p>
                        </div>
                        <Button size="sm" variant="secondary" onClick={() => setSelectedSlug(ext.slug)}>Manage</Button>
                      </div>
                    ))}
                  </div>
                )}
              </aside>
            </>
          )}
        </div>
      ) : null}

      {/* Manifest inspector panel */}
      {detail ? (
        <section
          aria-label={`Manifest for ${detail.extension.name}`}
          className="mt-10 border border-line-strong bg-surface rounded-lg p-6 space-y-6"
        >
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="max-w-2xl">
              <p className="text-xs text-ink-muted">
                {EXTENSION_KIND_META[detail.extension.kind].label} ·{' '}
                <span className={qualToneClass(detail.extension.qualificationStatus)}>
                  {QUAL_LABELS[detail.extension.qualificationStatus]}
                </span>
                {' · '}
                <span className="font-mono tabular-nums">v{detail.extension.latestVersion}</span>
              </p>
              <h2 className="mt-1 text-xl font-semibold text-ink">{detail.extension.name}</h2>
              <p className="mt-1 text-xs text-ink-secondary">
                Maintained by{' '}
                <Link to={`/u/${detail.extension.creatorUsername}/portfolio`} className="text-accent hover:underline font-medium">
                  {detail.extension.creatorDisplayName}
                </Link>
                {' · '}License: {detail.extension.license}
                {' · '}Min API: {detail.extension.minDraftworkApiVersion} ({detail.extension.apiCompatible ? 'compatible' : 'upgrade required'})
              </p>
            </div>
            <div className="flex items-center gap-2">
              {detail.extension.repositoryUrl && isSafeHttpUrl(detail.extension.repositoryUrl) ? (
                <a
                  href={detail.extension.repositoryUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-xs text-accent hover:underline px-2 py-1"
                >
                  Source
                  <ExternalLink className="w-3 h-3" aria-hidden="true" />
                </a>
              ) : null}
              <Button variant="ghost" size="sm" onClick={() => setSelectedSlug(null)}>Close</Button>
            </div>
          </div>

          <p className="text-sm text-ink-secondary leading-relaxed max-w-[70ch]">
            {detail.extension.description}
          </p>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-8 pt-4 border-t border-line">
            <div>
              <h3 className="text-xs font-semibold text-ink">Declared permissions</h3>
              <p className="mt-1 text-xs text-ink-muted">{EXTENSION_KIND_META[detail.extension.kind].trustBoundary}</p>
              <ul className="mt-3 divide-y divide-line text-xs">
                {detail.extension.permissions.map((scope) => (
                  <li key={scope} className="py-2 flex items-center justify-between gap-2">
                    <span className="font-mono text-ink">{scope}</span>
                    <span className={riskToneClass(EXTENSION_PERMISSION_SCOPES[scope]?.risk ?? 'low')}>
                      {EXTENSION_PERMISSION_SCOPES[scope]?.risk ?? 'unknown'} risk
                    </span>
                  </li>
                ))}
              </ul>
            </div>

            <div>
              <h3 className="text-xs font-semibold text-ink">Version history ({detail.versions.length})</h3>
              <ul className="mt-3 divide-y divide-line text-xs">
                {detail.versions.map((v) => (
                  <li key={v.id} className="py-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono font-medium text-ink">v{v.version}</span>
                      <span className="text-ink-muted tabular-nums">{formatShortDate(v.createdAt)}</span>
                    </div>
                    <p className="mt-0.5 text-ink-secondary">{v.changelog}</p>
                  </li>
                ))}
              </ul>

              {user && user.id === detail.extension.creatorUserId ? (
                <form onSubmit={handleReleaseVersion} className="mt-4 pt-3 border-t border-line space-y-2">
                  <p className="text-xs font-medium text-ink">Publish newer version</p>
                  <div className="flex gap-2">
                    <input required value={nextVer} onChange={(e) => setNextVer(e.target.value)} placeholder="1.0.1" className="w-24 h-8 px-2 text-xs font-mono bg-canvas border border-line rounded-md text-ink" />
                    <input required value={nextChangelog} onChange={(e) => setNextChangelog(e.target.value)} placeholder="Changelog summary" className="flex-1 h-8 px-2 text-xs bg-canvas border border-line rounded-md text-ink" />
                    <Button type="submit" size="sm" variant="secondary">Release</Button>
                  </div>
                </form>
              ) : null}
            </div>
          </div>

          {/* Qualification actions (Creator draft -> listed; Moderator/Admin ladder) */}
          {user && (user.id === detail.extension.creatorUserId || isModOrAdmin) ? (
            <div className="pt-4 border-t border-line space-y-2">
              <h3 className="text-xs font-semibold text-ink">Qualification workflow</h3>
              <div className="flex flex-wrap items-center gap-2">
                {isModOrAdmin ? (
                  <input
                    value={qualNote}
                    onChange={(e) => setQualNote(e.target.value)}
                    placeholder="Reviewer note (min 8 chars)"
                    className="h-8 px-2.5 text-xs bg-canvas border border-line rounded-md text-ink min-w-[240px]"
                  />
                ) : null}
                {detail.extension.qualificationStatus === 'submitted' ? (
                  <Button size="sm" variant="secondary" onClick={() => handleQualify(detail.extension.slug, 'listed')}>
                    Publish as Listed (unverified)
                  </Button>
                ) : null}
                {isModOrAdmin && detail.extension.qualificationStatus === 'listed' ? (
                  <Button size="sm" onClick={() => handleQualify(detail.extension.slug, 'verified')}>
                    Mark Verified
                  </Button>
                ) : null}
                {isModOrAdmin && detail.extension.qualificationStatus === 'verified' ? (
                  <Button size="sm" onClick={() => handleQualify(detail.extension.slug, 'featured')}>
                    Promote to Featured
                  </Button>
                ) : null}
              </div>
              {detail.qualificationReviews.length > 0 ? (
                <ul className="pt-2 space-y-1 text-xs text-ink-secondary">
                  {detail.qualificationReviews.map((rev) => (
                    <li key={rev.id}>
                      @{rev.reviewerUsername}: {rev.fromStatus} → {rev.toStatus} — {rev.note}
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          ) : null}

          {/* Human-only extension ratings */}
          <div className="pt-4 border-t border-line space-y-3">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h3 className="text-xs font-semibold text-ink">
                Human community ratings ({detail.extension.ratingCount})
              </h3>
              <span className="text-xs text-ink-muted">
                Quality · Maintenance · Compatibility · Security (never AI-assigned)
              </span>
            </div>
            {detail.extension.ratingCount > 0 ? (
              <p className="text-xs text-ink-secondary font-mono tabular-nums">
                Avg: Quality {detail.extension.averageRatings.quality} · Maintenance {detail.extension.averageRatings.maintenance} · Compatibility {detail.extension.averageRatings.compatibility} · Security {detail.extension.averageRatings.security}
              </p>
            ) : null}
            {user && detail.extension.isInstalled && user.id !== detail.extension.creatorUserId ? (
              <form onSubmit={handleRate} className="space-y-3 max-w-xl">
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                  {(
                    [
                      ['Quality', rQuality, setRQuality],
                      ['Maintenance', rMaintenance, setRMaintenance],
                      ['Compatibility', rCompatibility, setRCompatibility],
                      ['Security', rSecurity, setRSecurity],
                    ] as const
                  ).map(([label, val, setter]) => (
                    <label key={label} className="space-y-1">
                      <span className="text-ink-muted block">{label}</span>
                      <select value={val} onChange={(e) => setter(Number(e.target.value))} className="w-full h-8 px-2 bg-canvas border border-line rounded-md text-ink">
                        {[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n} / 5</option>)}
                      </select>
                    </label>
                  ))}
                </div>
                <div className="flex gap-2">
                  <input value={rComment} onChange={(e) => setRComment(e.target.value)} placeholder="Share brief factual feedback…" className="flex-1 h-8 px-2.5 text-xs bg-canvas border border-line rounded-md text-ink" />
                  <Button type="submit" size="sm" variant="secondary">Submit rating</Button>
                </div>
              </form>
            ) : (
              <p className="text-xs text-ink-muted">
                Install this extension (and be someone other than its creator) to submit a human rating.
              </p>
            )}
            {detail.ratings.length > 0 ? (
              <ul className="divide-y divide-line text-xs">
                {detail.ratings.map((r) => (
                  <li key={r.id} className="py-2 text-ink-secondary">
                    <span className="font-mono text-ink tabular-nums">Q{r.quality}/M{r.maintenance}/C{r.compatibility}/S{r.security}</span>
                    {r.comment ? ` — ${r.comment}` : ''} <span className="text-ink-muted">(@{r.raterUsername})</span>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        </section>
      ) : null}
    </div>
  );
}
