import { Info } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { getFieldHint } from '../domain/fieldHints';

interface FieldHintTooltipProps {
  fieldKey: string;
  schemaType?: string;
  requirement?: 'required' | 'recommended' | 'optional';
  ranges?: string[];
  children: ReactNode;
}

const HOVER_CLOSE_DELAY_MS = 150;

export function FieldHintTooltip({
  fieldKey,
  schemaType,
  requirement,
  ranges,
  children,
}: FieldHintTooltipProps) {
  const [hoverOpen, setHoverOpen] = useState(false);
  const [pinnedOpen, setPinnedOpen] = useState(false);
  const closeTimerRef = useRef<number | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [tooltipStyle, setTooltipStyle] = useState<{
    top: number;
    left: number;
    width: number;
  } | null>(null);

  const cancelCloseTimer = () => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  };

  const handleMouseEnter = () => {
    cancelCloseTimer();
    setHoverOpen(true);
  };

  const handleMouseLeave = () => {
    cancelCloseTimer();
    closeTimerRef.current = window.setTimeout(() => {
      setHoverOpen(false);
      closeTimerRef.current = null;
    }, HOVER_CLOSE_DELAY_MS);
  };

  useEffect(() => cancelCloseTimer, []);

  const isOpen = hoverOpen || pinnedOpen;

  const updateTooltipPosition = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const viewportW = window.innerWidth;
    const width = Math.min(288, Math.max(180, viewportW - 16));
    const left = Math.max(8, Math.min(rect.left, viewportW - width - 8));
    const top = Math.max(8, rect.bottom + 6);
    setTooltipStyle({ top, left, width });
  }, []);

  useLayoutEffect(() => {
    if (isOpen) {
      updateTooltipPosition();
    }
  }, [isOpen, updateTooltipPosition]);

  useEffect(() => {
    if (!isOpen) return;
    window.addEventListener('resize', updateTooltipPosition);
    return () => window.removeEventListener('resize', updateTooltipPosition);
  }, [isOpen, updateTooltipPosition]);
  const hint = getFieldHint(fieldKey, schemaType, ranges);
  const rangeText = ranges && ranges.length > 0 ? ranges.join(' | ') : undefined;

  return (
    <div
      className="group/hint relative inline-flex min-w-0 items-center gap-1"
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
    >
      <button
        ref={triggerRef}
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

      {isOpen &&
        tooltipStyle &&
        createPortal(
          <div
            style={{
              position: 'fixed',
              top: tooltipStyle.top,
              left: tooltipStyle.left,
              width: tooltipStyle.width,
            }}
            className="z-50"
            onMouseEnter={handleMouseEnter}
            onMouseLeave={handleMouseLeave}
            onClick={(e) => e.stopPropagation()}
          >
            <div
              role="tooltip"
              className="w-full rounded-lg border border-notion-border bg-notion-elevated p-2.5 text-left shadow-lg"
            >
            <div className="mb-1 flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-1.5">
                <span className="truncate font-mono text-[0.6875rem] font-semibold text-notion-text">
                  {fieldKey}
                </span>
                {requirement === 'required' && (
                  <span className="rounded bg-notion-red-bg px-1 py-px text-[0.5625rem] font-semibold text-notion-red">
                    Обязательное
                  </span>
                )}
                {requirement === 'recommended' && (
                  <span className="rounded bg-notion-amber-bg px-1 py-px text-[0.5625rem] font-semibold text-notion-amber">
                    Рекомендуемое
                  </span>
                )}
              </div>
              {rangeText && (
                <span className="shrink-0 font-mono text-[0.5625rem] text-notion-muted">{rangeText}</span>
              )}
            </div>

            <p className="text-[0.6875rem] leading-snug text-notion-secondary">{hint.description}</p>

            {hint.format && (
              <div className="mt-1.5 text-[0.625rem] text-notion-secondary">
                <span className="font-semibold text-notion-text">Формат:</span> {hint.format}
              </div>
            )}

            {hint.example && (
              <div className="mt-1 flex items-center gap-1.5 text-[0.625rem] text-notion-secondary">
                <span className="shrink-0 font-semibold text-notion-text">Пример:</span>
                <code className="truncate rounded bg-notion-subtle px-1.5 py-0.5 font-mono text-[0.625rem] text-notion-purple">
                  {hint.example}
                </code>
              </div>
            )}

            {hint.seoNote && (
              <div className="mt-1.5 rounded border border-notion-blue-border bg-notion-blue-bg px-2 py-1 text-[0.625rem] leading-snug text-notion-blue">
                <span className="font-semibold">SEO:</span> {hint.seoNote}
              </div>
            )}
          </div>
        </div>,
          document.body,
        )}
    </div>
  );
}
