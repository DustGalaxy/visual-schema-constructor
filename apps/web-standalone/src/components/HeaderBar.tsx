import {
  Check,
  ChevronDown,
  Copy,
  Download,
  FileCode2,
  FolderOpen,
  FolderPlus,
  HelpCircle,
  Loader2,
  Minus,
  Moon,
  Plus,
  Rocket,
  RotateCcw,
  Save,
  ShieldAlert,
  Sun,
  Trash2,
  Upload,
} from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { LocalProjectRecord, SiteMode } from '../domain/localProject';
import type { CompileOutcome } from '../domain/types';
import { NotionSelect } from './NotionSelect';

interface HeaderBarProps {
  ready: boolean;
  projects: LocalProjectRecord[];
  activeProjectId: string | null;
  baseHost: string;
  compileOutcome: CompileOutcome | null;
  copied: boolean;
  colorScheme: 'light' | 'dark';
  siteMode: SiteMode;
  uiFontSize: number;
  codeFontSize: number;
  onChangeSiteMode: (mode: SiteMode) => void;
  onChangeUiFontSize: (next: number) => void;
  onChangeCodeFontSize: (next: number) => void;
  onResetTypography: () => void;
  onToggleTheme: () => void;
  onSelectProject: (projectId: string) => void;
  onOpenNewProject: () => void;
  onOpenProjectFile: (file: File) => void;
  onSaveProjectFile: () => void;
  onDeleteActiveProject: () => void;
  onOpenImport: () => void;
  onOpenGuide: () => void;
  onPublishLocal: () => void;
  onCopyScript: () => void;
  onDownloadHtml: () => void;
  onOpenDiagnostics?: () => void;
}

export function HeaderBar({
  ready,
  projects,
  activeProjectId,
  baseHost,
  compileOutcome,
  copied,
  colorScheme,
  siteMode,
  uiFontSize,
  codeFontSize,
  onChangeSiteMode,
  onChangeUiFontSize,
  onChangeCodeFontSize,
  onResetTypography,
  onToggleTheme,
  onSelectProject,
  onOpenNewProject,
  onOpenProjectFile,
  onSaveProjectFile,
  onDeleteActiveProject,
  onOpenImport,
  onOpenGuide,
  onPublishLocal,
  onCopyScript,
  onDownloadHtml,
  onOpenDiagnostics,
}: HeaderBarProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const fileMenuRef = useRef<HTMLDivElement>(null);
  const fileTriggerRef = useRef<HTMLButtonElement>(null);
  const fontMenuRef = useRef<HTMLDivElement>(null);
  const fontTriggerRef = useRef<HTMLButtonElement>(null);

  const [fileMenuOpen, setFileMenuOpen] = useState(false);
  const [fontMenuOpen, setFontMenuOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [fileMenuStyle, setFileMenuStyle] = useState<{
    top: number;
    left: number;
    width: number;
    maxHeight: number;
  } | null>(null);
  const [fontMenuStyle, setFontMenuStyle] = useState<{
    top: number;
    left: number;
    width: number;
    maxHeight: number;
  } | null>(null);

  const computePopoverStyle = useCallback((trigger: HTMLButtonElement | null, desiredWidth: number) => {
    if (!trigger) return null;
    const rect = trigger.getBoundingClientRect();
    const viewportW = window.innerWidth;
    const viewportH = window.innerHeight;
    const width = Math.min(desiredWidth, Math.max(160, viewportW - 16));
    const left = Math.max(8, Math.min(rect.right - width, viewportW - width - 8));
    const top = Math.max(8, rect.bottom + 4);
    const maxHeight = Math.max(160, viewportH - top - 12);
    return { top, left, width, maxHeight };
  }, []);

  useLayoutEffect(() => {
    if (fileMenuOpen) {
      setFileMenuStyle(computePopoverStyle(fileTriggerRef.current, 224));
    }
  }, [fileMenuOpen, computePopoverStyle]);

  useLayoutEffect(() => {
    if (fontMenuOpen) {
      setFontMenuStyle(computePopoverStyle(fontTriggerRef.current, 256));
    }
  }, [fontMenuOpen, computePopoverStyle]);

  const canExport = compileOutcome?.status === 'emitted';
  const isBlocked = compileOutcome?.status === 'blocked';
  const blockingErrorCount =
    compileOutcome?.diagnostics.filter((d) => d.severity === 'error').length ?? 0;
  const isDark = colorScheme === 'dark';
  const activeProjectName =
    projects.find((p) => p.id === activeProjectId)?.name ?? (baseHost || 'проект');

  useEffect(() => {
    if (!fileMenuOpen) setConfirmDelete(false);
  }, [fileMenuOpen]);

  useEffect(() => {
    if (!fileMenuOpen && !fontMenuOpen) return;
    const onDocClick = (event: MouseEvent) => {
      const target = event.target as Node;
      if (fileMenuOpen && fileMenuRef.current && !fileMenuRef.current.contains(target)) {
        setFileMenuOpen(false);
      }
      if (fontMenuOpen && fontMenuRef.current && !fontMenuRef.current.contains(target)) {
        setFontMenuOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setFileMenuOpen(false);
        setFontMenuOpen(false);
      }
    };
    const onResize = () => {
      if (fileMenuOpen) {
        setFileMenuStyle(computePopoverStyle(fileTriggerRef.current, 224));
      }
      if (fontMenuOpen) {
        setFontMenuStyle(computePopoverStyle(fontTriggerRef.current, 256));
      }
    };
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKeyDown);
    window.addEventListener('resize', onResize);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('resize', onResize);
    };
  }, [fileMenuOpen, fontMenuOpen, computePopoverStyle]);

  return (
    <header className="flex min-h-[46px] flex-wrap items-center justify-between gap-2 border-b border-notion-border bg-notion-bg px-3.5 py-1.5">
      <input
        ref={fileInputRef}
        type="file"
        accept=".json,application/json"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) onOpenProjectFile(file);
          e.target.value = '';
        }}
      />

      {/* Brand + Project Switcher */}
      <div className="flex min-w-0 items-center gap-2">
        <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-notion-border bg-notion-subtle text-notion-text">
          <FileCode2 className="h-3.5 w-3.5" />
        </div>
        <h1
          title="Visual Schema Constructor (VSC)"
          className="hidden truncate text-[0.84375rem] font-semibold tracking-tight text-notion-text sm:block"
        >
          <span className="xl:hidden">VSC</span>
          <span className="hidden xl:inline">Visual Schema Constructor</span>
        </h1>

        {!ready && (
          <span className="inline-flex items-center gap-1 rounded bg-notion-amber-bg px-1.5 py-0.5 text-[0.65625rem] font-medium text-notion-amber">
            <Loader2 className="h-3 w-3 animate-spin" />
            Загрузка...
          </span>
        )}

        <span className="hidden h-4 w-px bg-notion-border sm:inline-block" />

        <NotionSelect
          ariaLabel="Активный проект"
          size="md"
          value={activeProjectId ?? '__draft__'}
          menuMinWidth={240}
          className="max-w-[230px]"
          options={
            projects.length === 0
              ? [{ value: '__draft__', label: `Черновик (${baseHost || 'local'})` }]
              : projects.map((p) => ({
                  value: p.id,
                  label: `${p.name} (${p.allowed_host})`,
                }))
          }
          onChange={(nextVal) => {
            if (nextVal !== '__draft__') {
              onSelectProject(nextVal);
            }
          }}
        />
      </div>

      {/* Right Actions */}
      <div className="flex flex-wrap items-center gap-1">
        {/* File Dropdown */}
        <div ref={fileMenuRef} className="relative">
          <button
            ref={fileTriggerRef}
            type="button"
            onClick={() => {
              setFontMenuOpen(false);
              setFileMenuOpen((v) => !v);
            }}
            className={`inline-flex h-7 items-center gap-1 rounded-[5px] px-2 text-xs font-medium transition ${
              fileMenuOpen
                ? 'bg-notion-active text-notion-text'
                : 'text-notion-secondary hover:bg-notion-hover hover:text-notion-text'
            }`}
          >
            Файл
            <ChevronDown className="h-3 w-3" />
          </button>

          {fileMenuOpen && fileMenuStyle && (
            <div
              style={{
                position: 'fixed',
                top: fileMenuStyle.top,
                left: fileMenuStyle.left,
                width: fileMenuStyle.width,
                maxHeight: fileMenuStyle.maxHeight,
                overflowY: 'auto',
              }}
              className="z-50 rounded-lg border border-notion-border-strong bg-notion-elevated p-1 shadow-xl"
            >
              <button
                type="button"
                onClick={() => {
                  setFileMenuOpen(false);
                  onOpenNewProject();
                }}
                className="flex w-full items-center gap-2 rounded-[5px] px-2.5 py-1.5 text-left text-xs text-notion-text hover:bg-notion-hover"
              >
                <FolderPlus className="h-3.5 w-3.5 text-notion-secondary" />
                Новый проект
              </button>
              <button
                type="button"
                onClick={() => {
                  setFileMenuOpen(false);
                  fileInputRef.current?.click();
                }}
                className="flex w-full items-center gap-2 rounded-[5px] px-2.5 py-1.5 text-left text-xs text-notion-text hover:bg-notion-hover"
              >
                <FolderOpen className="h-3.5 w-3.5 text-notion-secondary" />
                Открыть .schemaops.json
              </button>
              <button
                type="button"
                onClick={() => {
                  setFileMenuOpen(false);
                  onSaveProjectFile();
                }}
                className="flex w-full items-center gap-2 rounded-[5px] px-2.5 py-1.5 text-left text-xs text-notion-text hover:bg-notion-hover"
              >
                <Save className="h-3.5 w-3.5 text-notion-secondary" />
                Сохранить .schemaops.json
              </button>
              <div className="my-1 border-t border-notion-border" />
              <button
                type="button"
                onClick={() => {
                  setFileMenuOpen(false);
                  onOpenImport();
                }}
                className="flex w-full items-center gap-2 rounded-[5px] px-2.5 py-1.5 text-left text-xs text-notion-text hover:bg-notion-hover"
              >
                <Upload className="h-3.5 w-3.5 text-notion-secondary" />
                Импорт JSON-LD
              </button>
              <button
                type="button"
                disabled={!canExport}
                onClick={() => {
                  setFileMenuOpen(false);
                  onDownloadHtml();
                }}
                className="flex w-full items-center gap-2 rounded-[5px] px-2.5 py-1.5 text-left text-xs text-notion-text hover:bg-notion-hover disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Download className="h-3.5 w-3.5 text-notion-secondary" />
                Скачать .html
              </button>
              <div className="my-1 border-t border-notion-border" />
              <div className="px-2 pt-1 pb-1.5">
                <div className="mb-1 text-[0.625rem] font-semibold uppercase tracking-wider text-notion-muted">
                  Режим сайта
                </div>
                <div className="grid grid-cols-2 gap-1 rounded-[5px] border border-notion-border bg-notion-subtle p-0.5">
                  <button
                    type="button"
                    onClick={() => {
                      onChangeSiteMode('static');
                      setFileMenuOpen(false);
                    }}
                    className={`rounded-[4px] px-1.5 py-1 text-[0.65625rem] font-medium transition ${
                      siteMode === 'static'
                        ? 'bg-notion-elevated text-notion-text shadow-xs'
                        : 'text-notion-secondary hover:text-notion-text'
                    }`}
                  >
                    Обычный
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onChangeSiteMode('cms');
                      setFileMenuOpen(false);
                    }}
                    className={`rounded-[4px] px-1.5 py-1 text-[0.65625rem] font-medium transition ${
                      siteMode === 'cms'
                        ? 'bg-notion-elevated text-notion-text shadow-xs'
                        : 'text-notion-secondary hover:text-notion-text'
                    }`}
                  >
                    CMS / WP
                  </button>
                </div>
              </div>
              <div className="my-1 border-t border-notion-border" />
              {confirmDelete ? (
                <div className="space-y-1.5 rounded-[5px] border border-notion-red-border bg-notion-red-bg p-2">
                  <div className="truncate text-[0.6875rem] font-medium text-notion-red">
                    Удалить «{activeProjectName}»?
                  </div>
                  <div className="grid grid-cols-2 gap-1">
                    <button
                      type="button"
                      onClick={() => {
                        setConfirmDelete(false);
                        setFileMenuOpen(false);
                        onDeleteActiveProject();
                      }}
                      className="rounded-[4px] bg-notion-red px-2 py-1 text-[0.65625rem] font-medium text-white hover:opacity-90"
                    >
                      Удалить
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDelete(false)}
                      className="rounded-[4px] border border-notion-border-strong bg-notion-elevated px-2 py-1 text-[0.65625rem] font-medium text-notion-text hover:bg-notion-hover"
                    >
                      Отмена
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  disabled={projects.length <= 1}
                  title={
                    projects.length <= 1
                      ? 'Нельзя удалить единственный проект'
                      : `Удалить проект «${activeProjectName}»`
                  }
                  onClick={() => setConfirmDelete(true)}
                  className="flex w-full items-center gap-2 rounded-[5px] px-2.5 py-1.5 text-left text-xs text-notion-red hover:bg-notion-red-bg disabled:cursor-not-allowed disabled:opacity-45 disabled:hover:bg-transparent"
                >
                  <Trash2 className="h-3.5 w-3.5 shrink-0" />
                  Удалить текущий проект
                </button>
              )}
            </div>
          )}
        </div>

        {/* Help Button (always kept) */}
        <button
          type="button"
          onClick={onOpenGuide}
          title="Схема слоёв и быстрый тур"
          className="inline-flex h-7 items-center gap-1 rounded-[5px] px-2 text-xs font-medium text-notion-secondary transition hover:bg-notion-hover hover:text-notion-text"
        >
          <HelpCircle className="h-3.5 w-3.5" />
          <span className="hidden md:inline">Справка</span>
        </button>

        {/* Typography Settings Popover (Aa) */}
        <div ref={fontMenuRef} className="relative">
          <button
            ref={fontTriggerRef}
            type="button"
            onClick={() => {
              setFileMenuOpen(false);
              setFontMenuOpen((v) => !v);
            }}
            title="Размер текста интерфейса и разметки"
            aria-label="Размер текста интерфейса и разметки"
            className={`inline-flex h-7 items-center justify-center rounded-[5px] px-2 text-xs font-semibold tracking-tight transition ${
              fontMenuOpen
                ? 'bg-notion-active text-notion-text'
                : 'text-notion-secondary hover:bg-notion-hover hover:text-notion-text'
            }`}
          >
            Aa
          </button>

          {fontMenuOpen && fontMenuStyle && (
            <div
              style={{
                position: 'fixed',
                top: fontMenuStyle.top,
                left: fontMenuStyle.left,
                width: fontMenuStyle.width,
                maxHeight: fontMenuStyle.maxHeight,
                overflowY: 'auto',
              }}
              className="z-50 space-y-3 rounded-lg border border-notion-border-strong bg-notion-elevated p-3 shadow-xl"
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-notion-text">Размер текста</span>
                <button
                  type="button"
                  onClick={onResetTypography}
                  className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[0.65625rem] text-notion-secondary hover:bg-notion-hover hover:text-notion-text"
                >
                  <RotateCcw className="h-3 w-3" />
                  Сбросить
                </button>
              </div>

              {/* UI Font Size */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[0.6875rem] text-notion-secondary">
                  <span>Интерфейс</span>
                  <span className="font-mono font-medium text-notion-text">{uiFontSize}px</span>
                </div>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    aria-label="Уменьшить шрифт интерфейса"
                    onClick={() => onChangeUiFontSize(uiFontSize - 1)}
                    className="inline-flex h-7 w-7 items-center justify-center rounded-[4px] border border-notion-border bg-notion-subtle text-notion-text hover:bg-notion-hover"
                  >
                    <Minus className="h-3 w-3" />
                  </button>
                  <div className="grid flex-1 grid-cols-3 gap-1">
                    {[
                      { label: 'S', size: 13 },
                      { label: 'M', size: 14 },
                      { label: 'L', size: 16 },
                    ].map((preset) => (
                      <button
                        key={preset.label}
                        type="button"
                        onClick={() => onChangeUiFontSize(preset.size)}
                        className={`rounded-[4px] py-1 text-[0.6875rem] font-medium transition ${
                          uiFontSize === preset.size
                            ? 'bg-notion-accent text-white'
                            : 'border border-notion-border bg-notion-bg text-notion-secondary hover:bg-notion-hover hover:text-notion-text'
                        }`}
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    aria-label="Увеличить шрифт интерфейса"
                    onClick={() => onChangeUiFontSize(uiFontSize + 1)}
                    className="inline-flex h-7 w-7 items-center justify-center rounded-[4px] border border-notion-border bg-notion-subtle text-notion-text hover:bg-notion-hover"
                  >
                    <Plus className="h-3 w-3" />
                  </button>
                </div>
              </div>

              {/* Code / Markup Font Size */}
              <div className="space-y-1.5 border-t border-notion-border pt-2.5">
                <div className="flex items-center justify-between text-[0.6875rem] text-notion-secondary">
                  <span>Разметка (JSON / код)</span>
                  <span className="font-mono font-medium text-notion-text">{codeFontSize}px</span>
                </div>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    aria-label="Уменьшить шрифт разметки"
                    onClick={() => onChangeCodeFontSize(codeFontSize - 1)}
                    className="inline-flex h-7 w-7 items-center justify-center rounded-[4px] border border-notion-border bg-notion-subtle text-notion-text hover:bg-notion-hover"
                  >
                    <Minus className="h-3 w-3" />
                  </button>
                  <div className="grid flex-1 grid-cols-3 gap-1">
                    {[11, 13, 16].map((size) => (
                      <button
                        key={size}
                        type="button"
                        onClick={() => onChangeCodeFontSize(size)}
                        className={`rounded-[4px] py-1 font-mono text-[0.6875rem] font-medium transition ${
                          codeFontSize === size
                            ? 'bg-notion-accent text-white'
                            : 'border border-notion-border bg-notion-bg text-notion-secondary hover:bg-notion-hover hover:text-notion-text'
                        }`}
                      >
                        {size}
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    aria-label="Увеличить шрифт разметки"
                    onClick={() => onChangeCodeFontSize(codeFontSize + 1)}
                    className="inline-flex h-7 w-7 items-center justify-center rounded-[4px] border border-notion-border bg-notion-subtle text-notion-text hover:bg-notion-hover"
                  >
                    <Plus className="h-3 w-3" />
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Theme Toggle */}
        <button
          type="button"
          onClick={onToggleTheme}
          title={isDark ? 'Переключить на светлую тему' : 'Переключить на тёмную тему'}
          aria-label={isDark ? 'Переключить на светлую тему' : 'Переключить на тёмную тему'}
          className="inline-flex h-7 w-7 items-center justify-center rounded-[5px] text-notion-secondary transition hover:bg-notion-hover hover:text-notion-text"
        >
          {isDark ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
        </button>

        <span className="mx-0.5 hidden h-4 w-px bg-notion-border md:inline-block" />

        {/* Blocking error count next to Copy (visible on narrow viewports where OutputPanel is hidden) */}
        {blockingErrorCount > 0 && (
          <button
            type="button"
            onClick={onOpenDiagnostics}
            title={`Есть блокирующие ошибки (${blockingErrorCount}) — открыть список проверки`}
            aria-label={`Ошибок: ${blockingErrorCount} — открыть список проверки`}
            className="inline-flex h-7 items-center gap-1 rounded-[5px] border border-notion-red-border bg-notion-red-bg px-2 text-xs font-medium text-notion-red transition hover:opacity-85"
          >
            <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
            <span className="font-mono text-[0.6875rem] font-semibold leading-none">
              {blockingErrorCount}
            </span>
            <span className="hidden sm:inline">ошиб.</span>
          </button>
        )}

        {/* Copy <script> */}
        <button
          type="button"
          disabled={!canExport}
          onClick={onCopyScript}
          title={
            canExport
              ? 'Скопировать <script> сниппет'
              : 'Заблокировано: исправьте ошибки в разделе «Проверка»'
          }
          className="inline-flex h-7 items-center gap-1 rounded-[5px] border border-notion-border bg-notion-elevated px-2.5 text-xs font-medium text-notion-text transition hover:bg-notion-hover disabled:cursor-not-allowed disabled:opacity-55"
        >
          {copied ? (
            <Check className="h-3.5 w-3.5 text-notion-green" />
          ) : (
            <Copy className="h-3.5 w-3.5 text-notion-secondary" />
          )}
          <span className="hidden sm:inline">{copied ? 'Скопировано' : 'Копировать'}</span>
        </button>

        {/* Primary CTA */}
        <button
          type="button"
          disabled={isBlocked || !canExport}
          onClick={onPublishLocal}
          title={
            isBlocked
              ? 'Сохранение релиза заблокировано Pre-publish Gate — исправьте ошибки валидации'
              : 'Сохранить локальный снапшот (LKG) в браузере'
          }
          className="ml-0.5 inline-flex h-7 items-center gap-1.5 rounded-[5px] bg-notion-accent px-3 text-xs font-medium text-white transition hover:bg-notion-accent-hover disabled:cursor-not-allowed disabled:border disabled:border-notion-border-strong disabled:bg-notion-subtle disabled:text-notion-secondary disabled:opacity-100"
        >
          <Rocket className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">Сохранить релиз</span>
          <span className="sm:hidden">Релиз</span>
        </button>
      </div>
    </header>
  );
}
