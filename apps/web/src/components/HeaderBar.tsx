import {
  Bug,
  Check,
  Copy,
  Download,
  FileCode2,
  FolderPlus,
  HelpCircle,
  Moon,
  Rocket,
  Server,
  ShieldCheck,
  Sun,
  Upload,
} from 'lucide-react';
import type { Project } from '../api/apiClient';
import type { CompileOutcome } from '../domain/types';

interface HeaderBarProps {
  ready: boolean;
  apiOnline: boolean | null;
  publishing: boolean;
  devModeOpen: boolean;
  activeLkgVersion: number | null;
  projects: Project[];
  activeProjectId: string | null;
  baseHost: string;
  compileOutcome: CompileOutcome | null;
  copied: boolean;
  colorScheme: 'light' | 'dark';
  onToggleTheme: () => void;
  onSelectProject: (projectId: string) => void;
  onOpenNewProject: () => void;
  onOpenImport: () => void;
  onOpenGuide: () => void;
  onToggleDevMode: () => void;
  onPublish: () => void;
  onCopyScript: () => void;
  onDownloadHtml: () => void;
}

export function HeaderBar({
  ready,
  apiOnline,
  publishing,
  devModeOpen,
  activeLkgVersion,
  projects,
  activeProjectId,
  baseHost,
  compileOutcome,
  copied,
  colorScheme,
  onToggleTheme,
  onSelectProject,
  onOpenNewProject,
  onOpenImport,
  onOpenGuide,
  onToggleDevMode,
  onPublish,
  onCopyScript,
  onDownloadHtml,
}: HeaderBarProps) {
  const canExport = compileOutcome?.status === 'emitted';
  const isBlocked = compileOutcome?.status === 'blocked';
  const isDark = colorScheme === 'dark';

  return (
    <header className="flex min-h-[46px] flex-wrap items-center justify-between gap-2 border-b border-notion-border bg-notion-bg px-3.5 py-1.5">
      <div className="flex min-w-0 items-center gap-2.5">
        <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-notion-border bg-notion-subtle text-notion-text">
          <FileCode2 className="h-3.5 w-3.5" />
        </div>
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
          <h1 className="truncate text-[13.5px] font-semibold tracking-tight text-notion-text">
            Agency Schema Ops
          </h1>
          <span
            className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10.5px] font-medium ${
              ready
                ? 'bg-notion-green-bg text-notion-green'
                : 'bg-notion-amber-bg text-notion-amber'
            }`}
          >
            <ShieldCheck className="h-3 w-3" />
            {ready ? 'WASM' : 'Loading...'}
          </span>
          <span
            className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10.5px] font-medium ${
              apiOnline
                ? 'bg-notion-green-bg text-notion-green'
                : 'bg-notion-gray-bg text-notion-gray'
            }`}
          >
            <Server className="h-3 w-3" />
            {apiOnline ? 'API Online' : 'API Offline'}
          </span>
          {activeLkgVersion !== null && (
            <span className="rounded bg-notion-purple-bg px-1.5 py-0.5 font-mono text-[10.5px] font-medium text-notion-purple">
              LKG v{activeLkgVersion}
            </span>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-1">
        <div className="mr-1 flex items-center gap-1">
          <select
            aria-label="Активный проект"
            value={activeProjectId ?? '__draft__'}
            onChange={(e) => {
              if (e.target.value !== '__draft__') {
                onSelectProject(e.target.value);
              }
            }}
            className="max-w-[210px] rounded-[5px] border border-notion-border bg-notion-subtle px-2 py-1 text-xs font-medium text-notion-text transition hover:bg-notion-hover focus:border-notion-accent focus:outline-none"
          >
            {projects.length === 0 && (
              <option value="__draft__">Черновик ({baseHost || 'local'})</option>
            )}
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} ({p.allowed_host})
              </option>
            ))}
          </select>

          <button
            type="button"
            disabled={!apiOnline}
            onClick={onOpenNewProject}
            title="Создать новый проект (клонировать Blueprint)"
            className="inline-flex items-center gap-1 rounded-[5px] px-2 py-1 text-xs font-medium text-notion-secondary transition hover:bg-notion-hover hover:text-notion-text disabled:cursor-not-allowed disabled:opacity-55"
          >
            <FolderPlus className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Проект</span>
          </button>
        </div>

        <span className="mx-0.5 hidden h-4 w-px bg-notion-border md:inline-block" />

        <button
          type="button"
          onClick={onOpenImport}
          className="inline-flex items-center gap-1 rounded-[5px] px-2 py-1 text-xs font-medium text-notion-secondary transition hover:bg-notion-hover hover:text-notion-text"
        >
          <Upload className="h-3.5 w-3.5" />
          <span className="hidden lg:inline">Import</span>
        </button>

        <button
          type="button"
          onClick={onOpenGuide}
          title="Схема слоёв и быстрый тур"
          className="inline-flex items-center gap-1 rounded-[5px] px-2 py-1 text-xs font-medium text-notion-secondary transition hover:bg-notion-hover hover:text-notion-text"
        >
          <HelpCircle className="h-3.5 w-3.5" />
          <span className="hidden lg:inline">Справка</span>
        </button>

        <button
          type="button"
          onClick={onToggleDevMode}
          title="Dev Mode: логи API-вызовов, таблицы БД и Docker-ссылки"
          className={`inline-flex items-center gap-1 rounded-[5px] px-2 py-1 text-xs font-medium transition ${
            devModeOpen
              ? 'bg-notion-amber-bg text-notion-amber'
              : 'text-notion-secondary hover:bg-notion-hover hover:text-notion-text'
          }`}
        >
          <Bug className="h-3.5 w-3.5" />
          <span className="hidden xl:inline">Dev</span>
        </button>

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

        <button
          type="button"
          disabled={!canExport}
          onClick={onCopyScript}
          title="Скопировать <script> сниппет"
          className="inline-flex items-center gap-1 rounded-[5px] border border-notion-border bg-notion-elevated px-2.5 py-1 text-xs font-medium text-notion-text transition hover:bg-notion-hover disabled:cursor-not-allowed disabled:opacity-55"
        >
          {copied ? <Check className="h-3.5 w-3.5 text-notion-green" /> : <Copy className="h-3.5 w-3.5 text-notion-secondary" />}
          <span className="hidden sm:inline">{copied ? 'Скопировано' : 'Copy'}</span>
        </button>

        <button
          type="button"
          disabled={!canExport}
          onClick={onDownloadHtml}
          title="Скачать готовый HTML-сниппет"
          className="inline-flex items-center gap-1 rounded-[5px] px-2 py-1 text-xs font-medium text-notion-secondary transition hover:bg-notion-hover hover:text-notion-text disabled:cursor-not-allowed disabled:opacity-55"
        >
          <Download className="h-3.5 w-3.5" />
          <span className="hidden md:inline">.html</span>
        </button>

        <button
          type="button"
          disabled={!apiOnline || publishing || isBlocked}
          onClick={onPublish}
          title={
            isBlocked
              ? 'Публикация заблокирована Pre-publish Gate — исправьте ошибки валидации'
              : undefined
          }
          className="ml-0.5 inline-flex items-center gap-1.5 rounded-[5px] bg-notion-accent px-3 py-1 text-xs font-medium text-white transition hover:bg-notion-accent-hover disabled:cursor-not-allowed disabled:border disabled:border-notion-border-strong disabled:bg-notion-subtle disabled:text-notion-secondary disabled:opacity-100"
        >
          <Rocket className="h-3.5 w-3.5" />
          {publishing ? 'Публикация...' : 'Опубликовать'}
        </button>
      </div>
    </header>
  );
}
