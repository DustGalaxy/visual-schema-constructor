import { X } from 'lucide-react';
import { useMemo, useState } from 'react';

interface TemplateTokenInputProps {
  value: string;
  onChange: (next: string) => void;
  placeholder?: string;
  invalid?: boolean;
}

type Segment =
  | { kind: 'text'; value: string }
  | { kind: 'var'; raw: string; expr: string; parts: string[]; isLoop: boolean };

const TOKEN_RE = /(\{\{[^}]+\}\})/g;

function parseSegments(value: string): Segment[] {
  if (!value) return [];
  const rawParts = value.split(TOKEN_RE);
  const segments: Segment[] = [];

  for (const part of rawParts) {
    if (!part) continue;
    if (part.startsWith('{{') && part.endsWith('}}')) {
      const expr = part.slice(2, -2).trim();
      const parts = expr
        .split('|')
        .map((p) => p.trim())
        .filter(Boolean);
      const isLoop = parts[0]?.startsWith('item.') ?? false;
      segments.push({ kind: 'var', raw: part, expr, parts, isLoop });
    } else {
      segments.push({ kind: 'text', value: part });
    }
  }

  return segments;
}

export function TemplateTokenInput({
  value,
  onChange,
  placeholder = 'Значение или {{переменная}}',
  invalid = false,
}: TemplateTokenInputProps) {
  const [editing, setEditing] = useState(false);
  const segments = useMemo(() => parseSegments(value), [value]);

  const removeAt = (targetIndex: number) => {
    const next = segments
      .filter((_, idx) => idx !== targetIndex)
      .map((seg) => (seg.kind === 'var' ? seg.raw : seg.value))
      .join('')
      .replace(/\s{2,}/g, ' ')
      .trim();
    onChange(next);
  };

  if (editing) {
    return (
      <input
        type="text"
        autoFocus
        value={value}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
        onBlur={() => setEditing(false)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === 'Escape') {
            e.preventDefault();
            setEditing(false);
          }
        }}
        className={`w-full rounded-[4px] border bg-notion-bg px-2 py-0.5 font-mono text-[0.78125rem] text-notion-text placeholder:text-notion-muted focus:outline-none ${
          invalid ? 'border-notion-red' : 'border-notion-accent'
        }`}
      />
    );
  }

  return (
    <div
      role="textbox"
      tabIndex={0}
      onClick={() => setEditing(true)}
      onFocus={() => setEditing(true)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          setEditing(true);
        }
      }}
      className={`flex min-h-[26px] w-full min-w-0 cursor-text flex-wrap items-center gap-x-1 gap-y-0.5 overflow-hidden rounded-[4px] border border-transparent bg-transparent px-1.5 py-0.5 transition hover:border-notion-border hover:bg-notion-hover focus:bg-notion-bg focus:outline-none ${
        invalid ? 'focus:border-notion-red' : 'focus:border-notion-accent'
      }`}
    >
      {segments.length === 0 ? (
        <span
          className={`text-[0.78125rem] ${invalid ? 'text-notion-red/80' : 'text-notion-muted'}`}
        >
          {placeholder}
        </span>
      ) : (
        segments.map((seg, idx) => {
          if (seg.kind === 'text') {
            return (
              <span
                key={`t-${idx}`}
                className="min-w-0 whitespace-pre-wrap break-all text-[0.78125rem] leading-snug text-notion-text"
              >
                {seg.value}
              </span>
            );
          }

          const chipTheme = seg.isLoop
            ? 'bg-notion-amber-bg text-notion-amber border border-notion-amber-border'
            : 'bg-notion-purple-bg text-notion-purple border border-notion-purple-border';

          const primary = seg.parts[0] ?? seg.expr;
          const fallbacks = seg.parts.slice(1);

          return (
            <span
              key={`v-${idx}`}
              title={seg.raw}
              className={`inline-flex max-w-full items-center gap-1 rounded-[4px] px-1.5 py-px font-mono text-[0.6875rem] leading-tight ${chipTheme}`}
            >
              <span className="truncate font-medium">{primary}</span>
              {fallbacks.length > 0 && (
                <span className="truncate opacity-70">{`| ${fallbacks.join(' | ')}`}</span>
              )}
              <button
                type="button"
                aria-label={`Удалить ${primary}`}
                onMouseDown={(e) => e.preventDefault()}
                onClick={(e) => {
                  e.stopPropagation();
                  removeAt(idx);
                }}
                className="ml-0.5 rounded p-px opacity-60 hover:bg-notion-hover hover:opacity-100"
              >
                <X className="h-2.5 w-2.5" />
              </button>
            </span>
          );
        })
      )}
    </div>
  );
}
