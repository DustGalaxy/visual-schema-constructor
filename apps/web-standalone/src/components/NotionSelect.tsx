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
  className = '',
  buttonClassName = '',
}: NotionSelectProps) {
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState<number>(-1);
  const [menuStyle, setMenuStyle] = useState<{
    top?: number;
    bottom?: number;
    left: number;
    minWidth: number;
    maxWidth: number;
  } | null>(null);

  const selectedOption = options.find((opt) => opt.value === value);
  const selectedIndex = options.findIndex((opt) => opt.value === value);

  const updatePosition = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const gap = 4;
    const viewportW = window.innerWidth;
    const viewportH = window.innerHeight;
    const desiredMin = Math.max(rect.width, menuMinWidth ?? 0);
    const maxWidth = Math.min(360, viewportW - 16);
    const effectiveMin = Math.min(desiredMin, maxWidth);

    let left = align === 'right' ? rect.right - effectiveMin : rect.left;
    if (left + effectiveMin > viewportW - 8) {
      left = Math.max(8, viewportW - effectiveMin - 8);
    }
    if (left < 8) left = 8;

    const spaceBelow = viewportH - rect.bottom - gap - 8;
    const spaceAbove = rect.top - gap - 8;
    const openUp = spaceBelow < 180 && spaceAbove > spaceBelow;

    if (openUp) {
      setMenuStyle({
        bottom: viewportH - rect.top + gap,
        left,
        minWidth: effectiveMin,
        maxWidth,
      });
    } else {
      setMenuStyle({
        top: rect.bottom + gap,
        left,
        minWidth: effectiveMin,
        maxWidth,
      });
    }
  }, [align, menuMinWidth]);

  useLayoutEffect(() => {
    if (!open) return;
    updatePosition();
    setActiveIndex(selectedIndex >= 0 ? selectedIndex : 0);
  }, [open, selectedIndex, updatePosition]);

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
    const onScrollOrResize = (event: Event) => {
      if (menuRef.current?.contains(event.target as Node)) return;
      setOpen(false);
    };

    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKeyDown);
    window.addEventListener('resize', onScrollOrResize);
    window.addEventListener('scroll', onScrollOrResize, true);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('resize', onScrollOrResize);
      window.removeEventListener('scroll', onScrollOrResize, true);
    };
  }, [open]);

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
        setActiveIndex((prev) => Math.min(options.length - 1, prev + 1));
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
      } else if (activeIndex >= 0 && options[activeIndex]) {
        commitValue(options[activeIndex].value);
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
            }}
            onClick={(e) => {
              if (stopPropagation) e.stopPropagation();
            }}
            className="z-50 max-h-64 overflow-y-auto rounded-lg border border-notion-border-strong bg-notion-elevated p-1 shadow-xl"
          >
            {options.map((opt, idx) => {
              const isSelected = opt.value === value;
              const isActive = idx === activeIndex;
              return (
                <div key={`${opt.value}-${idx}`}>
                  {opt.dividerBefore && <div className="my-1 border-t border-notion-border" />}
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
            })}
          </div>,
          document.body,
        )}
    </div>
  );
}
