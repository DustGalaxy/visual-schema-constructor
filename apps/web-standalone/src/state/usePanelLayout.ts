import { useCallback, useEffect, useState, type PointerEvent as ReactPointerEvent } from 'react';

export interface PanelLayout {
  leftWidth: number;
  rightWidth: number;
  gateHeight: number;
}

export const DEFAULT_LEFT_WIDTH = 256;
export const DEFAULT_RIGHT_WIDTH = 380;
export const DEFAULT_GATE_HEIGHT = 200;

const LEFT_MIN = 200;
const LEFT_MAX = 420;
const RIGHT_MIN = 290;
const RIGHT_MAX = 680;
const CENTER_MIN = 340;
const GATE_MIN = 72;
const GATE_MAX = 520;
const COMPACT_BREAKPOINT = 960;
const SPLITTER_TOTAL_WIDTH = 12;

const STORAGE_KEY = 'aso_panel_layout_v1';

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(min, max), Math.max(min, Math.round(value)));
}

function loadLayout(): PanelLayout {
  if (typeof localStorage === 'undefined') {
    return {
      leftWidth: DEFAULT_LEFT_WIDTH,
      rightWidth: DEFAULT_RIGHT_WIDTH,
      gateHeight: DEFAULT_GATE_HEIGHT,
    };
  }
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      return {
        leftWidth: DEFAULT_LEFT_WIDTH,
        rightWidth: DEFAULT_RIGHT_WIDTH,
        gateHeight: DEFAULT_GATE_HEIGHT,
      };
    }
    const parsed = JSON.parse(raw) as Partial<PanelLayout>;
    return {
      leftWidth:
        typeof parsed.leftWidth === 'number' && Number.isFinite(parsed.leftWidth)
          ? clamp(parsed.leftWidth, LEFT_MIN, LEFT_MAX)
          : DEFAULT_LEFT_WIDTH,
      rightWidth:
        typeof parsed.rightWidth === 'number' && Number.isFinite(parsed.rightWidth)
          ? clamp(parsed.rightWidth, RIGHT_MIN, RIGHT_MAX)
          : DEFAULT_RIGHT_WIDTH,
      gateHeight:
        typeof parsed.gateHeight === 'number' && Number.isFinite(parsed.gateHeight)
          ? clamp(parsed.gateHeight, GATE_MIN, GATE_MAX)
          : DEFAULT_GATE_HEIGHT,
    };
  } catch {
    return {
      leftWidth: DEFAULT_LEFT_WIDTH,
      rightWidth: DEFAULT_RIGHT_WIDTH,
      gateHeight: DEFAULT_GATE_HEIGHT,
    };
  }
}

function saveLayout(layout: PanelLayout): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(layout));
  } catch {
    // ignore storage errors
  }
}

type DragMode = 'left' | 'right' | 'gate' | null;

export function usePanelLayout() {
  const [layout, setLayout] = useState<PanelLayout>(() => loadLayout());
  const [viewportWidth, setViewportWidth] = useState<number>(() =>
    typeof window !== 'undefined' ? window.innerWidth : 1280,
  );
  const [dragMode, setDragMode] = useState<DragMode>(null);

  useEffect(() => {
    const syncWidth = () => {
      setViewportWidth(
        Math.min(window.innerWidth, document.documentElement.clientWidth || window.innerWidth),
      );
    };
    syncWidth();
    window.addEventListener('resize', syncWidth);

    const mq = window.matchMedia?.(`(max-width: ${COMPACT_BREAKPOINT - 1}px)`);
    mq?.addEventListener?.('change', syncWidth);

    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(syncWidth);
      ro.observe(document.documentElement);
    }

    return () => {
      window.removeEventListener('resize', syncWidth);
      mq?.removeEventListener?.('change', syncWidth);
      ro?.disconnect();
    };
  }, []);

  const isCompactViewport = viewportWidth < COMPACT_BREAKPOINT;

  // Dynamically clamp both sidebars so the center editor always keeps at least CENTER_MIN px.
  const maxLeftForViewport = Math.min(
    LEFT_MAX,
    Math.max(LEFT_MIN, viewportWidth - RIGHT_MIN - CENTER_MIN - SPLITTER_TOTAL_WIDTH),
  );
  const effectiveLeftWidth = isCompactViewport
    ? Math.min(300, Math.max(240, Math.round(viewportWidth * 0.82)))
    : clamp(layout.leftWidth, LEFT_MIN, maxLeftForViewport);

  const maxRightForViewport = Math.min(
    RIGHT_MAX,
    Math.max(RIGHT_MIN, viewportWidth - effectiveLeftWidth - CENTER_MIN - SPLITTER_TOTAL_WIDTH),
  );
  const effectiveRightWidth = isCompactViewport
    ? Math.min(400, Math.max(290, Math.round(viewportWidth * 0.88)))
    : clamp(layout.rightWidth, RIGHT_MIN, maxRightForViewport);

  const startDrag = useCallback(
    (mode: Exclude<DragMode, null>) => (event: ReactPointerEvent) => {
      event.preventDefault();
      const startX = event.clientX;
      const startY = event.clientY;
      const startLeft = effectiveLeftWidth;
      const startRight = effectiveRightWidth;
      const startGate = layout.gateHeight;
      setDragMode(mode);

      const onMove = (e: PointerEvent) => {
        setLayout((prev) => {
          let next = prev;
          if (mode === 'left') {
            const dx = e.clientX - startX;
            next = { ...prev, leftWidth: clamp(startLeft + dx, LEFT_MIN, maxLeftForViewport) };
          } else if (mode === 'right') {
            const dx = startX - e.clientX;
            next = { ...prev, rightWidth: clamp(startRight + dx, RIGHT_MIN, maxRightForViewport) };
          } else if (mode === 'gate') {
            const dy = startY - e.clientY;
            const maxGate = Math.min(GATE_MAX, Math.max(GATE_MIN, window.innerHeight - 220));
            next = { ...prev, gateHeight: clamp(startGate + dy, GATE_MIN, maxGate) };
          }
          saveLayout(next);
          return next;
        });
      };

      const onUp = () => {
        setDragMode(null);
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onUp);
      };

      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onUp);
    },
    [effectiveLeftWidth, effectiveRightWidth, layout.gateHeight, maxLeftForViewport, maxRightForViewport],
  );

  const resetLeftWidth = useCallback(() => {
    setLayout((prev) => {
      const next = { ...prev, leftWidth: DEFAULT_LEFT_WIDTH };
      saveLayout(next);
      return next;
    });
  }, []);

  const resetRightWidth = useCallback(() => {
    setLayout((prev) => {
      const next = { ...prev, rightWidth: DEFAULT_RIGHT_WIDTH };
      saveLayout(next);
      return next;
    });
  }, []);

  const resetGateHeight = useCallback(() => {
    setLayout((prev) => {
      const next = { ...prev, gateHeight: DEFAULT_GATE_HEIGHT };
      saveLayout(next);
      return next;
    });
  }, []);

  return {
    isCompactViewport,
    leftWidth: effectiveLeftWidth,
    rightWidth: effectiveRightWidth,
    gateHeight: layout.gateHeight,
    dragMode,
    startDragLeft: startDrag('left'),
    startDragRight: startDrag('right'),
    startDragGate: startDrag('gate'),
    resetLeftWidth,
    resetRightWidth,
    resetGateHeight,
  };
}
