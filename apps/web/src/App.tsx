import { Code2, SlidersHorizontal } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { DevModeDrawer } from './components/DevModeDrawer';
import { HeaderBar } from './components/HeaderBar';
import { ImportJsonLdDialog } from './components/ImportJsonLdDialog';
import { JsonDslEditor } from './components/JsonDslEditor';
import { LayerGuideModal } from './components/LayerGuideModal';
import { LayerSidebar } from './components/LayerSidebar';
import { NewProjectModal } from './components/NewProjectModal';
import { OutputPanel, type PreviewTab } from './components/OutputPanel';
import { PropertyInspector } from './components/PropertyInspector';
import { ReleasesPanel } from './components/ReleasesPanel';
import { VariablesPanel } from './components/VariablesPanel';
import { LAYER_META } from './domain/layerMeta';
import { BLUEPRINT_PRESETS } from './domain/presets';
import { useApiSync } from './state/useApiSync';
import { useSchemaWorkspace } from './state/useSchemaWorkspace';

export function App() {
  const { state, actions } = useSchemaWorkspace();
  const apiSync = useApiSync();
  const [importOpen, setImportOpen] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);
  const [newProjectOpen, setNewProjectOpen] = useState(false);
  const [devModeOpen, setDevModeOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [outputCollapsed, setOutputCollapsed] = useState(false);
  const [outputTab, setOutputTab] = useState<PreviewTab>('jsonld');

  const handlePublish = async () => {
    let parsedVars: Record<string, unknown> = {};
    try {
      const parsed = JSON.parse(state.variablesText);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        parsedVars = parsed as Record<string, unknown>;
      }
    } catch {
      parsedVars = {};
    }

    const currentPreset = BLUEPRINT_PRESETS.find((p) => p.id === state.presetId);
    setOutputCollapsed(false);
    setOutputTab('releases');
    await apiSync.publishWorkspace({
      presetName: state.activeTemplate.name || currentPreset?.name || state.presetId,
      matchRule: state.activeTemplate.matchRule,
      baseHost: state.baseHost,
      isPaginated: state.isPaginated,
      globalDoc: state.globalDoc,
      templateDoc: state.templateDoc,
      overrideDoc: state.overrideDoc,
      variables: parsedVars,
    });
  };

  const handleSelectProject = useCallback(
    async (projectId: string) => {
      const loaded = await apiSync.loadProject(projectId);
      if (loaded) {
        actions.loadProjectWorkspace({
          baseHost: loaded.project.allowed_host,
          globalDoc: loaded.globalDoc,
          templates: loaded.templates,
          overrideDoc: loaded.overrideDoc,
          variables: loaded.variables,
        });
      }
    },
    [actions, apiSync],
  );

  const hydratedInitialRef = useRef(false);
  useEffect(() => {
    if (hydratedInitialRef.current || apiSync.projects.length === 0) return;
    hydratedInitialRef.current = true;
    void handleSelectProject(apiSync.projects[0].id);
  }, [apiSync.projects, handleSelectProject]);

  const handleSelectEntity = async (entityId: string) => {
    const selected = await apiSync.selectEntity(entityId);
    if (selected?.variables_mirror && Object.keys(selected.variables_mirror).length > 0) {
      actions.setVariablesText(JSON.stringify(selected.variables_mirror, null, 2));
    }
  };

  const handleCreateProject = async (input: {
    name: string;
    allowedHost: string;
    blueprint: (typeof BLUEPRINT_PRESETS)[number] | null;
  }) => {
    const created = await apiSync.createProjectFromBlueprint(input);
    if (created) {
      actions.loadProjectWorkspace({
        baseHost: created.project.allowed_host,
        globalDoc: created.globalDoc,
        templates: created.templates,
        overrideDoc: created.overrideDoc,
        variables: created.variables,
      });
      setNewProjectOpen(false);
    }
  };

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
  const activeTree =
    activeLayerKey === 'global'
      ? state.globalTree
      : activeLayerKey === 'template'
        ? state.templateTree
        : state.overrideTree;
  const rootTreeNode = activeTree.find((n) => n.path.nodeId === state.selectedBlockPath?.nodeId);
  const rootNode = state.activeDoc.nodes.find((n) => n.id === state.selectedBlockPath?.nodeId);
  const rootLabel = rootTreeNode?.label ?? state.selectedBlockPath?.nodeId ?? 'Элемент';
  const scopeSummary =
    activeLayerKey === 'global'
      ? `Весь сайт · ${state.baseHost}`
      : activeLayerKey === 'override'
        ? `URL · ${state.pageUrl}`
        : `Шаблон «${state.activeTemplate.name}» · ${state.activeTemplate.matchRule}`;

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-slate-950 text-slate-100">
      <HeaderBar
        ready={state.ready}
        apiOnline={apiSync.apiOnline}
        publishing={apiSync.busy}
        activeLkgVersion={apiSync.activeLkgVersion}
        projects={apiSync.projects}
        activeProjectId={apiSync.project?.id ?? null}
        baseHost={state.baseHost}
        compileOutcome={state.compileOutcome}
        copied={copied}
        devModeOpen={devModeOpen}
        onSelectProject={handleSelectProject}
        onOpenNewProject={() => setNewProjectOpen(true)}
        onOpenImport={() => setImportOpen(true)}
        onOpenGuide={() => setGuideOpen(true)}
        onToggleDevMode={() => setDevModeOpen((v) => !v)}
        onPublish={handlePublish}
        onCopyScript={handleCopyScript}
        onDownloadHtml={handleDownloadHtml}
      />

      <div className="flex flex-1 min-h-0">
        <LayerSidebar
          activeTab={state.activeTab}
          globalTree={state.globalTree}
          templateTrees={state.templateTrees}
          activeTemplateId={state.activeTemplate.id}
          overrideTree={state.overrideTree}
          globalNodes={state.globalDoc.nodes}
          templateNodes={state.templateDoc.nodes}
          baseHost={state.baseHost}
          pageUrl={state.pageUrl}
          variablesCount={state.availableVariables.length}
          selectedBlockPath={state.selectedBlockPath}
          onSwitchTab={actions.switchTab}
          onSelectLayerBlock={actions.selectLayerBlock}
          onSelectTemplate={actions.selectTemplate}
          onSelectTemplateBlock={actions.selectTemplateBlock}
          onAddTemplate={actions.addTemplate}
          onUpdateTemplateMeta={actions.updateTemplateMeta}
          onDeleteTemplate={actions.deleteTemplate}
          onAddNodeToLayer={actions.addNodeToLayer}
          onAddNodeToTemplate={actions.addNodeToTemplate}
          onAddOverrideForTarget={actions.addOverrideForTarget}
          onDeleteBlockInLayer={actions.deleteBlockInLayer}
          onDeleteBlockInTemplate={actions.deleteBlockInTemplate}
          onChangePageUrl={actions.setPageUrl}
          onJumpToIdRef={actions.jumpToIdRef}
          onOpenGuide={() => setGuideOpen(true)}
        />

        <main className="flex flex-1 min-w-0 flex-col bg-slate-950">
          {state.activeTab !== 'variables' && (
            <div className="flex items-center justify-between gap-2 border-b border-slate-800 bg-slate-900/40 px-4 py-1.5">
              <div className="flex min-w-0 items-center gap-2">
                <span className="shrink-0 text-xs font-medium text-slate-300">Поля · Слой</span>
                <span
                  className={`shrink-0 rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase ${LAYER_META[activeLayerKey].badgeClass}`}
                >
                  {activeLayerKey}
                </span>
                <span
                  title={scopeSummary}
                  className={`truncate font-mono text-[11px] ${
                    activeLayerKey === 'override' ? 'text-amber-300' : 'text-slate-400'
                  }`}
                >
                  {scopeSummary}
                </span>
              </div>
              <div className="flex shrink-0 rounded-md border border-slate-800 bg-slate-900 p-0.5">
                <button
                  type="button"
                  onClick={() => actions.setEditorMode('inspector')}
                  className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded px-2.5 py-1 text-xs font-medium ${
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
                  className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded px-2.5 py-1 text-xs font-medium ${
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
                vocab={state.vocab}
                rules={state.rules}
                allEntities={state.allEntities}
                availableVariables={state.availableVariables}
                arrayVariables={state.arrayVariables}
                compiledJsonLd={state.compileOutcome?.compiled_jsonld}
                onSelectPath={actions.selectBlockPath}
                onUpdateFieldAtPath={actions.updateFieldAtPath}
                onDeleteFieldAtPath={actions.deleteFieldAtPath}
                onUpdateMetaAtPath={actions.updateMetaAtPath}
                onAddNestedBlock={actions.addNestedBlock}
                onDeleteBlock={actions.deleteBlock}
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
          activeTab={outputTab}
          onChangeTab={setOutputTab}
          activeLkgVersion={apiSync.activeLkgVersion}
          releasesPanel={
            <ReleasesPanel
              apiOnline={apiSync.apiOnline}
              busy={apiSync.busy}
              error={apiSync.error}
              project={apiSync.project}
              credentials={apiSync.credentials}
              entities={apiSync.entities}
              activeEntityId={apiSync.entity?.id ?? null}
              snapshots={apiSync.snapshots}
              activeLkgSnapshotId={apiSync.activeLkgSnapshotId}
              lastPublish={apiSync.lastPublish}
              diff={apiSync.diff}
              defaultHost={state.baseHost}
              onRefreshHealth={apiSync.refreshHealth}
              onSelectEntity={handleSelectEntity}
              onPublish={handlePublish}
              onRotateCredentials={apiSync.rotateCredentials}
              onLoadDiff={apiSync.loadDiff}
              onRollback={apiSync.rollbackTo}
            />
          }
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

      <LayerGuideModal
        open={guideOpen}
        activeTab={state.activeTab}
        onClose={() => setGuideOpen(false)}
        onSelectTab={actions.switchTab}
      />

      <NewProjectModal
        open={newProjectOpen}
        presets={BLUEPRINT_PRESETS}
        busy={apiSync.busy}
        error={apiSync.error}
        onClose={() => setNewProjectOpen(false)}
        onCreate={handleCreateProject}
      />

      <DevModeDrawer
        open={devModeOpen}
        apiOnline={apiSync.apiOnline}
        onClose={() => setDevModeOpen(false)}
      />
    </div>
  );
}
