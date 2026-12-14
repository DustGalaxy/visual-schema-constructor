import { X } from 'lucide-react';
import { useMemo, useState } from 'react';

interface TemplateTokenInputProps {
  value: string;
  onChange: (next: string) => void;
  placeholder?: string;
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
        className="w-full rounded border border-indigo-500 bg-slate-950 px-2 py-0.5 font-mono text-xs text-slate-100 focus:outline-none"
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
      className="flex min-h-[26px] w-full cursor-text flex-wrap items-center gap-x-1 gap-y-0.5 rounded border border-slate-700/80 bg-slate-950/90 px-2 py-0.5 hover:border-slate-600 focus:border-indigo-500 focus:outline-none"
    >
      {segments.length === 0 ? (
        <span className="text-xs text-slate-600">{placeholder}</span>
      ) : (
        segments.map((seg, idx) => {
          if (seg.kind === 'text') {
            return (
              <span
                key={`t-${idx}`}
                className="whitespace-pre-wrap break-words text-xs leading-snug text-slate-100"
              >
                {seg.value}
              </span>
            );
          }

          const chipTheme = seg.isLoop
            ? 'bg-amber-500/20 text-amber-200 ring-amber-400/35'
            : 'bg-indigo-500/20 text-indigo-200 ring-indigo-400/35';

          const primary = seg.parts[0] ?? seg.expr;
          const fallbacks = seg.parts.slice(1);

          return (
            <span
              key={`v-${idx}`}
              title={seg.raw}
              className={`inline-flex max-w-full items-center gap-1 rounded px-1.5 py-px font-mono text-[11px] leading-tight ring-1 ring-inset ${chipTheme}`}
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
                className="ml-0.5 rounded p-px opacity-65 hover:bg-slate-950/40 hover:opacity-100"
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
