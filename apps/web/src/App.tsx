import { Code2, SlidersHorizontal } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
import { mergeArrayVariablesWithDiscovery } from './domain/vocabHelpers';
import { useApiSync } from './state/useApiSync';
import { useColorScheme } from './state/useColorScheme';
import { useSchemaWorkspace } from './state/useSchemaWorkspace';

export function App() {
  const { state, actions } = useSchemaWorkspace();
  const apiSync = useApiSync();
  const { resolvedScheme, monacoTheme, toggleColorScheme } = useColorScheme();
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
    if (!selected) return;
    actions.setOverrideDoc(selected.overrideDoc);
    if (
      selected.entity.variables_mirror &&
      Object.keys(selected.entity.variables_mirror).length > 0
    ) {
      actions.setVariablesText(JSON.stringify(selected.entity.variables_mirror, null, 2));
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
      <div className="flex h-screen items-center justify-center bg-notion-bg p-6 text-sm text-notion-red">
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

  const mergedArrayVariables = useMemo(
    () => mergeArrayVariablesWithDiscovery(state.arrayVariables, apiSync.discovery),
    [state.arrayVariables, apiSync.discovery],
  );
  const totalVariablesCount = useMemo(() => {
    const keys = new Set(state.availableVariables);
    for (const f of apiSync.discovery?.fields ?? []) {
      keys.add(f.key);
    }
    return keys.size;
  }, [state.availableVariables, apiSync.discovery]);

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-notion-bg text-notion-text">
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
        colorScheme={resolvedScheme}
        onToggleTheme={toggleColorScheme}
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
          variablesCount={totalVariablesCount}
          discovery={apiSync.discovery}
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

        <main className="flex flex-1 min-w-0 flex-col bg-notion-bg">
          {state.activeTab !== 'variables' && (
            <div className="flex items-center justify-between gap-2 border-b border-notion-border bg-notion-bg px-4 py-1.5">
              <div className="flex min-w-0 items-center gap-2">
                <span className="shrink-0 text-xs text-notion-muted">Слой</span>
                <span
                  className={`shrink-0 rounded px-1.5 py-0.5 font-mono text-[10px] font-medium uppercase ${LAYER_META[activeLayerKey].badgeClass}`}
                >
                  {activeLayerKey}
                </span>
                <span className="text-notion-muted">/</span>
                <span
                  title={scopeSummary}
                  className={`truncate font-mono text-[11px] ${
                    activeLayerKey === 'override' ? 'text-notion-amber' : 'text-notion-secondary'
                  }`}
                >
                  {scopeSummary}
                </span>
              </div>
              <div className="flex shrink-0 rounded-[5px] border border-notion-border bg-notion-subtle p-0.5">
                <button
                  type="button"
                  onClick={() => actions.setEditorMode('inspector')}
                  className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-[4px] px-2.5 py-0.5 text-xs font-medium transition ${
                    state.editorMode === 'inspector'
                      ? 'bg-notion-elevated text-notion-text shadow-xs'
                      : 'text-notion-secondary hover:text-notion-text'
                  }`}
                >
                  <SlidersHorizontal className="h-3.5 w-3.5" />
                  Поля
                </button>
                <button
                  type="button"
                  onClick={() => actions.setEditorMode('dsl')}
                  className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-[4px] px-2.5 py-0.5 text-xs font-medium transition ${
                    state.editorMode === 'dsl'
                      ? 'bg-notion-elevated text-notion-text shadow-xs'
                      : 'text-notion-secondary hover:text-notion-text'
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
                discovery={apiSync.discovery}
                hasProject={Boolean(apiSync.project)}
                monacoTheme={monacoTheme}
                onRefreshDiscovery={() => {
                  void apiSync.refreshDiscovery();
                }}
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
                arrayVariables={mergedArrayVariables}
                discovery={apiSync.discovery}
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
              <JsonDslEditor
                doc={state.activeDoc}
                monacoTheme={monacoTheme}
                onReplaceDoc={actions.replaceActiveDoc}
              />
            )}
          </div>
        </main>

        <OutputPanel
          compileOutcome={state.compileOutcome}
          compileError={state.compileError}
          collapsed={outputCollapsed}
          activeTab={outputTab}
          monacoTheme={monacoTheme}
          onChangeTab={setOutputTab}
          activeLkgVersion={apiSync.activeLkgVersion}
          releasesPanel={
            <ReleasesPanel
              apiOnline={apiSync.apiOnline}
              busy={apiSync.busy}
              blocked={state.compileOutcome?.status === 'blocked'}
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
