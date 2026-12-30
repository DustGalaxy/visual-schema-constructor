import Editor from '@monaco-editor/react';
import {
  AlertTriangle,
  Braces,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  PanelRightClose,
  PanelRightOpen,
  Plus,
  ShieldAlert,
} from 'lucide-react';
import { useEffect, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { formatDiagnosticMessageRu } from '../domain/diagnosticMessages';
import type { CompileOutcome, Diagnostic } from '../domain/types';
import { OverlayScrollArea } from './OverlayScrollArea';

export type PreviewTab = 'jsonld' | 'script' | 'releases';

interface OutputPanelProps {
  compileOutcome: CompileOutcome | null;
  compileError: string | null;
  collapsed: boolean;
  activeTab?: PreviewTab;
  monacoTheme?: 'vs' | 'vs-dark';
  codeFontSize?: number;
  width?: number;
  gateHeight?: number;
  onStartDragGate?: (event: ReactPointerEvent) => void;
  onResetGateHeight?: () => void;
  onChangeTab?: (tab: PreviewTab) => void;
  releasesPanel?: ReactNode;
  activeLkgVersion?: number | null;
  gateExpandSignal?: number;
  onToggleCollapse: () => void;
  onSelectDiagnostic: (diag: Diagnostic) => void;
  onQuickAddField: (diag: Diagnostic) => void;
}

const LAYER_LABELS: Record<Diagnostic['layer'], string> = {
  schema_core: 'Schema.org',
  rich_results: 'Rich Results',
  security_sanity: 'Безопасность',
};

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
        <div className="flex items-start justify-between gap-2 font-mono text-[0.6875rem]">
          <span className="min-w-0 break-words font-semibold">{diag.code}</span>
          <span className="shrink-0 whitespace-nowrap rounded bg-notion-elevated px-1.5 py-0.5 text-[0.625rem]">
            {LAYER_LABELS[diag.layer]}
          </span>
        </div>
        <p className="mt-1 text-notion-text">{formatDiagnosticMessageRu(diag)}</p>
        {(diag.node_id || diag.field) && (
          <p className="mt-0.5 truncate font-mono text-[0.625rem] text-notion-secondary">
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
            className="inline-flex items-center gap-1 rounded bg-notion-elevated px-2 py-0.5 text-[0.6875rem] font-medium text-notion-purple ring-1 ring-notion-purple-border hover:bg-notion-purple-bg"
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
  codeFontSize = 12,
  width,
  gateHeight,
  onStartDragGate,
  onResetGateHeight,
  onChangeTab,
  releasesPanel,
  activeLkgVersion,
  gateExpandSignal,
  onToggleCollapse,
  onSelectDiagnostic,
  onQuickAddField,
}: OutputPanelProps) {
  const [internalTab, setInternalTab] = useState<PreviewTab>('jsonld');
  const [gateCollapsed, setGateCollapsed] = useState(false);

  useEffect(() => {
    if (gateExpandSignal) {
      setGateCollapsed(false);
    }
  }, [gateExpandSignal]);
  const previewTab = activeTab ?? internalTab;
  const setPreviewTab = (tab: PreviewTab) => {
    setInternalTab(tab);
    onChangeTab?.(tab);
  };

  if (collapsed) {
    const diagnostics = [...(compileOutcome?.diagnostics ?? [])].sort((a, b) => {
    if (a.severity === b.severity) return 0;
    return a.severity === 'error' ? -1 : 1;
  });
    const errorCount = diagnostics.filter((d) => d.severity === 'error').length;
    const warningCount = diagnostics.filter((d) => d.severity === 'warning').length;
    const isError = Boolean(compileError) || compileOutcome?.status === 'blocked';
    const isWarning = !isError && compileOutcome?.gate_status === 'warning';

    const statusTitle = isError
      ? 'Есть ошибки — развернуть панель'
      : isWarning
        ? 'Есть рекомендации — развернуть панель'
        : 'Ошибок нет — развернуть панель';

    const statusClasses = isError
      ? 'bg-notion-red-bg text-notion-red'
      : isWarning
        ? 'bg-notion-amber-bg text-notion-amber'
        : 'bg-notion-green-bg text-notion-green';

    return (
      <aside className="flex w-11 shrink-0 flex-col items-center gap-2 border-l border-notion-border bg-notion-elevated py-2.5">
        <button
          type="button"
          onClick={onToggleCollapse}
          title="Развернуть Compiled JSON-LD & Gate"
          aria-label="Развернуть Preview"
          className="rounded p-1.5 text-notion-secondary hover:bg-notion-hover hover:text-notion-text"
        >
          <PanelRightOpen className="h-4 w-4" />
        </button>
        <div className="h-px w-6 bg-notion-border" />
        <button
          type="button"
          onClick={onToggleCollapse}
          title={statusTitle}
          aria-label={statusTitle}
          className={`flex w-8 flex-col items-center gap-1 rounded-md py-1.5 transition hover:opacity-85 ${statusClasses}`}
        >
          {isError ? (
            <>
              <ShieldAlert className="h-3.5 w-3.5" />
              <span className="font-mono text-[0.625rem] font-semibold leading-none">
                {compileError ? '!' : errorCount}
              </span>
            </>
          ) : isWarning ? (
            <>
              <AlertTriangle className="h-3.5 w-3.5" />
              <span className="font-mono text-[0.625rem] font-semibold leading-none">
                {warningCount}
              </span>
            </>
          ) : (
            <CheckCircle2 className="h-3.5 w-3.5" />
          )}
        </button>
        <button
          type="button"
          onClick={onToggleCollapse}
          title="Открыть JSON-LD"
          aria-label="Открыть JSON-LD"
          className="flex w-8 flex-col items-center gap-0.5 rounded-md py-1.5 text-notion-secondary transition hover:bg-notion-hover hover:text-notion-text"
        >
          <Braces className="h-3.5 w-3.5" />
          <span className="text-[0.5625rem] font-medium leading-none">JSON</span>
        </button>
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
      const blockingErrorsCount = compileOutcome.diagnostics.filter(
        (d) => d.severity === 'error',
      ).length;
      return (
        <div className="flex items-center justify-between gap-2 border-b border-notion-red-border bg-notion-red-bg px-3 py-2 text-xs text-notion-red">
          <span className="flex min-w-0 items-center gap-2 whitespace-nowrap font-medium">
            <ShieldAlert className="h-4 w-4 shrink-0 text-notion-red" />
            <span className="truncate">Релиз заблокирован</span>
          </span>
          <span className="shrink-0 whitespace-nowrap rounded bg-notion-elevated/60 px-1.5 py-0.5 font-mono text-[0.625rem]">
            {blockingErrorsCount} ошиб.
          </span>
        </div>
      );
    }

    if (compileOutcome.gate_status === 'warning') {
      return (
        <div className="flex items-center justify-between gap-2 border-b border-notion-amber-border bg-notion-amber-bg px-3 py-2 text-xs text-notion-amber">
          <span className="flex items-center gap-2 font-medium">
            <AlertTriangle className="h-4 w-4 shrink-0 text-notion-amber" />
            Есть рекомендации
          </span>
        </div>
      );
    }

    return (
      <div className="flex items-center justify-between gap-2 border-b border-notion-green-border bg-notion-green-bg px-3 py-2 text-xs text-notion-green">
        <span className="flex items-center gap-2 font-medium">
          <CheckCircle2 className="h-4 w-4 shrink-0 text-notion-green" />
          Ошибок нет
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
      : '<!-- Экспорт <script> заблокирован до исправления ошибок валидации -->';

  const diagnostics = [...(compileOutcome?.diagnostics ?? [])].sort((a, b) => {
    if (a.severity === b.severity) return 0;
    return a.severity === 'error' ? -1 : 1;
  });

  return (
    <aside
      style={width ? { width } : undefined}
      className={`flex h-full shrink-0 flex-col border-l border-notion-border bg-notion-elevated ${
        width ? '' : 'w-[320px] xl:w-[380px] 2xl:w-[420px]'
      }`}
    >
      {gateBanner()}

      <div className="flex items-center justify-between border-b border-notion-border px-3 py-1.5">
        <div className="flex gap-1">
          <button
            type="button"
            onClick={() => setPreviewTab('jsonld')}
            className={`whitespace-nowrap rounded px-2 py-1 text-xs font-medium ${
              previewTab === 'jsonld'
                ? 'bg-notion-subtle text-notion-text'
                : 'text-notion-secondary hover:text-notion-text'
            }`}
          >
            JSON-LD
          </button>
          <button
            type="button"
            onClick={() => setPreviewTab('script')}
            className={`whitespace-nowrap rounded px-2 py-1 text-xs font-medium ${
              previewTab === 'script'
                ? 'bg-notion-subtle text-notion-text'
                : 'text-notion-secondary hover:text-notion-text'
            }`}
          >
            {'<script>'}
          </button>
          <button
            type="button"
            onClick={() => setPreviewTab('releases')}
            className={`inline-flex items-center gap-1 whitespace-nowrap rounded px-2 py-1 text-xs font-medium ${
              previewTab === 'releases'
                ? 'bg-notion-subtle text-notion-text'
                : 'text-notion-secondary hover:text-notion-text'
            }`}
          >
            Релизы
            {activeLkgVersion !== null && activeLkgVersion !== undefined && (
              <span className="rounded bg-notion-green-bg px-1 py-px font-mono text-[0.5625rem] text-notion-green">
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
              fontSize: codeFontSize,
              lineNumbers: 'on',
              scrollBeyondLastLine: false,
              automaticLayout: true,
              wordWrap: 'on',
            }}
          />
        )}
      </div>

      {onStartDragGate && !gateCollapsed && (
        <div
          role="separator"
          aria-orientation="horizontal"
          aria-label="Изменить высоту Pre-publish Gate"
          title="Потяните, чтобы изменить высоту Pre-publish Gate (двойной клик — сброс)"
          onPointerDown={onStartDragGate}
          onDoubleClick={onResetGateHeight}
          className="h-1.5 shrink-0 cursor-row-resize border-t border-notion-border bg-transparent transition-colors hover:bg-notion-accent/40 active:bg-notion-accent/60"
        />
      )}

      {gateCollapsed ? (
        <div className="shrink-0 border-t border-notion-border bg-notion-elevated px-3 py-2">
          <button
            type="button"
            onClick={() => setGateCollapsed(false)}
            aria-expanded={false}
            className="flex w-full items-center justify-between gap-2 text-left text-[0.6875rem] font-semibold uppercase tracking-wider text-notion-secondary hover:text-notion-text"
          >
            <span className="flex items-center gap-1.5">
              <ChevronRight className="h-3.5 w-3.5" />
              Проверка ({diagnostics.length})
            </span>
          </button>
        </div>
      ) : (
        <div
          style={gateHeight ? { height: gateHeight } : undefined}
          className={`flex shrink-0 flex-col border-t border-notion-border bg-notion-elevated ${
            gateHeight ? '' : 'max-h-56'
          }`}
        >
          <div className="shrink-0 px-3 pt-2.5 pb-1.5">
            <button
              type="button"
              onClick={() => setGateCollapsed(true)}
              aria-expanded={true}
              className="flex w-full items-center justify-between gap-2 text-left text-[0.6875rem] font-semibold uppercase tracking-wider text-notion-secondary hover:text-notion-text"
            >
              <span className="flex items-center gap-1.5">
                <ChevronDown className="h-3.5 w-3.5" />
                Проверка ({diagnostics.length})
              </span>
            </button>
          </div>
          <OverlayScrollArea className="min-h-0 flex-1 bg-notion-elevated" contentClassName="px-3 pb-3 pt-0.5">
            {diagnostics.length === 0 ? (
              <p className="text-xs text-notion-muted">Ошибок и предупреждений нет.</p>
            ) : (
              <ul className="space-y-2">
                {diagnostics.map((d, idx) => (
                  <DiagnosticItem
                    key={`${d.code}-${d.field ?? ''}-${idx}`}
                    diag={d}
                    onSelect={onSelectDiagnostic}
                    onQuickAdd={onQuickAddField}
                  />
                ))}
              </ul>
            )}
          </OverlayScrollArea>
        </div>
      )}
    </aside>
  );
}
