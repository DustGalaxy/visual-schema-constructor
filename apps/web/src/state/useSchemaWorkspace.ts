import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  addNestedBlockAtPath,
  buildLayerBlockTree,
  deleteBlockAtPath,
  deleteBlockScalarField,
  findTargetNodeByIdRef,
  getBlockTarget,
  updateBlockMeta,
  updateBlockScalarField,
  type BlockPath,
  type BlockTarget,
  type BlockTreeNode,
} from '../domain/blockTree';
import { BLUEPRINT_PRESETS } from '../domain/presets';
import {
  extractVariableKeys,
  listAllLinkableEntities,
  type EntityRefOption,
} from '../domain/vocabHelpers';
import type {
  CompileOutcome,
  EditorMode,
  EditorTab,
  GraphDocument,
  LayerKey,
  NodeIr,
  RuleSet,
  SchemaVocab,
} from '../domain/types';
import {
  compileAndValidate,
  getRules,
  getVocab,
  initSchemaEngine,
} from '../engine/schemaEngine';

export interface SchemaWorkspaceState {
  ready: boolean;
  wasmError: string | null;
  vocab: SchemaVocab | null;
  rules: RuleSet | null;
  presetId: string;
  activeTab: EditorTab;
  editorMode: EditorMode;
  globalDoc: GraphDocument;
  templateDoc: GraphDocument;
  overrideDoc: GraphDocument;
  variablesText: string;
  variablesParseError: string | null;
  baseHost: string;
  isPaginated: boolean;
  previousPrice: string;
  selectedBlockPath: BlockPath | null;
  activeDoc: GraphDocument;
  blockTree: BlockTreeNode[];
  selectedBlockTarget: BlockTarget | null;
  allEntities: EntityRefOption[];
  availableVariables: string[];
  compileOutcome: CompileOutcome | null;
  compileError: string | null;
}

function firstNodePath(doc: GraphDocument): BlockPath | null {
  const first = doc.nodes[0];
  return first ? { nodeId: first.id, segments: [] } : null;
}

export function useSchemaWorkspace() {
  const initial = BLUEPRINT_PRESETS[0];

  const [ready, setReady] = useState(false);
  const [wasmError, setWasmError] = useState<string | null>(null);
  const [vocab, setVocab] = useState<SchemaVocab | null>(null);
  const [rules, setRules] = useState<RuleSet | null>(null);

  const [presetId, setPresetId] = useState(initial.id);
  const [activeTab, setActiveTab] = useState<EditorTab>('template');
  const [editorMode, setEditorMode] = useState<EditorMode>('inspector');

  const [globalDoc, setGlobalDoc] = useState<GraphDocument>(initial.global);
  const [templateDoc, setTemplateDoc] = useState<GraphDocument>(initial.template);
  const [overrideDoc, setOverrideDoc] = useState<GraphDocument>(initial.overrideDoc);
  const [variablesText, setVariablesText] = useState(() =>
    JSON.stringify(initial.variables, null, 2),
  );
  const [baseHost, setBaseHost] = useState(initial.baseHost);
  const [isPaginated, setIsPaginated] = useState(initial.isPaginated);
  const [previousPrice, setPreviousPrice] = useState(
    initial.previousPrice !== null ? String(initial.previousPrice) : '',
  );
  const [selectedBlockPath, setSelectedBlockPath] = useState<BlockPath | null>(() =>
    firstNodePath(initial.template),
  );

  useEffect(() => {
    let mounted = true;
    initSchemaEngine()
      .then(() => {
        if (!mounted) return;
        setVocab(getVocab());
        setRules(getRules());
        setReady(true);
      })
      .catch((err) => {
        if (!mounted) return;
        setWasmError(err instanceof Error ? err.message : String(err));
      });
    return () => {
      mounted = false;
    };
  }, []);

  const { parsedVariables, variablesParseError } = useMemo(() => {
    try {
      const parsed: unknown = JSON.parse(variablesText);
      if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
        return {
          parsedVariables: {} as Record<string, unknown>,
          variablesParseError: 'Variables must be a JSON object',
        };
      }
      return {
        parsedVariables: parsed as Record<string, unknown>,
        variablesParseError: null,
      };
    } catch (err) {
      return {
        parsedVariables: {} as Record<string, unknown>,
        variablesParseError: err instanceof Error ? err.message : String(err),
      };
    }
  }, [variablesText]);

  const activeLayerKey: LayerKey = activeTab === 'variables' ? 'template' : activeTab;

  const activeDoc = useMemo(() => {
    switch (activeLayerKey) {
      case 'global':
        return globalDoc;
      case 'template':
        return templateDoc;
      case 'override':
        return overrideDoc;
    }
  }, [activeLayerKey, globalDoc, templateDoc, overrideDoc]);

  const setActiveDoc = useCallback(
    (updater: (prev: GraphDocument) => GraphDocument) => {
      switch (activeLayerKey) {
        case 'global':
          setGlobalDoc(updater);
          break;
        case 'template':
          setTemplateDoc(updater);
          break;
        case 'override':
          setOverrideDoc(updater);
          break;
      }
    },
    [activeLayerKey],
  );

  const { compileOutcome, compileError } = useMemo(() => {
    if (!ready) {
      return { compileOutcome: null, compileError: null };
    }
    try {
      const prevNum = previousPrice.trim() ? Number(previousPrice) : null;
      const outcome = compileAndValidate({
        global: globalDoc,
        template: templateDoc,
        override_doc: overrideDoc,
        variables: parsedVariables,
        base_host: baseHost.trim() || null,
        is_paginated: isPaginated,
        previous_price: prevNum !== null && !Number.isNaN(prevNum) ? prevNum : null,
      });
      return { compileOutcome: outcome, compileError: null };
    } catch (err) {
      return {
        compileOutcome: null,
        compileError: err instanceof Error ? err.message : String(err),
      };
    }
  }, [
    ready,
    globalDoc,
    templateDoc,
    overrideDoc,
    parsedVariables,
    baseHost,
    isPaginated,
    previousPrice,
  ]);

  const blockTree = useMemo(
    () => buildLayerBlockTree(activeDoc, compileOutcome?.diagnostics ?? []),
    [activeDoc, compileOutcome],
  );

  const effectivePath = useMemo(() => {
    if (selectedBlockPath && getBlockTarget(activeDoc, selectedBlockPath)) {
      return selectedBlockPath;
    }
    return firstNodePath(activeDoc);
  }, [activeDoc, selectedBlockPath]);

  const selectedBlockTarget = useMemo(
    () => getBlockTarget(activeDoc, effectivePath),
    [activeDoc, effectivePath],
  );

  const allEntities = useMemo(
    () =>
      listAllLinkableEntities({
        global: globalDoc,
        template: templateDoc,
        override: overrideDoc,
      }),
    [globalDoc, templateDoc, overrideDoc],
  );

  const availableVariables = useMemo(
    () => extractVariableKeys(parsedVariables),
    [parsedVariables],
  );

  const selectPreset = useCallback((id: string) => {
    const found = BLUEPRINT_PRESETS.find((p) => p.id === id);
    if (!found) return;
    setPresetId(found.id);
    setGlobalDoc(found.global);
    setTemplateDoc(found.template);
    setOverrideDoc(found.overrideDoc);
    setVariablesText(JSON.stringify(found.variables, null, 2));
    setBaseHost(found.baseHost);
    setIsPaginated(found.isPaginated);
    setPreviousPrice(found.previousPrice !== null ? String(found.previousPrice) : '');
    setActiveTab('template');
    setSelectedBlockPath(firstNodePath(found.template));
  }, []);

  const switchTab = useCallback(
    (tab: EditorTab) => {
      setActiveTab(tab);
      if (tab !== 'variables') {
        const doc =
          tab === 'global' ? globalDoc : tab === 'template' ? templateDoc : overrideDoc;
        setSelectedBlockPath(firstNodePath(doc));
      }
    },
    [globalDoc, templateDoc, overrideDoc],
  );

  const addNode = useCallback(
    (schemaType: string) => {
      const id = `node_${schemaType.toLowerCase()}_${Date.now().toString(36).slice(-4)}`;
      const newNode: NodeIr = {
        id,
        '@id': `{{page.url}}#${schemaType.toLowerCase()}`,
        '@type': schemaType,
        fields: {
          name: '{{wp.post_title}}',
        },
      };
      setActiveDoc((prev) => ({
        ...prev,
        nodes: [...prev.nodes, newNode],
      }));
      setSelectedBlockPath({ nodeId: id, segments: [] });
    },
    [setActiveDoc],
  );

  const updateSelectedScalarField = useCallback(
    (key: string, value: unknown) => {
      if (!effectivePath) return;
      setActiveDoc((prev) => updateBlockScalarField(prev, effectivePath, key, value));
    },
    [effectivePath, setActiveDoc],
  );

  const deleteSelectedScalarField = useCallback(
    (key: string) => {
      if (!effectivePath) return;
      setActiveDoc((prev) => deleteBlockScalarField(prev, effectivePath, key));
    },
    [effectivePath, setActiveDoc],
  );

  const updateSelectedBlockMeta = useCallback(
    (patch: {
      '@type'?: string;
      '@id'?: string;
      disabled?: boolean;
      $if?: string;
      source?: string;
      onInvalid?: 'skip_warn' | 'fail';
      targetId?: string;
    }) => {
      if (!effectivePath) return;
      setActiveDoc((prev) => updateBlockMeta(prev, effectivePath, patch));
    },
    [effectivePath, setActiveDoc],
  );

  const addNestedBlock = useCallback(
    (parentPath: BlockPath, fieldKey: string, value: Record<string, unknown>) => {
      setActiveDoc((prev) => {
        const res = addNestedBlockAtPath(prev, parentPath, fieldKey, value);
        setSelectedBlockPath(res.childPath);
        return res.doc;
      });
    },
    [setActiveDoc],
  );

  const deleteBlock = useCallback(
    (path: BlockPath) => {
      setActiveDoc((prev) => deleteBlockAtPath(prev, path));
      if (effectivePath && effectivePath.nodeId === path.nodeId) {
        if (path.segments.length > 0) {
          setSelectedBlockPath({
            nodeId: path.nodeId,
            segments: path.segments.slice(0, -1),
          });
        } else {
          setSelectedBlockPath(null);
        }
      }
    },
    [effectivePath, setActiveDoc],
  );

  const jumpToIdRef = useCallback(
    (idRef: string) => {
      const target = findTargetNodeByIdRef(
        { global: globalDoc, template: templateDoc, override: overrideDoc },
        idRef,
      );
      if (!target) return;
      setActiveTab(target.layer);
      setEditorMode('inspector');
      setSelectedBlockPath({ nodeId: target.nodeId, segments: [] });
    },
    [globalDoc, templateDoc, overrideDoc],
  );

  const replaceActiveDoc = useCallback(
    (nextDoc: GraphDocument) => {
      setActiveDoc(() => nextDoc);
    },
    [setActiveDoc],
  );

  const importNodesIntoActiveLayer = useCallback(
    (nodes: NodeIr[]) => {
      if (nodes.length === 0) return;
      setActiveDoc((prev) => ({
        ...prev,
        nodes: [...prev.nodes, ...nodes],
      }));
      setSelectedBlockPath({ nodeId: nodes[0].id, segments: [] });
    },
    [setActiveDoc],
  );

  return {
    state: {
      ready,
      wasmError,
      vocab,
      rules,
      presetId,
      activeTab,
      editorMode,
      globalDoc,
      templateDoc,
      overrideDoc,
      variablesText,
      variablesParseError,
      baseHost,
      isPaginated,
      previousPrice,
      selectedBlockPath: effectivePath,
      activeDoc,
      blockTree,
      selectedBlockTarget,
      allEntities,
      availableVariables,
      compileOutcome,
      compileError,
    } satisfies SchemaWorkspaceState,
    actions: {
      selectPreset,
      switchTab,
      setEditorMode,
      selectBlockPath: setSelectedBlockPath,
      addNode,
      updateSelectedScalarField,
      deleteSelectedScalarField,
      updateSelectedBlockMeta,
      addNestedBlock,
      deleteBlock,
      jumpToIdRef,
      replaceActiveDoc,
      importNodesIntoActiveLayer,
      setVariablesText,
      setBaseHost,
      setIsPaginated,
      setPreviousPrice,
    },
  };
}
