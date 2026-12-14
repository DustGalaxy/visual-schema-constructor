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
            isOpen ? 'text-indigo-300' : 'text-slate-600 group-hover/hint:text-indigo-300'
          }`}
        />
      </button>

      {isOpen && (
        <div
          role="tooltip"
          onClick={(e) => e.stopPropagation()}
          className="absolute left-0 top-full z-40 mt-1.5 w-72 rounded-lg border border-slate-700 bg-slate-900/95 p-2.5 text-left shadow-2xl backdrop-blur-sm"
        >
          <div className="mb-1 flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-1.5">
              <span className="truncate font-mono text-[11px] font-semibold text-slate-100">
                {fieldKey}
              </span>
              {requirement === 'required' && (
                <span className="rounded bg-rose-500/20 px-1 py-px text-[9px] font-semibold text-rose-300">
                  Required
                </span>
              )}
              {requirement === 'recommended' && (
                <span className="rounded bg-amber-500/20 px-1 py-px text-[9px] font-semibold text-amber-300">
                  Recommended
                </span>
              )}
            </div>
            {rangeText && (
              <span className="shrink-0 font-mono text-[9px] text-slate-400">{rangeText}</span>
            )}
          </div>

          <p className="text-[11px] leading-snug text-slate-200">{hint.description}</p>

          {hint.format && (
            <div className="mt-1.5 text-[10px] text-slate-400">
              <span className="font-semibold text-slate-300">Формат:</span> {hint.format}
            </div>
          )}

          {hint.example && (
            <div className="mt-1 flex items-center gap-1.5 text-[10px] text-slate-400">
              <span className="shrink-0 font-semibold text-slate-300">Пример:</span>
              <code className="truncate rounded bg-slate-950 px-1.5 py-0.5 font-mono text-[10px] text-indigo-300">
                {hint.example}
              </code>
            </div>
          )}

          {hint.seoNote && (
            <div className="mt-1.5 rounded border border-indigo-500/25 bg-indigo-500/10 px-2 py-1 text-[10px] leading-snug text-indigo-200">
              <span className="font-semibold">SEO:</span> {hint.seoNote}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
