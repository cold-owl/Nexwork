import { type FormEvent, useCallback, useEffect, useMemo, useState } from 'react';
import { apiRequest } from '../../services/api';
import {
  ADR_STATUS_LABELS,
  buildCalendarEvents,
  RFC_STATUS_LABELS,
  validateAttachmentMeta,
  validateMermaidSyntax,
  type AdrStatus,
  type ChangelogKind,
  type RfcStatus,
} from '../../lib/phase3';
import type { ProjectDetail } from '../../types/domain';
import { Button } from '../ui/Button';
import { RichMarkdownEditor, SafeMarkdown } from '../ui/SafeMarkdown';
import { GithubRepoPicker } from '../github/GithubRepoPicker';

type KnowledgeSection = 'docs' | 'architecture' | 'adrs' | 'rfcs' | 'changelog' | 'calendar' | 'attachments' | 'github';

interface DocItem {
  id: string;
  section: string;
  title: string;
  contentMarkdown: string;
  authorUsername: string;
  updatedAt: string;
}

interface AdrItem {
  id: string;
  adrNumber: number;
  title: string;
  status: AdrStatus;
  context: string;
  decision: string;
  consequences: string;
  updatedAt: string;
}

interface RfcItem {
  id: string;
  title: string;
  summary: string;
  bodyMarkdown: string;
  status: RfcStatus;
  updatedAt: string;
}

interface ChangelogItem {
  id: string;
  versionLabel: string;
  title: string;
  summary: string;
  kind: ChangelogKind;
  source: 'manual' | 'github_release';
  publishedAt: string;
}

const DEFAULT_MERMAID = `flowchart TD
A[Client App] -->|HTTPS Bearer| B[Cloudflare Worker]
B -->|SQL| C[Cloudflare D1]`;

export function WorkspaceKnowledgeTab({
  project,
  isActiveMember,
  isMaintainer,
}: {
  project: ProjectDetail;
  isActiveMember: boolean;
  isMaintainer: boolean;
}) {
  const [section, setSection] = useState<KnowledgeSection>('docs');
  const [docs, setDocs] = useState<DocItem[]>([]);
  const [docSearch, setDocSearch] = useState('');
  const [newDocTitle, setNewDocTitle] = useState('');
  const [newDocSection, setNewDocSection] = useState('Architecture');
  const [newDocBody, setNewDocBody] = useState('');

  const [mermaidSource, setMermaidSource] = useState(DEFAULT_MERMAID);
  const mermaidCheck = useMemo(() => validateMermaidSyntax(mermaidSource), [mermaidSource]);

  const [adrs, setAdrs] = useState<AdrItem[]>([]);
  const [adrTitle, setAdrTitle] = useState('');
  const [adrContext, setAdrContext] = useState('');
  const [adrDecision, setAdrDecision] = useState('');

  const [rfcs, setRfcs] = useState<RfcItem[]>([]);
  const [rfcTitle, setRfcTitle] = useState('');
  const [rfcSummary, setRfcSummary] = useState('');
  const [rfcBody, setRfcBody] = useState('');

  const [changelog, setChangelog] = useState<ChangelogItem[]>([]);
  const [chgVersion, setChgVersion] = useState('');
  const [chgTitle, setChgTitle] = useState('');
  const [chgSummary, setChgSummary] = useState('');
  const [chgKind, setChgKind] = useState<ChangelogKind>('feature');

  const [attMsg, setAttMsg] = useState<string | null>(null);
  const [ghUrl, setGhUrl] = useState(project.repositoryUrl ?? '');
  const [ghState, setGhState] = useState<{ configured: boolean; ciMessage: string; linkedRepo: { owner: string; repo: string; repoUrl: string } | null } | null>(null);
  const [ghMsg, setGhMsg] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    try {
      const [dRes, aRes, rRes, cRes, gRes] = await Promise.all([
        apiRequest<{ docs: DocItem[] }>(`/api/projects/${project.slug}/docs${docSearch.trim() ? `?q=${encodeURIComponent(docSearch.trim())}` : ''}`).catch(() => ({ docs: [] })),
        apiRequest<{ adrs: AdrItem[] }>(`/api/projects/${project.slug}/adrs`).catch(() => ({ adrs: [] })),
        apiRequest<{ rfcs: RfcItem[] }>(`/api/projects/${project.slug}/rfcs`).catch(() => ({ rfcs: [] })),
        apiRequest<{ entries: ChangelogItem[] }>(`/api/projects/${project.slug}/changelog`).catch(() => ({ entries: [] })),
        apiRequest<{ configured: boolean; ciMessage: string; linkedRepo: { owner: string; repo: string; repoUrl: string } | null }>(`/api/projects/${project.slug}/github/link`).catch(() => null),
      ]);
      setDocs(dRes.docs);
      setAdrs(aRes.adrs);
      setRfcs(rRes.rfcs);
      setChangelog(cRes.entries);
      if (gRes) setGhState(gRes);
    } catch {
      // handled per-request
    }
  }, [project.slug, docSearch]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const calendarEvents = useMemo(
    () =>
      buildCalendarEvents({
        milestones: project.milestones,
        changelog,
      }),
    [project.milestones, changelog]
  );

  const handleCreateDoc = async (e: FormEvent) => {
    e.preventDefault();
    setNotice(null);
    try {
      await apiRequest(`/api/projects/${project.slug}/docs`, {
        method: 'POST',
        body: JSON.stringify({ section: newDocSection, title: newDocTitle, contentMarkdown: newDocBody }),
      });
      setNewDocTitle('');
      setNewDocBody('');
      setNotice('Document created.');
      await loadAll();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Could not create document.');
    }
  };

  const handleCreateAdr = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest(`/api/projects/${project.slug}/adrs`, {
        method: 'POST',
        body: JSON.stringify({ title: adrTitle, context: adrContext, decision: adrDecision }),
      });
      setAdrTitle('');
      setAdrContext('');
      setAdrDecision('');
      await loadAll();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Could not create ADR.');
    }
  };

  const handleCreateRfc = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest(`/api/projects/${project.slug}/rfcs`, {
        method: 'POST',
        body: JSON.stringify({ title: rfcTitle, summary: rfcSummary, bodyMarkdown: rfcBody, status: 'open' }),
      });
      setRfcTitle('');
      setRfcSummary('');
      setRfcBody('');
      await loadAll();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Could not submit RFC.');
    }
  };

  const handleCreateChangelog = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest(`/api/projects/${project.slug}/changelog`, {
        method: 'POST',
        body: JSON.stringify({ versionLabel: chgVersion, title: chgTitle, summary: chgSummary, kind: chgKind }),
      });
      setChgVersion('');
      setChgTitle('');
      setChgSummary('');
      await loadAll();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Could not publish changelog entry.');
    }
  };

  const handleLinkGithub = async (e: FormEvent) => {
    e.preventDefault();
    setGhMsg(null);
    try {
      const res = await apiRequest<{ note: string }>(`/api/projects/${project.slug}/github/link`, {
        method: 'POST',
        body: JSON.stringify({ repoUrl: ghUrl }),
      });
      setGhMsg(res.note);
      await loadAll();
    } catch (err) {
      setGhMsg(err instanceof Error ? err.message : 'Could not link repository.');
    }
  };

  const sections: Array<{ id: KnowledgeSection; label: string }> = [
    { id: 'docs', label: `Docs (${docs.length})` },
    { id: 'architecture', label: 'Architecture' },
    { id: 'adrs', label: `ADRs (${adrs.length})` },
    { id: 'rfcs', label: `RFCs (${rfcs.length})` },
    { id: 'changelog', label: `Changelog (${changelog.length})` },
    { id: 'calendar', label: `Calendar (${calendarEvents.length})` },
    { id: 'attachments', label: 'Attachments' },
    { id: 'github', label: 'GitHub' },
  ];

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-4 overflow-x-auto border-b border-line pb-0.5" role="tablist" aria-label="Knowledge sections">
        {sections.map((s) => (
          <button
            key={s.id}
            type="button"
            role="tab"
            aria-selected={section === s.id}
            onClick={() => setSection(s.id)}
            className={`pb-2 text-sm whitespace-nowrap border-b-2 transition-colors ${
              section === s.id ? 'border-ink text-ink font-medium' : 'border-transparent text-ink-muted hover:text-ink'
            }`}
          >
            {s.label}
          </button>
        ))}
      </div>

      {notice ? <p className="text-xs text-ink-secondary">{notice}</p> : null}

      {section === 'docs' ? (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row gap-2 sm:items-center sm:justify-between">
            <h2 className="text-base font-semibold text-ink">Documentation Hub</h2>
            <input
              type="search"
              value={docSearch}
              onChange={(e) => setDocSearch(e.target.value)}
              placeholder="Search docs…"
              className="rounded-md border border-line bg-surface px-3 py-1.5 text-sm text-ink placeholder:text-ink-muted sm:w-64"
            />
          </div>
          {docs.length === 0 ? (
            <p className="text-sm text-ink-muted">No documentation pages yet. Project members can add guides and specs below.</p>
          ) : (
            <div className="space-y-3">
              {docs.map((doc) => (
                <article key={doc.id} className="rounded-lg border border-line bg-surface p-4 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold text-ink">{doc.title}</h3>
                    <span className="font-mono text-xs text-ink-muted">
                      {doc.section} · @{doc.authorUsername}
                    </span>
                  </div>
                  <SafeMarkdown content={doc.contentMarkdown} />
                </article>
              ))}
            </div>
          )}
          {isActiveMember ? (
            <form onSubmit={handleCreateDoc} className="rounded-lg border border-line bg-surface p-4 space-y-3">
              <h3 className="text-sm font-semibold text-ink">Add documentation page</h3>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <input
                  type="text"
                  required
                  value={newDocTitle}
                  onChange={(e) => setNewDocTitle(e.target.value)}
                  placeholder="Document title"
                  className="sm:col-span-2 rounded-md border border-line bg-canvas px-3 py-1.5 text-sm text-ink"
                />
                <input
                  type="text"
                  value={newDocSection}
                  onChange={(e) => setNewDocSection(e.target.value)}
                  placeholder="Section"
                  className="rounded-md border border-line bg-canvas px-3 py-1.5 text-sm text-ink"
                />
              </div>
              <RichMarkdownEditor value={newDocBody} onChange={setNewDocBody} rows={4} />
              <Button type="submit" size="sm" variant="primary">Publish page</Button>
            </form>
          ) : null}
        </div>
      ) : null}

      {section === 'architecture' ? (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="rounded-lg border border-line bg-surface p-4 space-y-2">
            <h2 className="text-sm font-semibold text-ink">Mermaid architecture source</h2>
            <textarea
              rows={9}
              value={mermaidSource}
              onChange={(e) => setMermaidSource(e.target.value)}
              className="w-full rounded-md border border-line bg-canvas p-3 font-mono text-xs text-ink"
            />
            <p className="text-xs text-ink-muted">
              Static validation checks syntax, balanced brackets, and strips script/javascript directives.
            </p>
          </div>
          <div className="rounded-lg border border-line bg-surface p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-ink">Validated graph preview</h2>
              <span className="font-mono text-xs text-ink-muted tabular-nums">
                {mermaidCheck.valid ? `${mermaidCheck.diagramType} · ${mermaidCheck.nodeCount} nodes · ${mermaidCheck.edgeCount} edges` : 'Needs fixes'}
              </span>
            </div>
            {mermaidCheck.errors.length > 0 ? (
              <ul className="space-y-1 text-xs text-ink">
                {mermaidCheck.errors.map((err, i) => (
                  <li key={i}>• {err}</li>
                ))}
              </ul>
            ) : (
              <ul className="divide-y divide-line text-xs font-mono">
                {mermaidCheck.edges.map((edge, idx) => (
                  <li key={idx} className="py-1.5 flex items-center gap-2 text-ink-secondary">
                    <span className="text-ink font-medium">{edge.from}</span>
                    <span className="text-ink-muted">→{edge.label ? ` (${edge.label})` : ''}→</span>
                    <span className="text-ink font-medium">{edge.to}</span>
                  </li>
                ))}
                {mermaidCheck.edges.length === 0 ? (
                  <li className="py-2 text-ink-muted">Valid header. Add `A --&gt; B` edges to inspect relationships.</li>
                ) : null}
              </ul>
            )}
          </div>
        </div>
      ) : null}

      {section === 'adrs' ? (
        <div className="space-y-4">
          <h2 className="text-base font-semibold text-ink">Architecture Decision Records (ADRs)</h2>
          {adrs.length === 0 ? <p className="text-sm text-ink-muted">No ADRs recorded yet.</p> : (
            <div className="space-y-3">
              {adrs.map((adr) => (
                <article key={adr.id} className="rounded-lg border border-line bg-surface p-4 space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold text-ink">ADR-{String(adr.adrNumber).padStart(3, '0')}: {adr.title}</h3>
                    <span className="font-mono text-xs text-ink-muted">{ADR_STATUS_LABELS[adr.status]}</span>
                  </div>
                  {adr.context ? <p className="text-xs text-ink-secondary"><strong className="text-ink">Context:</strong> {adr.context}</p> : null}
                  {adr.decision ? <p className="text-xs text-ink-secondary"><strong className="text-ink">Decision:</strong> {adr.decision}</p> : null}
                </article>
              ))}
            </div>
          )}
          {isActiveMember ? (
            <form onSubmit={handleCreateAdr} className="rounded-lg border border-line bg-surface p-4 space-y-2.5">
              <h3 className="text-sm font-semibold text-ink">Record a new ADR</h3>
              <input type="text" required value={adrTitle} onChange={(e) => setAdrTitle(e.target.value)} placeholder="Decision title" className="w-full rounded-md border border-line bg-canvas px-3 py-1.5 text-sm text-ink" />
              <textarea rows={2} value={adrContext} onChange={(e) => setAdrContext(e.target.value)} placeholder="Context & constraints…" className="w-full rounded-md border border-line bg-canvas px-3 py-1.5 text-sm text-ink" />
              <textarea rows={2} value={adrDecision} onChange={(e) => setAdrDecision(e.target.value)} placeholder="Chosen decision & rationale…" className="w-full rounded-md border border-line bg-canvas px-3 py-1.5 text-sm text-ink" />
              <Button type="submit" size="sm" variant="primary">Save ADR</Button>
            </form>
          ) : null}
        </div>
      ) : null}

      {section === 'rfcs' ? (
        <div className="space-y-4">
          <h2 className="text-base font-semibold text-ink">RFCs &amp; Technical Proposals</h2>
          {rfcs.length === 0 ? <p className="text-sm text-ink-muted">No RFC proposals yet.</p> : (
            <div className="space-y-3">
              {rfcs.map((rfc) => (
                <article key={rfc.id} className="rounded-lg border border-line bg-surface p-4 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold text-ink">{rfc.title}</h3>
                    <span className="font-mono text-xs text-ink-muted">{RFC_STATUS_LABELS[rfc.status]}</span>
                  </div>
                  {rfc.summary ? <p className="text-xs text-ink-secondary">{rfc.summary}</p> : null}
                  {rfc.bodyMarkdown ? <SafeMarkdown content={rfc.bodyMarkdown} /> : null}
                </article>
              ))}
            </div>
          )}
          {isActiveMember ? (
            <form onSubmit={handleCreateRfc} className="rounded-lg border border-line bg-surface p-4 space-y-2.5">
              <h3 className="text-sm font-semibold text-ink">Open an RFC proposal</h3>
              <input type="text" required value={rfcTitle} onChange={(e) => setRfcTitle(e.target.value)} placeholder="Proposal title" className="w-full rounded-md border border-line bg-canvas px-3 py-1.5 text-sm text-ink" />
              <input type="text" value={rfcSummary} onChange={(e) => setRfcSummary(e.target.value)} placeholder="One-line summary" className="w-full rounded-md border border-line bg-canvas px-3 py-1.5 text-sm text-ink" />
              <RichMarkdownEditor value={rfcBody} onChange={setRfcBody} rows={4} />
              <Button type="submit" size="sm" variant="primary">Submit RFC</Button>
            </form>
          ) : null}
        </div>
      ) : null}

      {section === 'changelog' ? (
        <div className="space-y-4">
          <h2 className="text-base font-semibold text-ink">Project Changelog</h2>
          <p className="text-xs text-ink-muted">Manual project updates are kept distinct from synced GitHub releases.</p>
          {changelog.length === 0 ? <p className="text-sm text-ink-muted">No changelog entries published yet.</p> : (
            <ul className="divide-y divide-line rounded-lg border border-line bg-surface px-4">
              {changelog.map((c) => (
                <li key={c.id} className="py-3 space-y-1">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-mono font-semibold text-ink">{c.versionLabel} — {c.title}</span>
                    <span className="font-mono text-ink-muted">
                      {c.source === 'github_release' ? 'GitHub Release' : 'Manual Entry'} · {c.publishedAt}
                    </span>
                  </div>
                  {c.summary ? <p className="text-xs text-ink-secondary">{c.summary}</p> : null}
                </li>
              ))}
            </ul>
          )}
          {isMaintainer ? (
            <form onSubmit={handleCreateChangelog} className="rounded-lg border border-line bg-surface p-4 space-y-2.5">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <input type="text" required value={chgVersion} onChange={(e) => setChgVersion(e.target.value)} placeholder="v0.2.0" className="rounded-md border border-line bg-canvas px-3 py-1.5 text-sm text-ink font-mono" />
                <input type="text" required value={chgTitle} onChange={(e) => setChgTitle(e.target.value)} placeholder="Release title" className="rounded-md border border-line bg-canvas px-3 py-1.5 text-sm text-ink" />
                <select value={chgKind} onChange={(e) => setChgKind(e.target.value as ChangelogKind)} className="rounded-md border border-line bg-canvas px-2.5 py-1.5 text-sm text-ink">
                  <option value="feature">Feature</option>
                  <option value="fix">Fix</option>
                  <option value="breaking">Breaking</option>
                  <option value="docs">Docs</option>
                  <option value="maintenance">Maintenance</option>
                  <option value="release">Release</option>
                </select>
              </div>
              <input type="text" value={chgSummary} onChange={(e) => setChgSummary(e.target.value)} placeholder="Summary of changes…" className="w-full rounded-md border border-line bg-canvas px-3 py-1.5 text-sm text-ink" />
              <Button type="submit" size="sm" variant="primary">Publish manual entry</Button>
            </form>
          ) : null}
        </div>
      ) : null}

      {section === 'calendar' ? (
        <div className="space-y-3">
          <h2 className="text-base font-semibold text-ink">Schedule &amp; Agenda</h2>
          <p className="text-xs text-ink-muted">Shows strictly milestones and releases with explicit stored dates. No dates are invented.</p>
          {calendarEvents.length === 0 ? (
            <p className="text-sm text-ink-muted">No dated milestones or releases yet. Add a due date in the Roadmap tab to populate the calendar.</p>
          ) : (
            <ul className="divide-y divide-line rounded-lg border border-line bg-surface px-4">
              {calendarEvents.map((ev) => (
                <li key={ev.id} className="py-3 flex flex-wrap items-center justify-between gap-2 text-sm">
                  <div>
                    <span className="font-mono text-xs text-ink-muted mr-3 tabular-nums">{ev.date}</span>
                    <span className="font-medium text-ink">{ev.title}</span>
                  </div>
                  <span className="font-mono text-xs text-ink-muted uppercase">{ev.kind}{ev.status ? ` · ${ev.status}` : ''}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : null}

      {section === 'attachments' ? (
        <div className="rounded-lg border border-line bg-surface p-4 space-y-3">
          <h2 className="text-sm font-semibold text-ink">Project Attachments (Cloudflare R2 Ready)</h2>
          <p className="text-xs text-ink-secondary">
            Binary object storage (Cloudflare R2) is not configured in this environment. You can validate file metadata against Draftwork&apos;s allowlist (PNG, JPEG, WebP, PDF, TXT, Markdown, JSON — max 25 MB).
          </p>
          <input
            type="file"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (!file) return;
              const check = validateAttachmentMeta({
                fileName: file.name,
                mimeType: file.type,
                sizeBytes: file.size,
                projectSlug: project.slug,
              });
              setAttMsg(
                check.ok
                  ? `Metadata valid (prepared key: ${check.objectKey}). Upload disabled until R2 bucket binding is configured.`
                  : check.error
              );
            }}
            className="text-xs text-ink-secondary"
          />
          {attMsg ? <p className="text-xs font-mono text-ink-secondary break-all">{attMsg}</p> : null}
        </div>
      ) : null}

      {section === 'github' ? (
        <div className="rounded-lg border border-line bg-surface p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-ink">GitHub Repository &amp; Sync Status</h2>
            <a
              href={`/projects/${encodeURIComponent(project.slug)}?tab=github`}
              className="text-xs font-medium text-ink hover:text-accent"
            >
              Open full GitHub Development Hub &rarr;
            </a>
          </div>
          <p className="text-xs text-ink-secondary">
            {ghState?.ciMessage ?? 'Repository sync status unavailable until GitHub OAuth credentials are configured.'}
          </p>
          {ghState?.linkedRepo ? (
            <p className="text-xs font-mono text-ink">
              Linked: {ghState.linkedRepo.owner}/{ghState.linkedRepo.repo} ({ghState.linkedRepo.repoUrl})
            </p>
          ) : null}
          {isMaintainer ? (
            <form onSubmit={handleLinkGithub} className="flex flex-col sm:flex-row gap-2">
              <GithubRepoPicker
                value={ghUrl}
                onChange={setGhUrl}
                compact
                placeholder="Select a GitHub repository…"
                className="flex-1 min-w-0"
              />
              <Button type="submit" size="sm" variant="secondary" disabled={!ghUrl.trim()} className="shrink-0">
                Link repository
              </Button>
            </form>
          ) : null}
          {ghMsg ? <p className="text-xs text-ink-secondary">{ghMsg}</p> : null}
        </div>
      ) : null}
    </div>
  );
}
