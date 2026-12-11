import { Code2, SlidersHorizontal } from 'lucide-react';
import { useState } from 'react';
import { HeaderBar } from './components/HeaderBar';
import { ImportJsonLdDialog } from './components/ImportJsonLdDialog';
import { JsonDslEditor } from './components/JsonDslEditor';
import { LayerSidebar } from './components/LayerSidebar';
import { OutputPanel } from './components/OutputPanel';
import { PropertyInspector } from './components/PropertyInspector';
import { VariablesPanel } from './components/VariablesPanel';
import { BLUEPRINT_PRESETS } from './domain/presets';
import { useSchemaWorkspace } from './state/useSchemaWorkspace';

export function App() {
  const { state, actions } = useSchemaWorkspace();
  const [importOpen, setImportOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [outputCollapsed, setOutputCollapsed] = useState(false);

  const handleCopyScript = async () => {
    if (state.compileOutcome?.status !== 'emitted') return;
    await navigator.clipboard.writeText(state.compileOutcome.script);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  };

  const handleDownloadHtml = () => {
    if (state.compileOutcome?.status !== 'emitted') return;
    const blob = new Blob([state.compileOutcome.script + '\n'], {
      type: 'text/html;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${state.presetId}-schema.html`;
    a.click();
    URL.revokeObjectURL(url);
  };

  if (state.wasmError) {
    return (
      <div className="flex h-screen items-center justify-center bg-slate-950 p-6 text-sm text-rose-300">
        Ошибка загрузки WASM-ядра: {state.wasmError}
      </div>
    );
  }

  const activeLayerKey = state.activeTab === 'variables' ? 'template' : state.activeTab;
  const rootTreeNode = state.blockTree.find(
    (n) => n.path.nodeId === state.selectedBlockPath?.nodeId,
  );
  const rootNode = state.activeDoc.nodes.find(
    (n) => n.id === state.selectedBlockPath?.nodeId,
  );
  const rootLabel = rootTreeNode?.label ?? state.selectedBlockPath?.nodeId ?? 'Элемент';

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-slate-950 text-slate-100">
      <HeaderBar
        ready={state.ready}
        presets={BLUEPRINT_PRESETS}
        presetId={state.presetId}
        compileOutcome={state.compileOutcome}
        copied={copied}
        onSelectPreset={actions.selectPreset}
        onOpenImport={() => setImportOpen(true)}
        onCopyScript={handleCopyScript}
        onDownloadHtml={handleDownloadHtml}
      />

      <div className="flex flex-1 min-h-0">
        <LayerSidebar
          activeTab={state.activeTab}
          globalCount={state.globalDoc.nodes.length}
          templateCount={state.templateDoc.nodes.length}
          overrideCount={state.overrideDoc.nodes.length}
          blockTree={state.blockTree}
          selectedBlockPath={state.selectedBlockPath}
          onSwitchTab={actions.switchTab}
          onSelectBlockPath={actions.selectBlockPath}
          onAddNode={actions.addNode}
          onDeleteBlock={actions.deleteBlock}
          onJumpToIdRef={actions.jumpToIdRef}
        />

        <main className="flex flex-1 min-w-0 flex-col bg-slate-950">
          {state.activeTab !== 'variables' && (
            <div className="flex items-center justify-between border-b border-slate-800 bg-slate-900/40 px-4 py-1.5">
              <span className="text-xs font-medium text-slate-300">
                Поля · Слой <span className="uppercase text-indigo-300">{activeLayerKey}</span>
              </span>
              <div className="flex rounded-md border border-slate-800 bg-slate-900 p-0.5">
                <button
                  type="button"
                  onClick={() => actions.setEditorMode('inspector')}
                  className={`inline-flex items-center gap-1.5 rounded px-2.5 py-1 text-xs font-medium ${
                    state.editorMode === 'inspector'
                      ? 'bg-indigo-600/25 text-indigo-200'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <SlidersHorizontal className="h-3.5 w-3.5" />
                  Поля
                </button>
                <button
                  type="button"
                  onClick={() => actions.setEditorMode('dsl')}
                  className={`inline-flex items-center gap-1.5 rounded px-2.5 py-1 text-xs font-medium ${
                    state.editorMode === 'dsl'
                      ? 'bg-indigo-600/25 text-indigo-200'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <Code2 className="h-3.5 w-3.5" />
                  JSON-DSL
                </button>
              </div>
            </div>
          )}

          <div className="flex-1 min-h-0">
            {state.activeTab === 'variables' ? (
              <VariablesPanel
                baseHost={state.baseHost}
                isPaginated={state.isPaginated}
                previousPrice={state.previousPrice}
                variablesText={state.variablesText}
                variablesParseError={state.variablesParseError}
                onChangeBaseHost={actions.setBaseHost}
                onChangePaginated={actions.setIsPaginated}
                onChangePreviousPrice={actions.setPreviousPrice}
                onChangeVariablesText={actions.setVariablesText}
              />
            ) : state.editorMode === 'inspector' ? (
              <PropertyInspector
                layerKey={activeLayerKey}
                rootLabel={rootLabel}
                rootNode={rootNode}
                selectedPath={state.selectedBlockPath}
                target={state.selectedBlockTarget}
                vocab={state.vocab}
                rules={state.rules}
                allEntities={state.allEntities}
                availableVariables={state.availableVariables}
                arrayVariables={state.arrayVariables}
                activeRepeatSource={state.activeRepeatSource}
                compiledJsonLd={state.compileOutcome?.compiled_jsonld}
                onSelectPath={actions.selectBlockPath}
                onUpdateScalarField={actions.updateSelectedScalarField}
                onDeleteScalarField={actions.deleteSelectedScalarField}
                onUpdateMeta={actions.updateSelectedBlockMeta}
                onAddNestedBlock={actions.addNestedBlock}
                onJumpToIdRef={actions.jumpToIdRef}
              />
            ) : (
              <JsonDslEditor doc={state.activeDoc} onReplaceDoc={actions.replaceActiveDoc} />
            )}
          </div>
        </main>

        <OutputPanel
          compileOutcome={state.compileOutcome}
          compileError={state.compileError}
          collapsed={outputCollapsed}
          onToggleCollapse={() => setOutputCollapsed((v) => !v)}
          onSelectDiagnostic={actions.jumpToDiagnostic}
          onQuickAddField={actions.quickAddFieldFromDiagnostic}
        />
      </div>

      <ImportJsonLdDialog
        open={importOpen}
        onClose={() => setImportOpen(false)}
        onImport={actions.importNodesIntoActiveLayer}
      />
    </div>
  );
}
