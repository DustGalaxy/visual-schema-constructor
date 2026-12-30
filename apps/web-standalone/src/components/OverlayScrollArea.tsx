import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type RefObject,
} from 'react';

interface OverlayScrollAreaProps {
  children: ReactNode;
  className?: string;
  contentClassName?: string;
  style?: CSSProperties;
  viewportRef?: RefObject<HTMLDivElement | null>;
}

const MIN_THUMB_HEIGHT = 28;
const SCROLL_HIDE_DELAY_MS = 900;

export function OverlayScrollArea({
  children,
  className = '',
  contentClassName = '',
  style,
  viewportRef,
}: OverlayScrollAreaProps) {
  const internalViewportRef = useRef<HTMLDivElement>(null);
  const resolvedViewportRef = viewportRef ?? internalViewportRef;
  const contentRef = useRef<HTMLDivElement>(null);
  const hideTimerRef = useRef<number | null>(null);

  const [thumbHeight, setThumbHeight] = useState(0);
  const [thumbTop, setThumbTop] = useState(0);
  const [hasOverflow, setHasOverflow] = useState(false);
  const [scrolling, setScrolling] = useState(false);
  const [dragging, setDragging] = useState(false);

  const dragStateRef = useRef<{
    startY: number;
    startScrollTop: number;
    scrollableRange: number;
    trackRange: number;
  } | null>(null);

  const recompute = useCallback(() => {
    const vp = resolvedViewportRef.current;
    if (!vp) return;
    const { scrollTop, scrollHeight, clientHeight } = vp;
    if (scrollHeight <= clientHeight + 1) {
      setHasOverflow(false);
      setThumbHeight(0);
      setThumbTop(0);
      return;
    }
    const trackHeight = Math.max(0, clientHeight - 6);
    const nextThumbH = Math.max(MIN_THUMB_HEIGHT, (clientHeight / scrollHeight) * trackHeight);
    const maxThumbTop = Math.max(0, trackHeight - nextThumbH);
    const maxScrollTop = Math.max(1, scrollHeight - clientHeight);
    const ratio = Math.min(1, Math.max(0, scrollTop / maxScrollTop));

    setHasOverflow(true);
    setThumbHeight(nextThumbH);
    setThumbTop(ratio * maxThumbTop);
  }, [resolvedViewportRef]);

  useEffect(() => {
    const vp = resolvedViewportRef.current;
    const content = contentRef.current;
    if (!vp) return;

    recompute();

    const onScroll = () => {
      recompute();
      setScrolling(true);
      if (hideTimerRef.current !== null) {
        window.clearTimeout(hideTimerRef.current);
      }
      hideTimerRef.current = window.setTimeout(() => {
        setScrolling(false);
        hideTimerRef.current = null;
      }, SCROLL_HIDE_DELAY_MS);
    };

    vp.addEventListener('scroll', onScroll, { passive: true });
    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(recompute);
      ro.observe(vp);
      if (content) ro.observe(content);
    }

    return () => {
      vp.removeEventListener('scroll', onScroll);
      ro?.disconnect();
      if (hideTimerRef.current !== null) {
        window.clearTimeout(hideTimerRef.current);
        hideTimerRef.current = null;
      }
    };
  }, [resolvedViewportRef, recompute]);

  const handleThumbPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    const vp = resolvedViewportRef.current;
    if (!vp) return;
    event.preventDefault();
    event.stopPropagation();

    const trackHeight = Math.max(0, vp.clientHeight - 6);
    const trackRange = Math.max(1, trackHeight - thumbHeight);
    const scrollableRange = Math.max(1, vp.scrollHeight - vp.clientHeight);

    dragStateRef.current = {
      startY: event.clientY,
      startScrollTop: vp.scrollTop,
      scrollableRange,
      trackRange,
    };
    setDragging(true);
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const handleThumbPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragStateRef.current;
    const vp = resolvedViewportRef.current;
    if (!drag || !vp) return;
    const dy = event.clientY - drag.startY;
    vp.scrollTop = drag.startScrollTop + (dy / drag.trackRange) * drag.scrollableRange;
  };

  const handleThumbPointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!dragStateRef.current) return;
    dragStateRef.current = null;
    setDragging(false);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  const isVisible = scrolling || dragging;

  return (
    <div style={style} className={`group/scroll relative min-h-0 overflow-hidden ${className}`}>
      <div
        ref={resolvedViewportRef}
        className="scrollbar-none h-full w-full overflow-y-auto overflow-x-hidden"
      >
        <div ref={contentRef} className={contentClassName}>
          {children}
        </div>
      </div>

      {hasOverflow && (
        <div
          aria-hidden="true"
          className={`pointer-events-none absolute bottom-[3px] right-[2px] top-[3px] z-20 w-[7px] transition-opacity duration-150 ${
            isVisible ? 'opacity-100' : 'opacity-0 group-hover/scroll:opacity-100'
          }`}
        >
          <div
            onPointerDown={handleThumbPointerDown}
            onPointerMove={handleThumbPointerMove}
            onPointerUp={handleThumbPointerUp}
            onPointerCancel={handleThumbPointerUp}
            style={{
              height: `${thumbHeight}px`,
              transform: `translateY(${thumbTop}px)`,
            }}
            className={`pointer-events-auto w-full rounded-full transition-colors ${
              dragging
                ? 'bg-[var(--scrollbar-thumb-hover)]'
                : 'bg-[var(--scrollbar-thumb)] hover:bg-[var(--scrollbar-thumb-hover)]'
            }`}
          />
        </div>
      )}
    </div>
  );
}
