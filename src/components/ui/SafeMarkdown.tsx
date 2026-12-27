import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { parseSafeMarkdown, type InlineToken } from '../../lib/phase2';
import { sanitizeExternalUrl } from '../../lib/security/safeExternalUrl';

function renderInlines(tokens: InlineToken[]) {
  return tokens.map((token, idx) => {
    switch (token.type) {
      case 'bold':
        return (
          <strong key={idx} className="font-semibold text-ink">
            {token.value}
          </strong>
        );
      case 'italic':
        return (
          <em key={idx} className="italic">
            {token.value}
          </em>
        );
      case 'code':
        return (
          <code
            key={idx}
            className="px-1 py-0.5 rounded bg-canvas-subtle border border-line font-mono text-[12px] text-ink"
          >
            {token.value}
          </code>
        );
      case 'link': {
        const isInternal = token.href.startsWith('/') && !token.href.startsWith('//');
        if (isInternal) {
          return (
            <Link
              key={idx}
              to={token.href}
              className="underline underline-offset-2 text-ink hover:text-ink-secondary"
            >
              {token.label}
            </Link>
          );
        }
        const safeUrl = sanitizeExternalUrl(token.href);
        if (!safeUrl) {
          return <span key={idx}>{token.label}</span>;
        }
        return (
          <a
            key={idx}
            href={safeUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="underline underline-offset-2 text-ink hover:text-ink-secondary"
          >
            {token.label}
          </a>
        );
      }
      case 'mention':
        return (
          <Link
            key={idx}
            to={`/u/${token.username}`}
            className="font-mono text-[13px] text-ink underline decoration-line-strong underline-offset-2 hover:text-ink-secondary"
          >
            @{token.username}
          </Link>
        );
      case 'text':
      default:
        return <span key={idx}>{token.value}</span>;
    }
  });
}

export function SafeMarkdown({
  content,
  className = '',
}: {
  content: string;
  className?: string;
}) {
  const blocks = useMemo(() => parseSafeMarkdown(content), [content]);

  if (blocks.length === 0) {
    return <p className="text-sm text-ink-muted italic">No content yet.</p>;
  }

  return (
    <div className={`space-y-3 text-sm leading-relaxed text-ink-secondary ${className}`}>
      {blocks.map((block, idx) => {
        switch (block.type) {
          case 'heading': {
            if (block.level === 1) {
              return (
                <h2 key={idx} className="text-base font-semibold text-ink pt-1">
                  {renderInlines(block.inlines)}
                </h2>
              );
            }
            if (block.level === 2) {
              return (
                <h3 key={idx} className="text-sm font-semibold text-ink pt-1">
                  {renderInlines(block.inlines)}
                </h3>
              );
            }
            return (
              <h4 key={idx} className="text-xs font-semibold uppercase tracking-wide text-ink-secondary pt-1">
                {renderInlines(block.inlines)}
              </h4>
            );
          }
          case 'blockquote':
            return (
              <blockquote
                key={idx}
                className="pl-3 border-l border-line-strong text-ink-muted italic"
              >
                {renderInlines(block.inlines)}
              </blockquote>
            );
          case 'list':
            return (
              <ul key={idx} className="list-disc pl-5 space-y-1">
                {block.items.map((item, itemIdx) => (
                  <li key={itemIdx}>{renderInlines(item)}</li>
                ))}
              </ul>
            );
          case 'code_block':
            return (
              <pre
                key={idx}
                className="overflow-x-auto rounded-md border border-line bg-canvas-subtle p-3 font-mono text-xs text-ink"
              >
                {block.language ? (
                  <span className="block text-[10px] uppercase tracking-wider text-ink-muted mb-1.5">
                    {block.language}
                  </span>
                ) : null}
                <code>{block.code}</code>
              </pre>
            );
          case 'paragraph':
          default:
            return <p key={idx}>{renderInlines(block.inlines)}</p>;
        }
      })}
    </div>
  );
}

export function RichMarkdownEditor({
  value,
  onChange,
  placeholder = 'Write Markdown… Use **bold**, `code`, lists, and @username mentions.',
  rows = 5,
  label,
  id,
}: {
  value: string;
  onChange: (next: string) => void;
  placeholder?: string;
  rows?: number;
  label?: string;
  id?: string;
}) {
  const [mode, setMode] = useState<'write' | 'preview'>('write');

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        {label ? (
          <label htmlFor={id} className="text-xs font-medium text-ink-secondary">
            {label}
          </label>
        ) : (
          <span className="text-[11px] text-ink-muted">
            Supports Markdown &amp; @username mentions (safe preview)
          </span>
        )}
        <div className="flex items-center gap-1 border-b border-line" role="tablist" aria-label="Editor mode">
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'write'}
            onClick={() => setMode('write')}
            className={`px-2 py-1 text-xs font-medium border-b-2 transition-colors whitespace-nowrap ${
              mode === 'write' ? 'border-ink text-ink' : 'border-transparent text-ink-muted hover:text-ink'
            }`}
          >
            Write
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'preview'}
            onClick={() => setMode('preview')}
            className={`px-2 py-1 text-xs font-medium border-b-2 transition-colors whitespace-nowrap ${
              mode === 'preview' ? 'border-ink text-ink' : 'border-transparent text-ink-muted hover:text-ink'
            }`}
          >
            Preview
          </button>
        </div>
      </div>

      {mode === 'write' ? (
        <textarea
          id={id}
          rows={rows}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          className="w-full rounded-md border border-line bg-surface px-3 py-2 text-sm text-ink placeholder:text-ink-muted focus:border-line-strong focus:outline-none font-mono"
        />
      ) : (
        <div className="border-b border-line min-h-[112px] py-4">
          <SafeMarkdown content={value} />
        </div>
      )}
    </div>
  );
}
