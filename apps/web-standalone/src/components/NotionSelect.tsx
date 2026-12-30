import { Check, ChevronDown } from 'lucide-react';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
} from 'react';
import { createPortal } from 'react-dom';

export interface NotionSelectOption {
  value: string;
  label: string;
  accent?: 'default' | 'green';
  dividerBefore?: boolean;
}

interface NotionSelectProps {
  value: string;
  options: NotionSelectOption[];
  onChange: (value: string) => void;
  placeholder?: string;
  ariaLabel?: string;
  title?: string;
  size?: 'xs' | 'sm' | 'md';
  align?: 'left' | 'right';
  menuMinWidth?: number;
  stopPropagation?: boolean;
  searchable?: boolean;
  searchPlaceholder?: string;
  className?: string;
  buttonClassName?: string;
}

const SIZE_CLASSES: Record<NonNullable<NotionSelectProps['size']>, string> = {
  xs: 'h-5 px-1.5 text-[0.625rem] gap-1',
  sm: 'h-6 px-2 text-xs gap-1.5',
  md: 'h-7 px-2 text-xs gap-1.5',
};

export function NotionSelect({
  value,
  options,
  onChange,
  placeholder = 'Выберите...',
  ariaLabel,
  title,
  size = 'sm',
  align = 'left',
  menuMinWidth,
  stopPropagation = false,
  searchable = false,
  searchPlaceholder = 'Поиск...',
  className = '',
  buttonClassName = '',
}: NotionSelectProps) {
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState<number>(-1);
  const [menuStyle, setMenuStyle] = useState<{
    top?: number;
    bottom?: number;
    left: number;
    minWidth: number;
    maxWidth: number;
    maxHeight: number;
  } | null>(null);

  const selectedOption = options.find((opt) => opt.value === value);
  const normalizedQuery = searchable ? query.trim().toLowerCase() : '';
  const visibleOptions = normalizedQuery
    ? options.filter(
        (opt) =>
          opt.label.toLowerCase().includes(normalizedQuery) ||
          opt.value.toLowerCase().includes(normalizedQuery),
      )
    : options;
  const selectedIndex = visibleOptions.findIndex((opt) => opt.value === value);

  const updatePosition = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const gap = 4;
    const viewportW = window.innerWidth;
    const viewportH = window.innerHeight;
    const desiredMin = Math.max(rect.width, menuMinWidth ?? 0);
    const maxWidth = Math.max(160, Math.min(360, viewportW - 16));
    const effectiveMin = Math.min(desiredMin, maxWidth);
    const renderedW = Math.min(
      Math.max(effectiveMin, menuRef.current?.offsetWidth ?? 0),
      maxWidth,
    );

    let left = align === 'right' ? rect.right - renderedW : rect.left;
    if (left + renderedW > viewportW - 8) {
      left = Math.max(8, viewportW - renderedW - 8);
    }
    if (left < 8) left = 8;

    const spaceBelow = viewportH - rect.bottom - gap - 8;
    const spaceAbove = rect.top - gap - 8;
    const openUp = spaceBelow < 180 && spaceAbove > spaceBelow;
    const maxHeight = Math.max(120, Math.min(260, openUp ? spaceAbove : spaceBelow));

    if (openUp) {
      setMenuStyle({
        bottom: viewportH - rect.top + gap,
        left,
        minWidth: effectiveMin,
        maxWidth,
        maxHeight,
      });
    } else {
      setMenuStyle({
        top: rect.bottom + gap,
        left,
        minWidth: effectiveMin,
        maxWidth,
        maxHeight,
      });
    }
  }, [align, menuMinWidth]);

  useLayoutEffect(() => {
    if (!open) {
      setQuery('');
      return;
    }
    updatePosition();
    const rafId = window.requestAnimationFrame(() => updatePosition());
    setActiveIndex(selectedIndex >= 0 ? selectedIndex : 0);
    if (searchable) {
      window.setTimeout(() => searchInputRef.current?.focus(), 0);
    }
    return () => window.cancelAnimationFrame(rafId);
  }, [open, selectedIndex, searchable, updatePosition]);

  useEffect(() => {
    if (!open) return;
    const onDocClick = (event: MouseEvent) => {
      const target = event.target as Node;
      if (triggerRef.current?.contains(target)) return;
      if (menuRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    const onScroll = (event: Event) => {
      if (menuRef.current?.contains(event.target as Node)) return;
      setOpen(false);
    };
    const onResize = () => {
      updatePosition();
    };

    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKeyDown);
    window.addEventListener('resize', onResize);
    window.addEventListener('scroll', onScroll, true);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('resize', onResize);
      window.removeEventListener('scroll', onScroll, true);
    };
  }, [open, updatePosition]);

  const commitValue = (nextValue: string) => {
    setOpen(false);
    onChange(nextValue);
    triggerRef.current?.focus();
  };

  const handleTriggerClick = (event: ReactMouseEvent<HTMLButtonElement>) => {
    if (stopPropagation) event.stopPropagation();
    setOpen((prev) => !prev);
  };

  const handleTriggerKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      if (!open) {
        setOpen(true);
      } else {
        setActiveIndex((prev) => Math.min(visibleOptions.length - 1, prev + 1));
      }
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      if (!open) {
        setOpen(true);
      } else {
        setActiveIndex((prev) => Math.max(0, prev - 1));
      }
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      if (!open) {
        setOpen(true);
      } else if (activeIndex >= 0 && visibleOptions[activeIndex]) {
        commitValue(visibleOptions[activeIndex].value);
      }
    }
  };

  return (
    <div className={`inline-block min-w-0 ${className}`}>
      <button
        ref={triggerRef}
        type="button"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel}
        title={title ?? selectedOption?.label ?? placeholder}
        onClick={handleTriggerClick}
        onKeyDown={handleTriggerKeyDown}
        className={`inline-flex w-full min-w-0 items-center justify-between rounded-[5px] border border-notion-border-strong bg-notion-subtle font-medium text-notion-text transition hover:bg-notion-hover focus:border-notion-accent focus:outline-none ${SIZE_CLASSES[size]} ${buttonClassName}`}
      >
        <span className="truncate">{selectedOption ? selectedOption.label : placeholder}</span>
        <ChevronDown
          className={`h-3 w-3 shrink-0 text-notion-muted transition-transform ${
            open ? 'rotate-180 text-notion-text' : ''
          }`}
        />
      </button>

      {open &&
        menuStyle &&
        createPortal(
          <div
            ref={menuRef}
            role="listbox"
            style={{
              position: 'fixed',
              top: menuStyle.top,
              bottom: menuStyle.bottom,
              left: menuStyle.left,
              minWidth: menuStyle.minWidth,
              maxWidth: menuStyle.maxWidth,
              maxHeight: menuStyle.maxHeight,
            }}
            onClick={(e) => {
              if (stopPropagation) e.stopPropagation();
            }}
            className="z-50 flex flex-col overflow-hidden rounded-lg border border-notion-border-strong bg-notion-elevated p-1 shadow-xl"
          >
            {searchable && (
              <div className="mb-1 shrink-0 border-b border-notion-border pb-1">
                <input
                  ref={searchInputRef}
                  type="text"
                  value={query}
                  onChange={(e) => {
                    setQuery(e.target.value);
                    setActiveIndex(0);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'ArrowDown') {
                      e.preventDefault();
                      setActiveIndex((prev) => Math.min(visibleOptions.length - 1, prev + 1));
                    } else if (e.key === 'ArrowUp') {
                      e.preventDefault();
                      setActiveIndex((prev) => Math.max(0, prev - 1));
                    } else if (e.key === 'Enter' && visibleOptions[activeIndex]) {
                      e.preventDefault();
                      commitValue(visibleOptions[activeIndex].value);
                    }
                  }}
                  placeholder={searchPlaceholder}
                  className="w-full rounded-[4px] border border-notion-border bg-notion-bg px-2 py-1 text-xs text-notion-text placeholder:text-notion-muted focus:border-notion-accent focus:outline-none"
                />
              </div>
            )}
            <div className="overflow-y-auto">
              {visibleOptions.length === 0 ? (
                <div className="px-2.5 py-2 text-center text-xs text-notion-muted">
                  Ничего не найдено
                </div>
              ) : (
                visibleOptions.slice(0, searchable ? 120 : visibleOptions.length).map((opt, idx) => {
                  const isSelected = opt.value === value;
                  const isActive = idx === activeIndex;
                  return (
                    <div key={`${opt.value}-${idx}`}>
                      {!normalizedQuery && opt.dividerBefore && (
                        <div className="my-1 border-t border-notion-border" />
                      )}
                      <button
                        type="button"
                        role="option"
                        aria-selected={isSelected}
                        onMouseEnter={() => setActiveIndex(idx)}
                        onClick={(e) => {
                          if (stopPropagation) e.stopPropagation();
                          commitValue(opt.value);
                        }}
                        className={`flex w-full items-center justify-between gap-2 rounded-[5px] px-2.5 py-1.5 text-left text-xs transition ${
                          opt.accent === 'green'
                            ? 'font-medium text-notion-green hover:bg-notion-green-bg'
                            : isSelected || isActive
                              ? 'bg-notion-hover text-notion-text'
                              : 'text-notion-text hover:bg-notion-hover'
                        }`}
                      >
                        <span className="truncate">{opt.label}</span>
                        {isSelected && <Check className="h-3.5 w-3.5 shrink-0 text-notion-accent" />}
                      </button>
                    </div>
                  );
                })
              )}
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
}
