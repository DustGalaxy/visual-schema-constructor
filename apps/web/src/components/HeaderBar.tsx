import {
  Bug,
  Check,
  Copy,
  Download,
  FileCode2,
  FolderPlus,
  HelpCircle,
  Rocket,
  Server,
  ShieldCheck,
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

  return (
    <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 bg-slate-900/90 px-4 py-2.5">
      <div className="flex items-center gap-3">
        <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-600/20 text-indigo-400 ring-1 ring-indigo-500/30">
          <FileCode2 className="h-4 w-4" />
        </div>
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-sm font-semibold tracking-tight text-slate-100">
              Agency Schema Ops
            </h1>
            <span
              className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium ${
                ready
                  ? 'bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/30'
                  : 'bg-amber-500/15 text-amber-300 ring-1 ring-amber-500/30'
              }`}
            >
              <ShieldCheck className="h-3 w-3" />
              {ready ? 'WASM Ready' : 'Loading WASM...'}
            </span>
            <span
              className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium ${
                apiOnline
                  ? 'bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/30'
                  : 'bg-slate-800 text-slate-400 ring-1 ring-slate-700'
              }`}
            >
              <Server className="h-3 w-3" />
              {apiOnline ? 'API Online' : 'API Offline'}
            </span>
            {activeLkgVersion !== null && (
              <span className="rounded-full bg-indigo-500/15 px-2 py-0.5 font-mono text-[10px] font-semibold text-indigo-300 ring-1 ring-indigo-500/30">
                LKG v{activeLkgVersion}
              </span>
            )}
          </div>
          <p className="text-[11px] text-slate-400">
            Control Plane · Global → Template → URL Override
          </p>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-1.5">
          <label className="flex items-center gap-1.5 text-xs text-slate-400">
            <span>Проект:</span>
            <select
              value={activeProjectId ?? '__draft__'}
              onChange={(e) => {
                if (e.target.value !== '__draft__') {
                  onSelectProject(e.target.value);
                }
              }}
              className="max-w-[210px] rounded-md border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs text-slate-100 focus:border-indigo-500 focus:outline-none"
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
          </label>

          <button
            type="button"
            disabled={!apiOnline}
            onClick={onOpenNewProject}
            title="Создать новый проект (клонировать Blueprint)"
            className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-800 px-2 py-1.5 text-xs font-medium text-indigo-200 hover:border-indigo-500/50 hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <FolderPlus className="h-3.5 w-3.5 text-indigo-400" />
            Проект
          </button>
        </div>

        <button
          type="button"
          onClick={onOpenImport}
          className="inline-flex items-center gap-1.5 rounded-md border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700"
        >
          <Upload className="h-3.5 w-3.5" />
          Import JSON-LD
        </button>

        <button
          type="button"
          onClick={onOpenGuide}
          title="Схема слоёв и быстрый тур"
          className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:border-indigo-500/50 hover:bg-slate-700"
        >
          <HelpCircle className="h-3.5 w-3.5 text-indigo-400" />
          Справка
        </button>

        <button
          type="button"
          onClick={onToggleDevMode}
          title="Dev Mode: логи API-вызовов, таблицы БД и Docker-ссылки"
          className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-1.5 text-xs font-medium ${
            devModeOpen
              ? 'border-amber-500/60 bg-amber-500/20 text-amber-200'
              : 'border-slate-700 bg-slate-800 text-slate-200 hover:border-amber-500/40 hover:bg-slate-700'
          }`}
        >
          <Bug className="h-3.5 w-3.5 text-amber-400" />
          Dev Mode
        </button>

        <button
          type="button"
          disabled={!apiOnline || publishing}
          onClick={onPublish}
          className="inline-flex items-center gap-1.5 rounded-md bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-500 disabled:cursor-not-allowed disabled:opacity-40"
        >
          <Rocket className="h-3.5 w-3.5" />
          {publishing ? 'Публикация...' : 'Опубликовать'}
        </button>

        <button
          type="button"
          disabled={!canExport}
          onClick={onCopyScript}
          className="inline-flex items-center gap-1.5 rounded-md bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-40"
        >
          {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
          {copied ? 'Скопировано' : 'Copy <script>'}
        </button>

        <button
          type="button"
          disabled={!canExport}
          onClick={onDownloadHtml}
          title="Скачать готовый HTML-сниппет"
          className="inline-flex items-center gap-1.5 rounded-md border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-40"
        >
          <Download className="h-3.5 w-3.5" />
          .html
        </button>
      </div>
    </header>
  );
}
