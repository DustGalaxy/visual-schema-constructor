import Editor from '@monaco-editor/react';
import {
  AlertTriangle,
  CheckCircle2,
  PanelRightClose,
  PanelRightOpen,
  Plus,
  ShieldAlert,
} from 'lucide-react';
import { useState, type ReactNode } from 'react';
import type { CompileOutcome, Diagnostic } from '../domain/types';

export type PreviewTab = 'jsonld' | 'script' | 'releases';

interface OutputPanelProps {
  compileOutcome: CompileOutcome | null;
  compileError: string | null;
  collapsed: boolean;
  activeTab?: PreviewTab;
  onChangeTab?: (tab: PreviewTab) => void;
  releasesPanel?: ReactNode;
  activeLkgVersion?: number | null;
  onToggleCollapse: () => void;
  onSelectDiagnostic: (diag: Diagnostic) => void;
  onQuickAddField: (diag: Diagnostic) => void;
}

function DiagnosticItem({
  diag,
  onSelect,
  onQuickAdd,
}: {
  diag: Diagnostic;
  onSelect: (diag: Diagnostic) => void;
  onQuickAdd: (diag: Diagnostic) => void;
}) {
  const isErr = diag.severity === 'error';
  const canQuickAdd =
    Boolean(diag.field) &&
    (diag.code === 'RR_MISSING_REQUIRED' || diag.code === 'RR_MISSING_RECOMMENDED');

  return (
    <li
      className={`rounded-md border px-2.5 py-2 text-xs transition ${
        isErr
          ? 'border-rose-500/30 bg-rose-500/10 text-rose-200 hover:border-rose-500/60'
          : 'border-amber-500/30 bg-amber-500/10 text-amber-200 hover:border-amber-500/60'
      }`}
    >
      <button
        type="button"
        onClick={() => onSelect(diag)}
        className="w-full text-left"
      >
        <div className="flex items-center justify-between gap-2 font-mono text-[11px]">
          <span className="font-semibold">{diag.code}</span>
          <span className="rounded bg-slate-900/60 px-1.5 py-0.5 text-[10px] uppercase">
            {diag.layer}
          </span>
        </div>
        <p className="mt-1 text-slate-200">{diag.message}</p>
        {(diag.node_id || diag.field) && (
          <p className="mt-0.5 truncate font-mono text-[10px] text-slate-400">
            {diag.node_id ?? ''} {diag.field ? `· ${diag.field}` : ''}
          </p>
        )}
      </button>

      {canQuickAdd && diag.field && (
        <div className="mt-1.5 flex justify-end">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onQuickAdd(diag);
            }}
            className="inline-flex items-center gap-1 rounded bg-slate-900/80 px-2 py-0.5 text-[11px] font-medium text-indigo-300 ring-1 ring-indigo-500/30 hover:bg-indigo-600/20"
          >
            <Plus className="h-3 w-3" /> Добавить {diag.field}
          </button>
        </div>
      )}
    </li>
  );
}

export function OutputPanel({
  compileOutcome,
  compileError,
  collapsed,
  activeTab,
  onChangeTab,
  releasesPanel,
  activeLkgVersion,
  onToggleCollapse,
  onSelectDiagnostic,
  onQuickAddField,
}: OutputPanelProps) {
  const [internalTab, setInternalTab] = useState<PreviewTab>('jsonld');
  const previewTab = activeTab ?? internalTab;
  const setPreviewTab = (tab: PreviewTab) => {
    setInternalTab(tab);
    onChangeTab?.(tab);
  };

  if (collapsed) {
    const statusDot =
      compileError || compileOutcome?.status === 'blocked'
        ? 'bg-rose-400'
        : compileOutcome?.gate_status === 'warning'
          ? 'bg-amber-400'
          : 'bg-emerald-400';

    const statusLabel =
      compileError || compileOutcome?.status === 'blocked'
        ? 'ERR'
        : compileOutcome?.gate_status === 'warning'
          ? 'WARN'
          : 'PASS';

    return (
      <aside className="flex w-11 shrink-0 flex-col items-center border-l border-slate-800 bg-slate-900/60 py-2.5 gap-3">
        <button
          type="button"
          onClick={onToggleCollapse}
          title="Развернуть Compiled JSON-LD & Gate"
          aria-label="Развернуть Preview"
          className="rounded p-1.5 text-slate-400 hover:bg-slate-800 hover:text-slate-100"
        >
          <PanelRightOpen className="h-4 w-4" />
        </button>
        <span className={`h-2.5 w-2.5 rounded-full ${statusDot}`} />
        <span className="text-[10px] font-mono font-semibold tracking-wider text-slate-400 [writing-mode:vertical-rl]">
          {statusLabel} · JSON-LD
        </span>
      </aside>
    );
  }

  const gateBanner = () => {
    if (compileError) {
      return (
        <div className="flex items-center gap-2 border-b border-rose-500/30 bg-rose-500/15 px-3 py-2 text-xs text-rose-200">
          <ShieldAlert className="h-4 w-4 shrink-0 text-rose-400" />
          <span className="flex-1 truncate">Ошибка компиляции: {compileError}</span>
        </div>
      );
    }

    if (!compileOutcome) {
      return (
        <div className="border-b border-slate-800 bg-slate-900/60 px-3 py-2 text-xs text-slate-400">
          Ожидание инициализации WASM...
        </div>
      );
    }

    if (compileOutcome.status === 'blocked') {
      return (
        <div className="flex items-center justify-between gap-2 border-b border-rose-500/30 bg-rose-500/15 px-3 py-2 text-xs text-rose-200">
          <span className="flex items-center gap-2 font-medium">
            <ShieldAlert className="h-4 w-4 shrink-0 text-rose-400" />
            BLOCKED — LKG сохранён
          </span>
          <span className="rounded bg-rose-500/20 px-1.5 py-0.5 font-mono text-[10px]">
            {compileOutcome.diagnostics.length} issues
          </span>
        </div>
      );
    }

    if (compileOutcome.gate_status === 'warning') {
      return (
        <div className="flex items-center justify-between gap-2 border-b border-amber-500/30 bg-amber-500/15 px-3 py-2 text-xs text-amber-200">
          <span className="flex items-center gap-2 font-medium">
            <AlertTriangle className="h-4 w-4 shrink-0 text-amber-400" />
            WARNING — сборка разрешена
          </span>
          <span className="font-mono text-[10px] text-amber-300/80">
            sha256:{compileOutcome.sha256.slice(0, 10)}
          </span>
        </div>
      );
    }

    return (
      <div className="flex items-center justify-between gap-2 border-b border-emerald-500/30 bg-emerald-500/15 px-3 py-2 text-xs text-emerald-200">
        <span className="flex items-center gap-2 font-medium">
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
          PASS — Gate пройден
        </span>
        <span className="font-mono text-[10px] text-emerald-300/80">
          sha256:{compileOutcome.sha256.slice(0, 10)}
        </span>
      </div>
    );
  };

  const compiledJsonText = compileOutcome
    ? JSON.stringify(compileOutcome.compiled_jsonld, null, 2)
    : '{}';

  const scriptText =
    compileOutcome?.status === 'emitted'
      ? compileOutcome.script
      : '<!-- Экспорт <script> заблокирован до исправления Error в Pre-publish Gate -->';

  const diagnostics = compileOutcome?.diagnostics ?? [];

  return (
    <aside className="flex w-[420px] shrink-0 flex-col border-l border-slate-800 bg-slate-900/40">
      {gateBanner()}

      <div className="flex items-center justify-between border-b border-slate-800 px-3 py-1.5">
        <div className="flex gap-1">
          <button
            type="button"
            onClick={() => setPreviewTab('jsonld')}
            className={`rounded px-2.5 py-1 text-xs font-medium ${
              previewTab === 'jsonld'
                ? 'bg-slate-800 text-slate-100'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            Compiled JSON-LD
          </button>
          <button
            type="button"
            onClick={() => setPreviewTab('script')}
            className={`rounded px-2.5 py-1 text-xs font-medium ${
              previewTab === 'script'
                ? 'bg-slate-800 text-slate-100'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            {'Escaped <script>'}
          </button>
          <button
            type="button"
            onClick={() => setPreviewTab('releases')}
            className={`inline-flex items-center gap-1 rounded px-2.5 py-1 text-xs font-medium ${
              previewTab === 'releases'
                ? 'bg-slate-800 text-slate-100'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            Релизы & LKG
            {activeLkgVersion !== null && activeLkgVersion !== undefined && (
              <span className="rounded bg-emerald-500/20 px-1 py-px font-mono text-[9px] text-emerald-300">
                v{activeLkgVersion}
              </span>
            )}
          </button>
        </div>

        <button
          type="button"
          onClick={onToggleCollapse}
          title="Свернуть Preview"
          aria-label="Свернуть Preview"
          className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-100"
        >
          <PanelRightClose className="h-4 w-4" />
        </button>
      </div>

      <div className="flex-1 min-h-0">
        {previewTab === 'releases' ? (
          releasesPanel
        ) : (
          <Editor
            height="100%"
            language={previewTab === 'jsonld' ? 'json' : 'html'}
            theme="vs-dark"
            value={previewTab === 'jsonld' ? compiledJsonText : scriptText}
            options={{
              readOnly: true,
              minimap: { enabled: false },
              fontSize: 12,
              lineNumbers: 'on',
              scrollBeyondLastLine: false,
              automaticLayout: true,
              wordWrap: 'on',
            }}
          />
        )}
      </div>

      <div className="max-h-56 overflow-y-auto border-t border-slate-800 p-3">
        <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
          Pre-publish Gate ({diagnostics.length})
        </h3>
        {diagnostics.length === 0 ? (
          <p className="text-xs text-slate-500">Ошибок и предупреждений нет.</p>
        ) : (
          <ul className="space-y-2">
            {diagnostics.map((d, idx) => (
              <DiagnosticItem
                key={`${d.code}-${idx}`}
                diag={d}
                onSelect={onSelectDiagnostic}
                onQuickAdd={onQuickAddField}
              />
            ))}
          </ul>
        )}
      </div>
    </aside>
  );
}
