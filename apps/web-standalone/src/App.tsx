import { Code2, PanelLeft, PanelRight, SlidersHorizontal } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { HeaderBar } from './components/HeaderBar';
import { ImportJsonLdDialog } from './components/ImportJsonLdDialog';
import { JsonDslEditor } from './components/JsonDslEditor';
import { LayerGuideModal } from './components/LayerGuideModal';
import { LayerSidebar } from './components/LayerSidebar';
import { NewProjectModal } from './components/NewProjectModal';
import { OutputPanel, type PreviewTab } from './components/OutputPanel';
import { PropertyInspector } from './components/PropertyInspector';
import { ReleasesPanel, type WpPushFeedback, type WpSampleCheckRow } from './components/ReleasesPanel';
import { VariablesPanel } from './components/VariablesPanel';
import { LAYER_META } from './domain/layerMeta';
import type { LocalProjectRecord, SiteMode, SnapshotDiff } from './domain/localProject';
import { BLUEPRINT_PRESETS } from './domain/presets';
import { compileAndValidate } from './engine/schemaEngine';
import {
  fetchSamplePagesViaPluginWebhook,
  pushProjectViaPluginWebhook,
  pushViaPluginWebhook,
  pushViaWpRestApi,
} from './engine/wpDirectPush';
import { useColorScheme } from './state/useColorScheme';
import {
  useEphemeralWpSession,
  type EphemeralWpCredentials,
} from './state/useEphemeralWpSession';
import { useLocalProjects } from './state/useLocalProjects';
import { usePanelLayout } from './state/usePanelLayout';
import { useSchemaWorkspace } from './state/useSchemaWorkspace';
import { useTypographySettings } from './state/useTypographySettings';

export function App() {
  const localProjects = useLocalProjects();
  const siteMode: SiteMode = localProjects.activeProject?.siteMode ?? 'cms';
  const activeLkgJsonLd = useMemo(() => {
    const project = localProjects.activeProject;
    if (!project) return null;
    const snap =
      project.snapshots.find((s) => s.id === project.activeLkgSnapshotId) ??
      project.snapshots[0];
    return snap && snap.compiled_jsonld && typeof snap.compiled_jsonld === 'object'
      ? (snap.compiled_jsonld as Record<string, unknown>)
      : null;
  }, [localProjects.activeProject]);
  const { state, actions } = useSchemaWorkspace(siteMode, activeLkgJsonLd);
  const wpSession = useEphemeralWpSession();
  const { resolvedScheme, monacoTheme, toggleColorScheme } = useColorScheme();
  const typography = useTypographySettings();
  const panelLayout = usePanelLayout();

  const [leftDrawerOpen, setLeftDrawerOpen] = useState(false);
  const [rightDrawerOpen, setRightDrawerOpen] = useState(false);

  const [importOpen, setImportOpen] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);
  const [newProjectOpen, setNewProjectOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [outputCollapsed, setOutputCollapsed] = useState(false);
  const [outputTab, setOutputTab] = useState<PreviewTab>('jsonld');
  const [gateExpandSignal, setGateExpandSignal] = useState(0);
  const [diff, setDiff] = useState<SnapshotDiff | null>(null);
  const [wpPushing, setWpPushing] = useState(false);
  const [wpFeedback, setWpFeedback] = useState<WpPushFeedback | null>(null);
  const [wpSampling, setWpSampling] = useState(false);
  const [wpSampleRows, setWpSampleRows] = useState<WpSampleCheckRow[] | null>(null);

  const hydrateFromProject = useCallback(
    (proj: LocalProjectRecord) => {
      actions.loadProjectWorkspace({
        baseHost: proj.allowed_host,
        globalDoc: proj.globalDoc,
        templates: proj.templates,
        activeTemplateId: proj.activeTemplateId,
        overrideDoc: proj.overrideDoc,
        variables: proj.variables,
      });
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

  const handleDeleteActiveProject = () => {
    const activeId = localProjects.activeProject?.id;
    if (!activeId) return;
    const next = localProjects.deleteProject(activeId);
    if (next) hydrateFromProject(next);
  };

  const filteredVariables = useMemo(
    () =>
      siteMode === 'static'
        ? state.availableVariables.filter(
            (v) => !v.startsWith('wp.') && !v.startsWith('wc.') && !v.startsWith('acf.'),
          )
        : state.availableVariables,
    [siteMode, state.availableVariables],
  );

  useEffect(() => {
    if (siteMode === 'static' && state.activeTab === 'override') {
      actions.switchTab('template');
    }
  }, [siteMode, state.activeTab, actions]);

  useEffect(() => {
    if (panelLayout.isCompactViewport) {
      setLeftDrawerOpen(false);
      setRightDrawerOpen(false);
    }
  }, [panelLayout.isCompactViewport]);

  const handleCreateProject = async (input: {
    name: string;
    allowedHost: string;
    siteMode: SiteMode;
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

    let parsedVars: Record<string, unknown> = {};
    try {
      const candidate = JSON.parse(state.variablesText || '{}') as unknown;
      if (candidate && typeof candidate === 'object' && !Array.isArray(candidate)) {
        parsedVars = candidate as Record<string, unknown>;
      }
    } catch {
      parsedVars = localProjects.activeProject?.variables ?? {};
    }
    const prevPriceNum =
      state.previousPrice.trim() !== '' && Number.isFinite(Number(state.previousPrice))
        ? Number(state.previousPrice)
        : null;

    const liveWorkspace = {
      allowed_host: state.baseHost,
      page_url: state.pageUrl,
      globalDoc: state.globalDoc,
      templates: state.templates,
      activeTemplateId: state.activeTemplate.id,
      overrideDoc: state.overrideDoc,
      variables: parsedVars,
      isPaginated: state.isPaginated,
      previousPrice: prevPriceNum,
    };

    const prevLatest = localProjects.activeProject?.snapshots[0] ?? null;
    const snap = localProjects.publishLocalSnapshot(state.compileOutcome, liveWorkspace);
    if (snap && prevLatest) {
      setDiff({
        from_version: prevLatest.version,
        to_version: snap.version,
        lines: [],
      });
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

  const handlePublishProjectToWordPress = async (creds: EphemeralWpCredentials) => {
    const project = localProjects.activeProject;
    if (!project || creds.mode !== 'plugin') return;
    setWpPushing(true);
    setWpFeedback(null);
    try {
      let parsedVars: Record<string, unknown> = project.variables;
      try {
        const parsed = JSON.parse(state.variablesText || '{}') as unknown;
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          parsedVars = parsed as Record<string, unknown>;
        }
      } catch {
        // keep last valid vars
      }
      const result = await pushProjectViaPluginWebhook({
        webhookUrl: creds.webhookUrl,
        hmacSecret: creds.hmacSecret,
        project: {
          id: project.id,
          name: project.name,
          allowed_host: state.baseHost || project.allowed_host,
          globalDoc: state.globalDoc,
          templates: state.templates,
          overrideDoc: state.overrideDoc,
          variables: parsedVars,
        },
      });
      setWpFeedback({ ok: result.ok, message: result.message });
    } finally {
      setWpPushing(false);
    }
  };

  const handleCheckSamplePages = async (creds: EphemeralWpCredentials) => {
    if (creds.mode !== 'plugin') return;
    setWpSampling(true);
    setWpFeedback(null);
    try {
      const result = await fetchSamplePagesViaPluginWebhook({
        webhookUrl: creds.webhookUrl,
        hmacSecret: creds.hmacSecret,
        limit: 20,
      });
      if (!result.ok) {
        setWpFeedback({ ok: false, message: result.message });
        return;
      }
      const rows: WpSampleCheckRow[] = result.pages.map((page) => {
        const matchedTpl =
          state.templates.find((t) => t.id === page.matched_template_id) ??
          state.activeTemplate;
        try {
          const outcome = compileAndValidate({
            global: state.globalDoc,
            template: matchedTpl.doc,
            override_doc: state.overrideDoc,
            variables: { ...page.fields },
            base_host: state.baseHost.trim() || null,
            is_paginated: false,
            previous_price: null,
          });
          const errorCount = outcome.diagnostics.filter((d) => d.severity === 'error').length;
          const warningCount = outcome.diagnostics.filter((d) => d.severity === 'warning').length;
          return {
            url: page.url,
            templateName: page.matched_template_name ?? matchedTpl.name,
            errorCount,
            warningCount,
          };
        } catch {
          return {
            url: page.url,
            templateName: page.matched_template_name ?? matchedTpl.name,
            errorCount: 1,
            warningCount: 0,
          };
        }
      });
      setWpSampleRows(rows);
      setWpFeedback({ ok: true, message: result.message });
    } finally {
      setWpSampling(false);
    }
  };

  const handleOpenDiagnostics = useCallback(() => {
    setOutputTab('jsonld');
    setGateExpandSignal((n) => n + 1);
    if (panelLayout.isCompactViewport) {
      setLeftDrawerOpen(false);
      setRightDrawerOpen(true);
    } else {
      setOutputCollapsed(false);
    }
  }, [panelLayout.isCompactViewport]);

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
        : siteMode === 'static'
          ? `Страница «${state.activeTemplate.name}» · ${state.activeTemplate.matchRule}`
          : `Шаблон «${state.activeTemplate.name}» · ${state.activeTemplate.matchRule}`;

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-notion-bg text-notion-text">
      <HeaderBar
        ready={state.ready}
        projects={localProjects.projects}
        activeProjectId={localProjects.activeProject?.id ?? null}
        baseHost={state.baseHost}
        compileOutcome={state.compileOutcome}
        copied={copied}
        colorScheme={resolvedScheme}
        siteMode={siteMode}
        uiFontSize={typography.uiFontSize}
        codeFontSize={typography.codeFontSize}
        onChangeSiteMode={localProjects.setActiveProjectSiteMode}
        onChangeUiFontSize={typography.setUiFontSize}
        onChangeCodeFontSize={typography.setCodeFontSize}
        onResetTypography={typography.resetTypography}
        onToggleTheme={toggleColorScheme}
        onSelectProject={handleSelectProject}
        onOpenNewProject={() => setNewProjectOpen(true)}
        onOpenProjectFile={(file) => {
          void handleOpenProjectFile(file);
        }}
        onSaveProjectFile={handleSaveProjectFile}
        onDeleteActiveProject={handleDeleteActiveProject}
        onOpenImport={() => setImportOpen(true)}
        onOpenGuide={() => setGuideOpen(true)}
        onPublishLocal={handlePublishLocal}
        onCopyScript={handleCopyScript}
        onDownloadHtml={handleDownloadHtml}
        onOpenDiagnostics={handleOpenDiagnostics}
      />

      <div className="relative flex min-h-0 flex-1">
        {/* Transparent overlay while dragging splitters so Monaco never swallows pointermove */}
        {panelLayout.dragMode && (
          <div
            className={`fixed inset-0 z-50 ${
              panelLayout.dragMode === 'gate' ? 'cursor-row-resize' : 'cursor-col-resize'
            }`}
          />
        )}

        {/* Compact viewport backdrop for overlay drawers */}
        {panelLayout.isCompactViewport && (leftDrawerOpen || rightDrawerOpen) && (
          <div
            onClick={() => {
              setLeftDrawerOpen(false);
              setRightDrawerOpen(false);
            }}
            className="absolute inset-0 z-30 bg-black/40 backdrop-blur-[1px]"
          />
        )}

        {(!panelLayout.isCompactViewport || leftDrawerOpen) && (
          <div
            className={
              panelLayout.isCompactViewport
                ? 'absolute inset-y-0 left-0 z-40 shadow-2xl'
                : 'flex shrink-0'
            }
          >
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
              variablesCount={filteredVariables.length}
              width={panelLayout.leftWidth}
              siteMode={siteMode}
              selectedBlockPath={state.selectedBlockPath}
              onSwitchTab={(tab) => {
                actions.switchTab(tab);
                if (panelLayout.isCompactViewport) setLeftDrawerOpen(false);
              }}
              onSelectLayerBlock={(layer, path) => {
                actions.selectLayerBlock(layer, path);
                if (panelLayout.isCompactViewport) setLeftDrawerOpen(false);
              }}
              onSelectTemplate={actions.selectTemplate}
              onSelectTemplateBlock={(tplId, path) => {
                actions.selectTemplateBlock(tplId, path);
                if (panelLayout.isCompactViewport) setLeftDrawerOpen(false);
              }}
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
            />
          </div>
        )}

        {!panelLayout.isCompactViewport && (
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label="Изменить ширину левой панели"
            title="Потяните, чтобы изменить ширину левой панели (двойной клик — сброс)"
            onPointerDown={panelLayout.startDragLeft}
            onDoubleClick={panelLayout.resetLeftWidth}
            className="w-1.5 shrink-0 cursor-col-resize bg-transparent transition-colors hover:bg-notion-accent/40 active:bg-notion-accent/60"
          />
        )}

        <main className="flex min-w-0 flex-1 flex-col bg-notion-bg">
          {(state.activeTab !== 'variables' || panelLayout.isCompactViewport) && (
            <div className="flex items-center justify-between gap-2 border-b border-notion-border bg-notion-bg px-3 py-1.5 xl:px-4">
              <div className="flex min-w-0 items-center gap-1.5">
                {panelLayout.isCompactViewport && (
                  <button
                    type="button"
                    aria-label="Открыть слои"
                    onClick={() => {
                      setRightDrawerOpen(false);
                      setLeftDrawerOpen((v) => !v);
                    }}
                    className="inline-flex h-7 shrink-0 items-center gap-1 rounded-[5px] border border-notion-border bg-notion-subtle px-2 text-xs font-medium text-notion-text hover:bg-notion-hover"
                  >
                    <PanelLeft className="h-3.5 w-3.5" />
                    <span>Слои</span>
                  </button>
                )}
                {state.activeTab !== 'variables' && (
                  <>
                    <span className="hidden shrink-0 text-xs text-notion-muted sm:inline">Слой</span>
                    <span
                      className={`shrink-0 rounded px-1.5 py-0.5 font-mono text-[0.625rem] font-medium uppercase ${LAYER_META[activeLayerKey].badgeClass}`}
                    >
                      {siteMode === 'static'
                        ? activeLayerKey === 'global'
                          ? 'ВЕСЬ САЙТ'
                          : 'СТРАНИЦА'
                        : activeLayerKey}
                    </span>
                    <span className="hidden text-notion-muted sm:inline">/</span>
                    <span
                      title={scopeSummary}
                      className={`truncate font-mono text-[0.6875rem] ${
                        activeLayerKey === 'override'
                          ? 'text-notion-amber'
                          : 'text-notion-secondary'
                      }`}
                    >
                      {scopeSummary}
                    </span>
                  </>
                )}
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                {state.activeTab !== 'variables' && (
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
                )}
                {panelLayout.isCompactViewport && (
                  <button
                    type="button"
                    aria-label="Открыть предпросмотр и релизы"
                    onClick={() => {
                      setLeftDrawerOpen(false);
                      setRightDrawerOpen((v) => !v);
                    }}
                    className="inline-flex h-7 shrink-0 items-center gap-1 rounded-[5px] border border-notion-border bg-notion-subtle px-2 text-xs font-medium text-notion-text hover:bg-notion-hover"
                  >
                    <PanelRight className="h-3.5 w-3.5" />
                    <span>JSON</span>
                  </button>
                )}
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
                siteMode={siteMode}
                monacoTheme={monacoTheme}
                codeFontSize={typography.codeFontSize}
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
                availableVariables={filteredVariables}
                arrayVariables={state.arrayVariables}
                siteMode={siteMode}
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
                codeFontSize={typography.codeFontSize}
                onReplaceDoc={actions.replaceActiveDoc}
              />
            )}
          </div>
        </main>

        {!panelLayout.isCompactViewport && !outputCollapsed && (
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label="Изменить ширину правой панели"
            title="Потяните, чтобы изменить ширину правой панели (двойной клик — сброс)"
            onPointerDown={panelLayout.startDragRight}
            onDoubleClick={panelLayout.resetRightWidth}
            className="w-1.5 shrink-0 cursor-col-resize bg-transparent transition-colors hover:bg-notion-accent/40 active:bg-notion-accent/60"
          />
        )}

        {(!panelLayout.isCompactViewport || rightDrawerOpen) && (
          <div
            className={
              panelLayout.isCompactViewport
                ? 'absolute inset-y-0 right-0 z-40 shadow-2xl'
                : 'flex shrink-0'
            }
          >
            <OutputPanel
              compileOutcome={state.compileOutcome}
              compileError={state.compileError}
              collapsed={panelLayout.isCompactViewport ? false : outputCollapsed}
              activeTab={outputTab}
              monacoTheme={monacoTheme}
              codeFontSize={typography.codeFontSize}
              width={panelLayout.rightWidth}
              gateHeight={panelLayout.gateHeight}
              onStartDragGate={panelLayout.startDragGate}
              onResetGateHeight={panelLayout.resetGateHeight}
              onChangeTab={setOutputTab}
              activeLkgVersion={localProjects.activeLkgVersion}
              gateExpandSignal={gateExpandSignal}
              releasesPanel={
                <ReleasesPanel
                  projectId={localProjects.activeProject?.id ?? null}
                  projectHost={state.baseHost}
                  pageUrl={state.pageUrl}
                  siteMode={siteMode}
                  blocked={state.compileOutcome?.status === 'blocked'}
                  error={localProjects.lastError}
                  notice={localProjects.lastNotice}
                  snapshots={localProjects.activeProject?.snapshots ?? []}
                  activeLkgSnapshotId={localProjects.activeProject?.activeLkgSnapshotId ?? null}
                  diff={diff}
                  codeFontSize={typography.codeFontSize}
                  wpCredentials={wpSession.credentials}
                  wpRemainingSeconds={wpSession.remainingSeconds}
                  wpPushing={wpPushing}
                  wpFeedback={wpFeedback}
                  wpSampleRows={wpSampleRows}
                  wpSampling={wpSampling}
                  onPublishLocal={handlePublishLocal}
                  onSaveProjectFile={handleSaveProjectFile}
                  onCopyScript={handleCopyScript}
                  onDownloadHtml={handleDownloadHtml}
                  onLoadDiff={handleLoadDiff}
                  onRollback={(snapshotId) => {
                    const res = localProjects.rollbackLocalSnapshot(snapshotId);
                    if (res?.restoredProject) {
                      hydrateFromProject(res.restoredProject);
                    }
                  }}
                  onSaveWpSession={wpSession.setSessionCredentials}
                  onClearWpSession={() => {
                    wpSession.clearSession();
                    setWpFeedback(null);
                  }}
                  onPushToWordPress={(creds) => {
                    void handlePushToWordPress(creds);
                  }}
                  onPublishProjectToWordPress={(creds) => {
                    void handlePublishProjectToWordPress(creds);
                  }}
                  onCheckSamplePages={(creds) => {
                    void handleCheckSamplePages(creds);
                  }}
                />
              }
              onToggleCollapse={() => {
                if (panelLayout.isCompactViewport) setRightDrawerOpen(false);
                else setOutputCollapsed((v) => !v);
              }}
              onSelectDiagnostic={actions.jumpToDiagnostic}
              onQuickAddField={actions.quickAddFieldFromDiagnostic}
            />
          </div>
        )}
      </div>

      <ImportJsonLdDialog
        open={importOpen}
        onClose={() => setImportOpen(false)}
        onImport={actions.importNodesIntoActiveLayer}
      />

      <LayerGuideModal
        open={guideOpen}
        activeTab={state.activeTab}
        siteMode={siteMode}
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
