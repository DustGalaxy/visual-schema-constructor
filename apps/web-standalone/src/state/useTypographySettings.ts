import { useCallback, useEffect, useState } from 'react';

export interface TypographySettings {
  uiFontSize: number;
  codeFontSize: number;
}

export const DEFAULT_UI_FONT_SIZE = 14;
export const DEFAULT_CODE_FONT_SIZE = 12;

export const UI_FONT_MIN = 12;
export const UI_FONT_MAX = 18;
export const CODE_FONT_MIN = 10;
export const CODE_FONT_MAX = 20;

const STORAGE_KEY = 'aso_typography_v1';

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, Math.round(value)));
}

function loadSettings(): TypographySettings {
  if (typeof localStorage === 'undefined') {
    return { uiFontSize: DEFAULT_UI_FONT_SIZE, codeFontSize: DEFAULT_CODE_FONT_SIZE };
  }
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      return { uiFontSize: DEFAULT_UI_FONT_SIZE, codeFontSize: DEFAULT_CODE_FONT_SIZE };
    }
    const parsed = JSON.parse(raw) as Partial<TypographySettings>;
    return {
      uiFontSize:
        typeof parsed.uiFontSize === 'number' && Number.isFinite(parsed.uiFontSize)
          ? clamp(parsed.uiFontSize, UI_FONT_MIN, UI_FONT_MAX)
          : DEFAULT_UI_FONT_SIZE,
      codeFontSize:
        typeof parsed.codeFontSize === 'number' && Number.isFinite(parsed.codeFontSize)
          ? clamp(parsed.codeFontSize, CODE_FONT_MIN, CODE_FONT_MAX)
          : DEFAULT_CODE_FONT_SIZE,
    };
  } catch {
    return { uiFontSize: DEFAULT_UI_FONT_SIZE, codeFontSize: DEFAULT_CODE_FONT_SIZE };
  }
}

function saveSettings(settings: TypographySettings): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // ignore storage errors
  }
}

export function useTypographySettings() {
  const [settings, setSettings] = useState<TypographySettings>(() => loadSettings());

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const root = document.documentElement;
    root.style.fontSize = `${(settings.uiFontSize / DEFAULT_UI_FONT_SIZE) * 16}px`;
    root.style.setProperty('--code-font-size', `${settings.codeFontSize}px`);
  }, [settings]);

  const setUiFontSize = useCallback((next: number) => {
    setSettings((prev) => {
      const updated = { ...prev, uiFontSize: clamp(next, UI_FONT_MIN, UI_FONT_MAX) };
      saveSettings(updated);
      return updated;
    });
  }, []);

  const setCodeFontSize = useCallback((next: number) => {
    setSettings((prev) => {
      const updated = { ...prev, codeFontSize: clamp(next, CODE_FONT_MIN, CODE_FONT_MAX) };
      saveSettings(updated);
      return updated;
    });
  }, []);

  const resetTypography = useCallback(() => {
    const defaults = {
      uiFontSize: DEFAULT_UI_FONT_SIZE,
      codeFontSize: DEFAULT_CODE_FONT_SIZE,
    };
    saveSettings(defaults);
    setSettings(defaults);
  }, []);

  return {
    uiFontSize: settings.uiFontSize,
    codeFontSize: settings.codeFontSize,
    setUiFontSize,
    setCodeFontSize,
    resetTypography,
  };
}
