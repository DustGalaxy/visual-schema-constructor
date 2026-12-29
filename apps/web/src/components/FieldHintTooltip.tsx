import { Info } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { getFieldHint } from '../domain/fieldHints';

interface FieldHintTooltipProps {
  fieldKey: string;
  schemaType?: string;
  requirement?: 'required' | 'recommended' | 'optional';
  ranges?: string[];
  children: ReactNode;
}

export function FieldHintTooltip({
  fieldKey,
  schemaType,
  requirement,
  ranges,
  children,
}: FieldHintTooltipProps) {
  const [hoverOpen, setHoverOpen] = useState(false);
  const [pinnedOpen, setPinnedOpen] = useState(false);

  const isOpen = hoverOpen || pinnedOpen;
  const hint = getFieldHint(fieldKey, schemaType, ranges);
  const rangeText = ranges && ranges.length > 0 ? ranges.join(' | ') : undefined;

  return (
    <div
      className="group/hint relative inline-flex min-w-0 items-center gap-1"
      onMouseEnter={() => setHoverOpen(true)}
      onMouseLeave={() => setHoverOpen(false)}
    >
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setPinnedOpen((v) => !v);
        }}
        onBlur={() => setPinnedOpen(false)}
        aria-label={`Подсказка для поля ${fieldKey}`}
        className="inline-flex min-w-0 items-center gap-1 text-left focus:outline-none"
      >
        {children}
        <Info
          className={`h-2.5 w-2.5 shrink-0 transition ${
            isOpen ? 'text-notion-accent' : 'text-notion-muted/60 group-hover/hint:text-notion-accent'
          }`}
        />
      </button>

      {isOpen && (
        <div
          role="tooltip"
          onClick={(e) => e.stopPropagation()}
          className="absolute left-0 top-full z-40 mt-1.5 w-72 rounded-lg border border-notion-border bg-notion-elevated p-2.5 text-left shadow-lg"
        >
          <div className="mb-1 flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-1.5">
              <span className="truncate font-mono text-[11px] font-semibold text-notion-text">
                {fieldKey}
              </span>
              {requirement === 'required' && (
                <span className="rounded bg-notion-red-bg px-1 py-px text-[9px] font-semibold text-notion-red">
                  Required
                </span>
              )}
              {requirement === 'recommended' && (
                <span className="rounded bg-notion-amber-bg px-1 py-px text-[9px] font-semibold text-notion-amber">
                  Recommended
                </span>
              )}
            </div>
            {rangeText && (
              <span className="shrink-0 font-mono text-[9px] text-notion-muted">{rangeText}</span>
            )}
          </div>

          <p className="text-[11px] leading-snug text-notion-secondary">{hint.description}</p>

          {hint.format && (
            <div className="mt-1.5 text-[10px] text-notion-secondary">
              <span className="font-semibold text-notion-text">Формат:</span> {hint.format}
            </div>
          )}

          {hint.example && (
            <div className="mt-1 flex items-center gap-1.5 text-[10px] text-notion-secondary">
              <span className="shrink-0 font-semibold text-notion-text">Пример:</span>
              <code className="truncate rounded bg-notion-subtle px-1.5 py-0.5 font-mono text-[10px] text-notion-purple">
                {hint.example}
              </code>
            </div>
          )}

          {hint.seoNote && (
            <div className="mt-1.5 rounded border border-notion-blue-border bg-notion-blue-bg px-2 py-1 text-[10px] leading-snug text-notion-blue">
              <span className="font-semibold">SEO:</span> {hint.seoNote}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
