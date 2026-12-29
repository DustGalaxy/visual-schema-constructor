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
  monacoTheme?: 'vs' | 'vs-dark';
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
          ? 'border-notion-red-border bg-notion-red-bg text-notion-red hover:border-notion-red-border'
          : 'border-notion-amber-border bg-notion-amber-bg text-notion-amber hover:border-notion-amber-border'
      }`}
    >
      <button
        type="button"
        onClick={() => onSelect(diag)}
        className="w-full text-left"
      >
        <div className="flex items-center justify-between gap-2 font-mono text-[11px]">
          <span className="font-semibold">{diag.code}</span>
          <span className="rounded bg-notion-elevated px-1.5 py-0.5 text-[10px] uppercase">
            {diag.layer}
          </span>
        </div>
        <p className="mt-1 text-notion-text">{diag.message}</p>
        {(diag.node_id || diag.field) && (
          <p className="mt-0.5 truncate font-mono text-[10px] text-notion-secondary">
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
            className="inline-flex items-center gap-1 rounded bg-notion-elevated px-2 py-0.5 text-[11px] font-medium text-notion-purple ring-1 ring-notion-purple-border hover:bg-notion-purple-bg"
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
  monacoTheme = 'vs-dark',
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
        ? 'bg-notion-red'
        : compileOutcome?.gate_status === 'warning'
          ? 'bg-notion-amber'
          : 'bg-notion-green';

    const statusLabel =
      compileError || compileOutcome?.status === 'blocked'
        ? 'ERR'
        : compileOutcome?.gate_status === 'warning'
          ? 'WARN'
          : 'PASS';

    return (
      <aside className="flex w-11 shrink-0 flex-col items-center border-l border-notion-border bg-notion-elevated py-2.5 gap-3">
        <button
          type="button"
          onClick={onToggleCollapse}
          title="Развернуть Compiled JSON-LD & Gate"
          aria-label="Развернуть Preview"
          className="rounded p-1.5 text-notion-secondary hover:bg-notion-hover hover:text-notion-text"
        >
          <PanelRightOpen className="h-4 w-4" />
        </button>
        <span className={`h-2.5 w-2.5 rounded-full ${statusDot}`} />
        <span className="text-[10px] font-mono font-semibold tracking-wider text-notion-secondary [writing-mode:vertical-rl]">
          {statusLabel} · JSON-LD
        </span>
      </aside>
    );
  }

  const gateBanner = () => {
    if (compileError) {
      return (
        <div className="flex items-center gap-2 border-b border-notion-red-border bg-notion-red-bg px-3 py-2 text-xs text-notion-red">
          <ShieldAlert className="h-4 w-4 shrink-0 text-notion-red" />
          <span className="flex-1 truncate">Ошибка компиляции: {compileError}</span>
        </div>
      );
    }

    if (!compileOutcome) {
      return (
        <div className="border-b border-notion-border bg-notion-elevated px-3 py-2 text-xs text-notion-secondary">
          Ожидание инициализации WASM...
        </div>
      );
    }

    if (compileOutcome.status === 'blocked') {
      return (
        <div className="flex items-center justify-between gap-2 border-b border-notion-red-border bg-notion-red-bg px-3 py-2 text-xs text-notion-red">
          <span className="flex items-center gap-2 font-medium">
            <ShieldAlert className="h-4 w-4 shrink-0 text-notion-red" />
            BLOCKED — LKG сохранён
          </span>
          <span className="rounded bg-notion-red-bg px-1.5 py-0.5 font-mono text-[10px]">
            {compileOutcome.diagnostics.length} issues
          </span>
        </div>
      );
    }

    if (compileOutcome.gate_status === 'warning') {
      return (
        <div className="flex items-center justify-between gap-2 border-b border-notion-amber-border bg-notion-amber-bg px-3 py-2 text-xs text-notion-amber">
          <span className="flex items-center gap-2 font-medium">
            <AlertTriangle className="h-4 w-4 shrink-0 text-notion-amber" />
            WARNING — сборка разрешена
          </span>
          <span className="font-mono text-[10px] text-notion-amber">
            sha256:{compileOutcome.sha256.slice(0, 10)}
          </span>
        </div>
      );
    }

    return (
      <div className="flex items-center justify-between gap-2 border-b border-notion-green-border bg-notion-green-bg px-3 py-2 text-xs text-notion-green">
        <span className="flex items-center gap-2 font-medium">
          <CheckCircle2 className="h-4 w-4 shrink-0 text-notion-green" />
          PASS — Gate пройден
        </span>
        <span className="font-mono text-[10px] text-notion-green">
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
    <aside className="flex w-[320px] shrink-0 flex-col border-l border-notion-border bg-notion-elevated xl:w-[380px] 2xl:w-[420px]">
      {gateBanner()}

      <div className="flex items-center justify-between border-b border-notion-border px-3 py-1.5">
        <div className="flex gap-1">
          <button
            type="button"
            onClick={() => setPreviewTab('jsonld')}
            className={`rounded px-2.5 py-1 text-xs font-medium ${
              previewTab === 'jsonld'
                ? 'bg-notion-subtle text-notion-text'
                : 'text-notion-secondary hover:text-notion-text'
            }`}
          >
            Compiled JSON-LD
          </button>
          <button
            type="button"
            onClick={() => setPreviewTab('script')}
            className={`rounded px-2.5 py-1 text-xs font-medium ${
              previewTab === 'script'
                ? 'bg-notion-subtle text-notion-text'
                : 'text-notion-secondary hover:text-notion-text'
            }`}
          >
            {'Escaped <script>'}
          </button>
          <button
            type="button"
            onClick={() => setPreviewTab('releases')}
            className={`inline-flex items-center gap-1 rounded px-2.5 py-1 text-xs font-medium ${
              previewTab === 'releases'
                ? 'bg-notion-subtle text-notion-text'
                : 'text-notion-secondary hover:text-notion-text'
            }`}
          >
            Релизы & LKG
            {activeLkgVersion !== null && activeLkgVersion !== undefined && (
              <span className="rounded bg-notion-green-bg px-1 py-px font-mono text-[9px] text-notion-green">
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
          className="rounded p-1 text-notion-secondary hover:bg-notion-hover hover:text-notion-text"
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
            theme={monacoTheme}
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

      <div className="max-h-56 overflow-y-auto border-t border-notion-border p-3">
        <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-notion-secondary">
          Pre-publish Gate ({diagnostics.length})
        </h3>
        {diagnostics.length === 0 ? (
          <p className="text-xs text-notion-muted">Ошибок и предупреждений нет.</p>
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
