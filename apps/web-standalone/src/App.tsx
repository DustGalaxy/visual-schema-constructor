import { Code2, SlidersHorizontal } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { HeaderBar } from './components/HeaderBar';
import { ImportJsonLdDialog } from './components/ImportJsonLdDialog';
import { JsonDslEditor } from './components/JsonDslEditor';
import { LayerGuideModal } from './components/LayerGuideModal';
import { LayerSidebar } from './components/LayerSidebar';
import { NewProjectModal } from './components/NewProjectModal';
import { OutputPanel, type PreviewTab } from './components/OutputPanel';
import { PropertyInspector } from './components/PropertyInspector';
import { ReleasesPanel, type WpPushFeedback } from './components/ReleasesPanel';
import { VariablesPanel } from './components/VariablesPanel';
import { LAYER_META } from './domain/layerMeta';
import type { LocalProjectRecord, SnapshotDiff } from './domain/localProject';
import { BLUEPRINT_PRESETS } from './domain/presets';
import { pushViaPluginWebhook, pushViaWpRestApi } from './engine/wpDirectPush';
import { useColorScheme } from './state/useColorScheme';
import {
  useEphemeralWpSession,
  type EphemeralWpCredentials,
} from './state/useEphemeralWpSession';
import { useLocalProjects } from './state/useLocalProjects';
import { useSchemaWorkspace } from './state/useSchemaWorkspace';

export function App() {
  const { state, actions } = useSchemaWorkspace();
  const localProjects = useLocalProjects();
  const wpSession = useEphemeralWpSession();
  const { resolvedScheme, monacoTheme, toggleColorScheme } = useColorScheme();

  const [importOpen, setImportOpen] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);
  const [newProjectOpen, setNewProjectOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [outputCollapsed, setOutputCollapsed] = useState(false);
  const [outputTab, setOutputTab] = useState<PreviewTab>('jsonld');
  const [diff, setDiff] = useState<SnapshotDiff | null>(null);
  const [wpPushing, setWpPushing] = useState(false);
  const [wpFeedback, setWpFeedback] = useState<WpPushFeedback | null>(null);

  const hydrateFromProject = useCallback(
    (proj: LocalProjectRecord) => {
      actions.loadProjectWorkspace({
        baseHost: proj.allowed_host,
        globalDoc: proj.globalDoc,
        templates: proj.templates,
        overrideDoc: proj.overrideDoc,
        variables: proj.variables,
      });
      actions.setPageUrl(proj.page_url);
      actions.setIsPaginated(proj.isPaginated);
      actions.setPreviousPrice(proj.previousPrice !== null ? String(proj.previousPrice) : '');
      if (proj.snapshots.length >= 2) {
        setDiff(
          localProjects.computeDiff(proj.snapshots[1].version, proj.snapshots[0].version),
        );
      } else {
        setDiff(null);
      }
      setWpFeedback(null);
    },
    [actions, localProjects],
  );

  const hydratedInitialRef = useRef(false);
  useEffect(() => {
    if (hydratedInitialRef.current || !localProjects.activeProject) return;
    hydratedInitialRef.current = true;
    hydrateFromProject(localProjects.activeProject);
  }, [localProjects.activeProject, hydrateFromProject]);

  // Auto-save active workspace edits into browser localStorage (debounced).
  useEffect(() => {
    if (!hydratedInitialRef.current || !localProjects.activeProject) return;
    const timer = window.setTimeout(() => {
      let parsedVars: Record<string, unknown> = {};
      try {
        const parsed = JSON.parse(state.variablesText);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          parsedVars = parsed as Record<string, unknown>;
        }
      } catch {
        parsedVars = localProjects.activeProject?.variables ?? {};
      }
      const prevPriceNum =
        state.previousPrice.trim() !== '' && Number.isFinite(Number(state.previousPrice))
          ? Number(state.previousPrice)
          : null;

      localProjects.syncActiveWorkspace({
        allowed_host: state.baseHost,
        page_url: state.pageUrl,
        globalDoc: state.globalDoc,
        templates: state.templates,
        activeTemplateId: state.activeTemplate.id,
        overrideDoc: state.overrideDoc,
        variables: parsedVars,
        isPaginated: state.isPaginated,
        previousPrice: prevPriceNum,
      });
    }, 350);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    state.baseHost,
    state.pageUrl,
    state.globalDoc,
    state.templates,
    state.activeTemplate.id,
    state.overrideDoc,
    state.variablesText,
    state.isPaginated,
    state.previousPrice,
  ]);

  const handleSelectProject = (projectId: string) => {
    const selected = localProjects.selectProject(projectId);
    if (selected) hydrateFromProject(selected);
  };

  const handleCreateProject = async (input: {
    name: string;
    allowedHost: string;
    blueprint: (typeof BLUEPRINT_PRESETS)[number] | null;
  }) => {
    const created = localProjects.createProject(input);
    hydrateFromProject(created);
    setNewProjectOpen(false);
  };

  const handleSaveProjectFile = () => {
    const exported = localProjects.exportProjectFile();
    if (!exported) return;
    const blob = new Blob([exported.content], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = exported.filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleOpenProjectFile = async (file: File) => {
    const text = await file.text();
    const imported = localProjects.importProjectFile(text);
    if (imported) hydrateFromProject(imported);
    setOutputCollapsed(false);
    setOutputTab('releases');
  };

  const handlePublishLocal = () => {
    setOutputCollapsed(false);
    setOutputTab('releases');
    const snap = localProjects.publishLocalSnapshot(state.compileOutcome);
    if (snap && localProjects.activeProject && localProjects.activeProject.snapshots.length >= 1) {
      const prevSnap = localProjects.activeProject.snapshots[0];
      if (prevSnap) {
        const nextDiff = localProjects.computeDiff(prevSnap.version, snap.version);
        if (nextDiff) setDiff(nextDiff);
      }
    }
  };

  const handleLoadDiff = (fromVer: number, toVer: number) => {
    setDiff(localProjects.computeDiff(fromVer, toVer));
  };

  const handlePushToWordPress = async (creds: EphemeralWpCredentials) => {
    const project = localProjects.activeProject;
    if (!project) return;
    const activeLkg =
      project.snapshots.find((s) => s.id === project.activeLkgSnapshotId) ??
      project.snapshots[0] ??
      null;
    if (!activeLkg) {
      setWpFeedback({ ok: false, message: 'Сначала сохраните локальный релиз (LKG).' });
      return;
    }

    setWpPushing(true);
    setWpFeedback(null);
    try {
      const canonicalUrl = state.pageUrl.startsWith('http')
        ? state.pageUrl
        : `https://${state.baseHost}${state.pageUrl.startsWith('/') ? '' : '/'}${state.pageUrl}`;
      const result =
        creds.mode === 'plugin'
          ? await pushViaPluginWebhook({
              webhookUrl: creds.webhookUrl,
              hmacSecret: creds.hmacSecret,
              projectId: project.id,
              sourceId: creds.sourceId,
              canonicalUrl,
              version: activeLkg.version,
              sha256: activeLkg.sha256,
              renderedScript: activeLkg.rendered_script,
            })
          : await pushViaWpRestApi({
              siteUrl: creds.siteUrl,
              username: creds.username,
              appPassword: creds.appPassword,
              postType: creds.postType,
              postId: creds.postId,
              renderedScript: activeLkg.rendered_script,
            });
      setWpFeedback({ ok: result.ok, message: result.message });
    } finally {
      setWpPushing(false);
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
    a.download = `${state.baseHost || 'schema'}-schema.html`;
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

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-notion-bg text-notion-text">
      <HeaderBar
        ready={state.ready}
        activeLkgVersion={localProjects.activeLkgVersion}
        projects={localProjects.projects}
        activeProjectId={localProjects.activeProject?.id ?? null}
        baseHost={state.baseHost}
        compileOutcome={state.compileOutcome}
        copied={copied}
        colorScheme={resolvedScheme}
        onToggleTheme={toggleColorScheme}
        onSelectProject={handleSelectProject}
        onOpenNewProject={() => setNewProjectOpen(true)}
        onOpenProjectFile={(file) => {
          void handleOpenProjectFile(file);
        }}
        onSaveProjectFile={handleSaveProjectFile}
        onOpenImport={() => setImportOpen(true)}
        onOpenGuide={() => setGuideOpen(true)}
        onPublishLocal={handlePublishLocal}
        onCopyScript={handleCopyScript}
        onDownloadHtml={handleDownloadHtml}
      />

      <div className="flex min-h-0 flex-1">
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

        <main className="flex min-w-0 flex-1 flex-col bg-notion-bg">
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

          <div className="min-h-0 flex-1">
            {state.activeTab === 'variables' ? (
              <VariablesPanel
                baseHost={state.baseHost}
                isPaginated={state.isPaginated}
                previousPrice={state.previousPrice}
                variablesText={state.variablesText}
                variablesParseError={state.variablesParseError}
                monacoTheme={monacoTheme}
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
          activeLkgVersion={localProjects.activeLkgVersion}
          releasesPanel={
            <ReleasesPanel
              projectId={localProjects.activeProject?.id ?? null}
              projectHost={state.baseHost}
              pageUrl={state.pageUrl}
              blocked={state.compileOutcome?.status === 'blocked'}
              error={localProjects.lastError}
              notice={localProjects.lastNotice}
              snapshots={localProjects.activeProject?.snapshots ?? []}
              activeLkgSnapshotId={localProjects.activeProject?.activeLkgSnapshotId ?? null}
              diff={diff}
              wpCredentials={wpSession.credentials}
              wpRemainingSeconds={wpSession.remainingSeconds}
              wpPushing={wpPushing}
              wpFeedback={wpFeedback}
              onPublishLocal={handlePublishLocal}
              onSaveProjectFile={handleSaveProjectFile}
              onCopyScript={handleCopyScript}
              onDownloadHtml={handleDownloadHtml}
              onLoadDiff={handleLoadDiff}
              onRollback={(snapshotId) => {
                localProjects.rollbackLocalSnapshot(snapshotId);
              }}
              onSaveWpSession={wpSession.setSessionCredentials}
              onClearWpSession={() => {
                wpSession.clearSession();
                setWpFeedback(null);
              }}
              onPushToWordPress={(creds) => {
                void handlePushToWordPress(creds);
              }}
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
        busy={false}
        error={localProjects.lastError}
        onClose={() => setNewProjectOpen(false)}
        onCreate={handleCreateProject}
      />
    </div>
  );
}
