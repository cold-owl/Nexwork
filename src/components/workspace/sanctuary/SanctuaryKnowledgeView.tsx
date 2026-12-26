import { type FormEvent, useEffect, useMemo, useState } from 'react';
import { ArrowLeft, BookOpen, Maximize2, Plus, Search, Trash2, X } from 'lucide-react';
import type { SanctuarySelection } from '../../../lib/projectSanctuary';
import { formatRelativeDate } from '../../../lib/format';
import { RichMarkdownEditor, SafeMarkdown } from '../../ui/SafeMarkdown';
import { Button } from '../../ui/Button';

export interface SpatialDocItem {
  id: string;
  section: string;
  title: string;
  contentMarkdown: string;
  authorUsername: string;
  updatedAt: string;
}

interface SanctuaryKnowledgeViewProps {
  docs: SpatialDocItem[];
  isActiveMember: boolean;
  isMaintainer: boolean;
  selectedDoc: SpatialDocItem | null;
  onSelect: (next: SanctuarySelection) => void;
  onSetEditing: (editing: boolean) => void;
  onCreateDoc: (payload: { title: string; section: string; contentMarkdown: string }) => Promise<SpatialDocItem | null>;
  onUpdateDoc: (docId: string, payload: { title: string; section: string; contentMarkdown: string }) => Promise<boolean>;
  onDeleteDoc: (docId: string) => Promise<boolean>;
}

export function SanctuaryKnowledgeView({
  docs,
  isActiveMember,
  isMaintainer,
  selectedDoc,
  onSelect,
  onSetEditing,
  onCreateDoc,
  onUpdateDoc,
  onDeleteDoc,
}: SanctuaryKnowledgeViewProps) {
  const [search, setSearch] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newSection, setNewSection] = useState('Architecture');
  const [newBody, setNewBody] = useState('');

  const [mode, setMode] = useState<'read' | 'write'>('read');
  const [draftTitle, setDraftTitle] = useState('');
  const [draftSection, setDraftSection] = useState('');
  const [draftBody, setDraftBody] = useState('');

  useEffect(() => {
    setMode('read');
    if (selectedDoc) {
      setDraftTitle(selectedDoc.title);
      setDraftSection(selectedDoc.section);
      setDraftBody(selectedDoc.contentMarkdown);
    }
  }, [selectedDoc?.id]);

  const filteredDocs = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return docs;
    return docs.filter((d) => `${d.title} ${d.section} ${d.contentMarkdown}`.toLowerCase().includes(q));
  }, [docs, search]);

  const canWrite = isActiveMember || isMaintainer;

  const groupedDocs = useMemo(() => {
    const groups = new Map<string, SpatialDocItem[]>();
    for (const d of filteredDocs) {
      const key = d.section || 'General';
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key)!.push(d);
    }
    return Array.from(groups.entries());
  }, [filteredDocs]);

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim()) return;
    const created = await onCreateDoc({
      title: newTitle.trim(),
      section: newSection.trim() || 'Overview',
      contentMarkdown: newBody.trim() || `## ${newTitle.trim()}\n`,
    });
    if (created) {
      setNewTitle('');
      setNewBody('');
      setCreateOpen(false);
      onSelect({ zone: 'knowledge', entityType: 'document', entityId: created.id });
    }
  };

  return (
    <div className="pointer-events-none fixed inset-0 z-20" data-testid="sanctuary-knowledge-view">
      {/* GALLERY SHELF (no doc selected): spatial vertical folios echoing the 3D gallery */}
      {!selectedDoc ? (
        <section
          aria-label="Project knowledge archive"
          data-testid="sanctuary-inspector"
          className="pointer-events-auto fixed right-5 sm:right-10 left-5 sm:left-auto top-[76px] bottom-[68px] w-auto sm:w-[min(560px,52vw)] flex flex-col gap-5 overflow-hidden"
        >
          {/* Floating unboxed search + new doc */}
          <div className="flex items-center justify-between gap-3 border-b border-line pb-3">
            <div className="relative flex-1">
              <Search className="w-3.5 h-3.5 text-ink-muted absolute left-0 top-1/2 -translate-y-1/2" aria-hidden="true" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search documentation…"
                aria-label="Search documentation"
                className="w-full h-8 pl-6 pr-2 text-sm bg-transparent text-ink placeholder:text-ink-muted focus:outline-none"
              />
            </div>
            {canWrite ? (
              <button
                type="button"
                onClick={() => setCreateOpen((v) => !v)}
                className="h-8 px-3 inline-flex items-center gap-1.5 bg-accent-solid hover:bg-accent-solid-hover text-white text-xs font-medium cursor-pointer whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Write doc</span>
              </button>
            ) : null}
          </div>

          {createOpen ? (
            <form
              onSubmit={handleCreate}
              className="p-4 border border-line-strong/60 space-y-3 shrink-0"
              style={{ backgroundColor: 'rgba(10, 6, 17, 0.94)' }}
            >
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <input
                  required
                  minLength={2}
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  placeholder="Document title"
                  className="sm:col-span-2 h-9 px-2.5 text-sm bg-canvas border border-line text-ink focus:outline-none focus:border-accent"
                />
                <input
                  value={newSection}
                  onChange={(e) => setNewSection(e.target.value)}
                  placeholder="Section"
                  className="h-9 px-2.5 text-sm bg-canvas border border-line text-ink focus:outline-none focus:border-accent"
                />
              </div>
              <textarea
                value={newBody}
                onChange={(e) => setNewBody(e.target.value)}
                placeholder="Write markdown content…"
                rows={4}
                className="w-full p-2.5 text-xs font-mono bg-canvas border border-line text-ink resize-y focus:outline-none focus:border-accent"
              />
              <div className="flex items-center gap-3">
                <Button type="submit" size="sm" variant="primary">Create folio</Button>
                <button type="button" onClick={() => setCreateOpen(false)} className="text-xs text-ink-muted hover:text-ink cursor-pointer">
                  Cancel
                </button>
              </div>
            </form>
          ) : null}

          <div className="flex-1 overflow-y-auto space-y-6 pr-1">
            {groupedDocs.length === 0 ? (
              <p className="text-sm text-ink-muted py-10">No documents match your search.</p>
            ) : (
              groupedDocs.map(([section, items]) => (
                <div key={section} className="space-y-2.5">
                  <p className="text-xs font-medium text-ink-muted">{section}</p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {items.map((doc) => {
                      const snippet = doc.contentMarkdown
                        .replace(/```[\s\S]*?```/g, ' ')
                        .replace(/^#+\s+.*$/gm, '')
                        .replace(/[#*`>_-]+/g, ' ')
                        .replace(/\s+/g, ' ')
                        .trim()
                        .slice(0, 130);
                      return (
                        <button
                          key={doc.id}
                          type="button"
                          onClick={() => onSelect({ zone: 'knowledge', entityType: 'document', entityId: doc.id })}
                          className="group text-left p-4 border border-line hover:border-accent transition-colors flex flex-col gap-2.5 min-h-[152px] cursor-pointer"
                          style={{ backgroundColor: 'rgba(10, 6, 17, 0.88)' }}
                        >
                          <div className="flex items-center justify-between text-[10.5px] font-mono text-ink-muted">
                            <BookOpen className="w-3.5 h-3.5 text-accent" aria-hidden="true" />
                            <span>{formatRelativeDate(doc.updatedAt)}</span>
                          </div>
                          <h3 className="font-display text-base font-semibold text-ink group-hover:text-accent transition-colors leading-snug">
                            {doc.title}
                          </h3>
                          {snippet ? (
                            <p className="text-xs leading-relaxed text-ink-secondary line-clamp-3 mt-auto">
                              {snippet}
                            </p>
                          ) : null}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))
            )}
          </div>
        </section>
      ) : (
        /* OPEN EDITORIAL READING DESK (retains live 3D folio on the left!) */
        <article
          aria-label={selectedDoc.title}
          data-testid="sanctuary-inspector"
          className="pointer-events-auto fixed right-0 sm:right-6 left-0 sm:left-auto top-[64px] bottom-[52px] w-full sm:w-[min(660px,58vw)] flex flex-col border-t sm:border-x sm:border-t border-line-strong/55 text-ink overflow-hidden"
          style={{ backgroundColor: 'rgba(10, 7, 16, 0.96)' }}
        >
          <header className="px-6 sm:px-8 py-4 border-b border-line flex items-center justify-between gap-4 shrink-0">
            <div className="min-w-0 flex items-center gap-3">
              <button
                type="button"
                onClick={() => onSelect({ zone: 'knowledge', entityType: 'none', entityId: null })}
                aria-label="Back to document shelf"
                className="inline-flex items-center gap-1 text-xs text-ink-muted hover:text-ink cursor-pointer whitespace-nowrap shrink-0"
              >
                <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Archive</span>
              </button>
              <span aria-hidden="true" className="text-line-strong">/</span>
              <span className="text-xs text-ink-muted truncate">{selectedDoc.section}</span>
            </div>

            <div className="flex items-center gap-3 shrink-0">
              {canWrite ? (
                <div className="flex items-center gap-2 text-xs">
                  <button
                    type="button"
                    onClick={() => setMode('read')}
                    className={`cursor-pointer ${mode === 'read' ? 'text-accent font-medium' : 'text-ink-muted hover:text-ink'}`}
                  >
                    Read
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setDraftTitle(selectedDoc.title);
                      setDraftSection(selectedDoc.section);
                      setDraftBody(selectedDoc.contentMarkdown);
                      setMode('write');
                    }}
                    className={`cursor-pointer ${mode === 'write' ? 'text-accent font-medium' : 'text-ink-muted hover:text-ink'}`}
                  >
                    Edit
                  </button>
                </div>
              ) : null}
              <button
                type="button"
                onClick={() => onSetEditing(true)}
                title="Expand focused reader/editor (F)"
                aria-label="Expand focused reader"
                className="w-7 h-7 flex items-center justify-center text-ink-muted hover:text-ink cursor-pointer"
              >
                <Maximize2 className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => onSelect({ zone: 'knowledge', entityType: 'none', entityId: null })}
                aria-label="Close document"
                className="w-7 h-7 flex items-center justify-center text-ink-muted hover:text-ink cursor-pointer"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
          </header>

          <div className="flex-1 overflow-y-auto px-6 sm:px-10 py-7 space-y-5">
            {mode === 'write' && canWrite ? (
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  const ok = await onUpdateDoc(selectedDoc.id, {
                    title: draftTitle.trim() || selectedDoc.title,
                    section: draftSection.trim() || selectedDoc.section,
                    contentMarkdown: draftBody,
                  });
                  if (ok) setMode('read');
                }}
                className="space-y-4"
              >
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <input
                    value={draftTitle}
                    onChange={(e) => setDraftTitle(e.target.value)}
                    placeholder="Title"
                    className="sm:col-span-2 h-10 px-3 text-sm bg-canvas border border-line text-ink focus:outline-none focus:border-accent"
                  />
                  <input
                    value={draftSection}
                    onChange={(e) => setDraftSection(e.target.value)}
                    placeholder="Section"
                    className="h-10 px-3 text-sm bg-canvas border border-line text-ink focus:outline-none focus:border-accent"
                  />
                </div>
                <RichMarkdownEditor
                  label="Markdown content"
                  value={draftBody}
                  onChange={setDraftBody}
                  rows={14}
                />
                <div className="flex items-center gap-3">
                  <Button type="submit" size="sm" variant="primary">Save changes</Button>
                  <button type="button" onClick={() => setMode('read')} className="text-xs text-ink-muted hover:text-ink cursor-pointer">
                    Cancel
                  </button>
                </div>
              </form>
            ) : (
              <>
                <div className="space-y-2 pb-4 border-b border-line/70">
                  <h2 className="font-display text-2xl sm:text-3xl font-semibold tracking-[-0.025em] leading-[1.14] text-ink [text-wrap:balance]">
                    {selectedDoc.title}
                  </h2>
                  <p className="text-xs font-mono text-ink-muted">
                    By @{selectedDoc.authorUsername} · Updated {formatRelativeDate(selectedDoc.updatedAt)}
                  </p>
                </div>

                <div className="max-w-[64ch] text-[15px] leading-[1.7] text-ink-secondary">
                  <SafeMarkdown content={selectedDoc.contentMarkdown} />
                </div>

                {isMaintainer ? (
                  <div className="pt-6 border-t border-line/60 flex items-center justify-between">
                    <button
                      type="button"
                      onClick={() => onSetEditing(true)}
                      className="text-xs font-medium text-accent hover:text-ink cursor-pointer"
                    >
                      Open full drafting surface (F)
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        const ok = await onDeleteDoc(selectedDoc.id);
                        if (ok) onSelect({ zone: 'knowledge', entityType: 'none', entityId: null });
                      }}
                      className="inline-flex items-center gap-1 text-xs text-danger hover:opacity-80 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Remove document</span>
                    </button>
                  </div>
                ) : null}
              </>
            )}
          </div>
        </article>
      )}
    </div>
  );
}
