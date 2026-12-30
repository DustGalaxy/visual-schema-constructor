import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  addNestedBlockAtPath,
  buildLayerBlockTree,
  deleteBlockAtPath,
  deleteBlockScalarField,
  findRepeatSourceForPath,
  findTargetNodeByIdRef,
  getBlockTarget,
  getNestedBlockSuggestions,
  updateBlockMeta,
  updateBlockScalarField,
  type BlockPath,
  type BlockTarget,
  type BlockTreeNode,
} from '../domain/blockTree';
import { BLUEPRINT_PRESETS } from '../domain/presets';
import type { SiteMode } from '../domain/localProject';
import {
  extractArrayVariables,
  extractVariableKeys,
  getPropertiesForType,
  listAllLinkableEntities,
  type ArrayVariableInfo,
  type EntityRefOption,
} from '../domain/vocabHelpers';
import type {
  BlueprintPreset,
  CompileOutcome,
  Diagnostic,
  EditorMode,
  EditorTab,
  GraphDocument,
  LayerKey,
  NodeIr,
  RuleSet,
  SchemaVocab,
  TemplateEntry,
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
  templates: TemplateEntry[];
  activeTemplate: TemplateEntry;
  overrideDoc: GraphDocument;
  variablesText: string;
  variablesParseError: string | null;
  baseHost: string;
  isPaginated: boolean;
  previousPrice: string;
  selectedBlockPath: BlockPath | null;
  activeDoc: GraphDocument;
  blockTree: BlockTreeNode[];
  globalTree: BlockTreeNode[];
  templateTree: BlockTreeNode[];
  templateTrees: Array<{ template: TemplateEntry; tree: BlockTreeNode[] }>;
  overrideTree: BlockTreeNode[];
  pageUrl: string;
  selectedBlockTarget: BlockTarget | null;
  allEntities: EntityRefOption[];
  availableVariables: string[];
  arrayVariables: ArrayVariableInfo[];
  activeRepeatSource: string | null;
  compileOutcome: CompileOutcome | null;
  compileError: string | null;
}

function firstNodePath(doc: GraphDocument): BlockPath | null {
  const first = doc.nodes[0];
  return first ? { nodeId: first.id, segments: [] } : null;
}

function resolveInitialTemplates(preset: BlueprintPreset): TemplateEntry[] {
  if (preset.templates && preset.templates.length > 0) {
    return preset.templates;
  }
  return [
    {
      id: `tpl_${preset.id}`,
      name: preset.name,
      matchRule: 'post_type = page',
      doc: preset.template,
    },
  ];
}

function extractPricesById(doc: Record<string, unknown> | null | undefined): Record<string, number> {
  const out: Record<string, number> = {};
  if (!doc || !Array.isArray(doc['@graph'])) return out;
  for (const rawNode of doc['@graph']) {
    if (!rawNode || typeof rawNode !== 'object') continue;
    const node = rawNode as Record<string, unknown>;
    const id = node['@id'];
    if (typeof id !== 'string' || !id) continue;
    const offers = node.offers;
    const offerList = Array.isArray(offers) ? offers : offers ? [offers] : [];
    for (const rawOffer of offerList) {
      if (!rawOffer || typeof rawOffer !== 'object') continue;
      const priceVal = (rawOffer as Record<string, unknown>).price;
      const num = typeof priceVal === 'number' ? priceVal : typeof priceVal === 'string' ? Number(priceVal) : NaN;
      if (Number.isFinite(num) && num >= 0) {
        out[id] = num;
        break;
      }
    }
  }
  return out;
}

function resolvePrimaryProductId(
  docs: GraphDocument[],
  vars: Record<string, unknown>,
  baseHost: string,
): string | null {
  for (const doc of docs) {
    for (const node of doc.nodes) {
      const rawType = node['@type'];
      const types = Array.isArray(rawType) ? rawType : rawType ? [rawType] : [];
      if (!types.includes('Product') || !node['@id']) continue;
      let resolved = node['@id'].replace(/\{\{\s*([^}|]+?)(?:\s*\|[^}]*)?\s*\}\}/g, (_m, key) => {
        const parts = String(key).trim().split('.');
        let cur: unknown = vars;
        if (Object.prototype.hasOwnProperty.call(vars, String(key).trim())) {
          cur = vars[String(key).trim()];
        } else {
          for (const part of parts) {
            if (cur && typeof cur === 'object' && part in (cur as Record<string, unknown>)) {
              cur = (cur as Record<string, unknown>)[part];
            } else {
              cur = undefined;
              break;
            }
          }
        }
        return typeof cur === 'string' || typeof cur === 'number' ? String(cur) : '';
      });
      if (resolved.startsWith('/') && baseHost.trim()) {
        resolved = `https://${baseHost.trim()}${resolved}`;
      }
      // Match normalize_url_with_base: strip utm_* / tracking query params before fragment.
      try {
        const u = new URL(resolved);
        for (const k of Array.from(u.searchParams.keys())) {
          if (k.startsWith('utm_') || k === 'fbclid' || k === 'gclid') {
            u.searchParams.delete(k);
          }
        }
        resolved = u.toString();
      } catch {
        // leave resolved string as-is
      }
      return resolved;
    }
  }
  return null;
}

export function useSchemaWorkspace(
  siteMode: SiteMode = 'cms',
  activeLkgJsonLd: Record<string, unknown> | null = null,
) {
  const initial = BLUEPRINT_PRESETS[0];
  const initialTemplates = resolveInitialTemplates(initial);

  const [ready, setReady] = useState(false);
  const [wasmError, setWasmError] = useState<string | null>(null);
  const [vocab, setVocab] = useState<SchemaVocab | null>(null);
  const [rules, setRules] = useState<RuleSet | null>(null);

  const [presetId, setPresetId] = useState(initial.id);
  const [activeTab, setActiveTab] = useState<EditorTab>('template');
  const [editorMode, setEditorMode] = useState<EditorMode>('inspector');

  const [globalDoc, setGlobalDoc] = useState<GraphDocument>(initial.global);
  const [templates, setTemplates] = useState<TemplateEntry[]>(initialTemplates);
  const [activeTemplateId, setActiveTemplateId] = useState<string>(initialTemplates[0].id);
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

  const activeTemplate = useMemo(
    () => templates.find((t) => t.id === activeTemplateId) ?? templates[0],
    [templates, activeTemplateId],
  );
  const templateDoc = activeTemplate.doc;

  const setTemplateDoc = useCallback(
    (updater: (prev: GraphDocument) => GraphDocument) => {
      setTemplates((prev) =>
        prev.map((t) => (t.id === activeTemplate.id ? { ...t, doc: updater(t.doc) } : t)),
      );
    },
    [activeTemplate.id],
  );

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
    [activeLayerKey, setTemplateDoc],
  );

  const { compileOutcome, compileError } = useMemo(() => {
    if (!ready) {
      return { compileOutcome: null, compileError: null };
    }
    try {
      const prevNum = previousPrice.trim() ? Number(previousPrice) : null;
      const lkgPrices = extractPricesById(activeLkgJsonLd);
      const hasLkgPrices = Object.keys(lkgPrices).length > 0;
      let previousPrices: Record<string, number> | undefined;
      if (hasLkgPrices) {
        previousPrices = lkgPrices;
      } else if (prevNum !== null && !Number.isNaN(prevNum)) {
        const primaryProductId = resolvePrimaryProductId(
          [templateDoc, overrideDoc, globalDoc],
          parsedVariables,
          baseHost,
        );
        if (primaryProductId) {
          previousPrices = { [primaryProductId]: prevNum };
        }
      }
      const outcome = compileAndValidate({
        global: globalDoc,
        template: templateDoc,
        override_doc: overrideDoc,
        variables: parsedVariables,
        base_host: baseHost.trim() || null,
        is_paginated: isPaginated,
        previous_price: null,
        previous_prices: previousPrices,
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
    activeLkgJsonLd,
  ]);

  const parentDocs = useMemo(() => {
    if (activeLayerKey === 'override') return [globalDoc, templateDoc];
    if (activeLayerKey === 'template') return [globalDoc];
    return [];
  }, [activeLayerKey, globalDoc, templateDoc]);

  const blockTree = useMemo(
    () => buildLayerBlockTree(activeDoc, compileOutcome?.diagnostics ?? [], parentDocs, vocab, rules),
    [activeDoc, compileOutcome, parentDocs, vocab, rules],
  );

  const globalTree = useMemo(
    () => buildLayerBlockTree(globalDoc, compileOutcome?.diagnostics ?? [], [], vocab, rules),
    [globalDoc, compileOutcome, vocab, rules],
  );

  const templateTree = useMemo(
    () =>
      buildLayerBlockTree(templateDoc, compileOutcome?.diagnostics ?? [], [globalDoc], vocab, rules),
    [templateDoc, compileOutcome, globalDoc, vocab, rules],
  );

  const templateTrees = useMemo(() => {
    const prevNum = previousPrice.trim() ? Number(previousPrice) : null;
    const prevPrice = prevNum !== null && !Number.isNaN(prevNum) ? prevNum : null;
    const normalizedHost = baseHost.trim() || null;

    return templates.map((tpl) => {
      let diags = compileOutcome?.diagnostics ?? [];
      if (tpl.id !== activeTemplate.id) {
        diags = [];
        if (ready) {
          try {
            const tplOutcome = compileAndValidate({
              global: globalDoc,
              template: tpl.doc,
              override_doc: { ir_version: globalDoc.ir_version, nodes: [] },
              variables: parsedVariables,
              base_host: normalizedHost,
              is_paginated: isPaginated,
              previous_price: prevPrice,
            });
            diags = tplOutcome.diagnostics ?? [];
          } catch {
            diags = [];
          }
        }
      }
      return {
        template: tpl,
        tree: buildLayerBlockTree(tpl.doc, diags, [globalDoc], vocab, rules),
      };
    });
  }, [
    templates,
    activeTemplate.id,
    compileOutcome,
    globalDoc,
    ready,
    parsedVariables,
    baseHost,
    isPaginated,
    previousPrice,
    vocab,
    rules,
  ]);

  const overrideTree = useMemo(
    () =>
      buildLayerBlockTree(
        overrideDoc,
        compileOutcome?.diagnostics ?? [],
        [globalDoc, templateDoc],
        vocab,
        rules,
      ),
    [overrideDoc, compileOutcome, globalDoc, templateDoc, vocab, rules],
  );

  const pageUrl =
    typeof parsedVariables['page.url'] === 'string' && parsedVariables['page.url'].trim()
      ? parsedVariables['page.url']
      : '/';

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

  const activeRepeatSource = useMemo(
    () => findRepeatSourceForPath(activeDoc, effectivePath),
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

  const arrayVariables = useMemo(
    () => extractArrayVariables(parsedVariables),
    [parsedVariables],
  );

  const selectPreset = useCallback((id: string) => {
    const found = BLUEPRINT_PRESETS.find((p) => p.id === id);
    if (!found) return;
    const nextTemplates = resolveInitialTemplates(found);
    setPresetId(found.id);
    setGlobalDoc(found.global);
    setTemplates(nextTemplates);
    setActiveTemplateId(nextTemplates[0].id);
    setOverrideDoc(found.overrideDoc);
    setVariablesText(JSON.stringify(found.variables, null, 2));
    setBaseHost(found.baseHost);
    setIsPaginated(found.isPaginated);
    setPreviousPrice(found.previousPrice !== null ? String(found.previousPrice) : '');
    setActiveTab('template');
    setSelectedBlockPath(firstNodePath(nextTemplates[0].doc));
  }, []);

  const loadProjectWorkspace = useCallback(
    (payload: {
      baseHost: string;
      globalDoc: GraphDocument;
      templates: TemplateEntry[];
      activeTemplateId?: string;
      overrideDoc?: GraphDocument;
      variables?: Record<string, unknown> | null;
    }) => {
      const nextTemplates =
        payload.templates.length > 0
          ? payload.templates
          : [
              {
                id: `tpl_empty_${Date.now().toString(36)}`,
                name: 'Основной шаблон',
                matchRule: 'post_type = page',
                doc: { ir_version: 1, nodes: [] },
              },
            ];
      const nextActiveTpl =
        (payload.activeTemplateId &&
          nextTemplates.find((t) => t.id === payload.activeTemplateId)) ||
        nextTemplates[0];
      setBaseHost(payload.baseHost);
      setGlobalDoc(payload.globalDoc);
      setTemplates(nextTemplates);
      setActiveTemplateId(nextActiveTpl.id);
      setOverrideDoc(payload.overrideDoc ?? { ir_version: 1, nodes: [] });
      if (payload.variables) {
        setVariablesText(JSON.stringify(payload.variables, null, 2));
      }
      setIsPaginated(false);
      setPreviousPrice('');
      setActiveTab('template');
      setSelectedBlockPath(firstNodePath(nextActiveTpl.doc));
    },
    [],
  );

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

  const setterForLayer = useCallback((layer: LayerKey) => {
    switch (layer) {
      case 'global':
        return setGlobalDoc;
      case 'template':
        return setTemplateDoc;
      case 'override':
        return setOverrideDoc;
    }
  }, []);

  const selectLayerBlock = useCallback((layer: LayerKey, path: BlockPath) => {
    setActiveTab(layer);
    setSelectedBlockPath(path);
  }, []);

  const addNodeToLayer = useCallback(
    (layer: LayerKey, schemaType: string) => {
      const id = `node_${schemaType.toLowerCase()}_${Date.now().toString(36).slice(-4)}`;
      const atIdPrefix = layer === 'global' ? '{{site.url}}/' : '{{page.url}}';
      const newNode: NodeIr = {
        id,
        '@id': `${atIdPrefix}#${schemaType.toLowerCase()}`,
        '@type': schemaType,
        fields: {
          name:
            layer === 'global'
              ? '{{global.brand_name}}'
              : siteMode === 'static'
                ? ''
                : '{{wp.post_title}}',
        },
      };
      setterForLayer(layer)((prev) => ({
        ...prev,
        nodes: [...prev.nodes, newNode],
      }));
      setActiveTab(layer);
      setSelectedBlockPath({ nodeId: id, segments: [] });
    },
    [setterForLayer, siteMode],
  );

  const addOverrideForTarget = useCallback(
    (targetNodeId: string) => {
      const existing = overrideDoc.nodes.find((n) => n.id === targetNodeId);
      if (!existing) {
        setOverrideDoc((prev) => ({
          ...prev,
          nodes: [...prev.nodes, { id: targetNodeId, fields: {} }],
        }));
      }
      setActiveTab('override');
      setSelectedBlockPath({ nodeId: targetNodeId, segments: [] });
    },
    [overrideDoc.nodes],
  );

  const deleteBlockInLayer = useCallback(
    (layer: LayerKey, path: BlockPath) => {
      setterForLayer(layer)((prev) => deleteBlockAtPath(prev, path));
    },
    [setterForLayer],
  );

  const setPageUrl = useCallback((nextUrl: string) => {
    setVariablesText((prevText) => {
      try {
        const parsed: unknown = JSON.parse(prevText || '{}');
        const base =
          parsed && typeof parsed === 'object' && !Array.isArray(parsed)
            ? (parsed as Record<string, unknown>)
            : {};
        return JSON.stringify({ ...base, 'page.url': nextUrl }, null, 2);
      } catch {
        return prevText;
      }
    });
  }, []);

  const selectTemplate = useCallback(
    (templateId: string) => {
      const target = templates.find((t) => t.id === templateId);
      if (!target) return;
      setActiveTemplateId(templateId);
      setActiveTab('template');
      setSelectedBlockPath(firstNodePath(target.doc));
    },
    [templates],
  );

  const selectTemplateBlock = useCallback((templateId: string, path: BlockPath) => {
    setActiveTemplateId(templateId);
    setActiveTab('template');
    setSelectedBlockPath(path);
  }, []);

  const addTemplate = useCallback(
    (name: string, matchRule: string, initialSchemaType: string) => {
      const tplId = `tpl_${Date.now().toString(36)}`;
      const nodeId = `node_${initialSchemaType.toLowerCase()}_${Date.now().toString(36).slice(-4)}`;
      const newTpl: TemplateEntry = {
        id: tplId,
        name: name.trim() || initialSchemaType,
        matchRule: matchRule.trim() || `post_type = ${initialSchemaType.toLowerCase()}`,
        doc: {
          ir_version: 1,
          nodes: [
            {
              id: nodeId,
              '@id': `{{page.url}}#${initialSchemaType.toLowerCase()}`,
              '@type': initialSchemaType,
              fields: {
                name: siteMode === 'static' ? '' : '{{wp.post_title}}',
              },
            },
          ],
        },
      };
      setTemplates((prev) => [...prev, newTpl]);
      setActiveTemplateId(tplId);
      setActiveTab('template');
      setSelectedBlockPath({ nodeId, segments: [] });
    },
    [siteMode],
  );

  const updateTemplateMeta = useCallback(
    (templateId: string, patch: { name?: string; matchRule?: string }) => {
      setTemplates((prev) =>
        prev.map((t) => (t.id === templateId ? { ...t, ...patch } : t)),
      );
    },
    [],
  );

  const deleteTemplate = useCallback(
    (templateId: string) => {
      if (templates.length <= 1) return;
      const remaining = templates.filter((t) => t.id !== templateId);
      setTemplates(remaining);
      if (activeTemplate.id === templateId && remaining[0]) {
        setActiveTemplateId(remaining[0].id);
        setSelectedBlockPath(firstNodePath(remaining[0].doc));
      }
    },
    [templates, activeTemplate.id],
  );

  const addNodeToTemplate = useCallback((templateId: string, schemaType: string) => {
    const id = `node_${schemaType.toLowerCase()}_${Date.now().toString(36).slice(-4)}`;
    const newNode: NodeIr = {
      id,
      '@id': `{{page.url}}#${schemaType.toLowerCase()}`,
      '@type': schemaType,
      fields: {
        name: siteMode === 'static' ? '' : '{{wp.post_title}}',
      },
    };
    setTemplates((prev) =>
      prev.map((t) =>
        t.id === templateId ? { ...t, doc: { ...t.doc, nodes: [...t.doc.nodes, newNode] } } : t,
      ),
    );
    setActiveTemplateId(templateId);
    setActiveTab('template');
    setSelectedBlockPath({ nodeId: id, segments: [] });
  }, [siteMode]);

  const deleteBlockInTemplate = useCallback((templateId: string, path: BlockPath) => {
    setTemplates((prev) =>
      prev.map((t) =>
        t.id === templateId ? { ...t, doc: deleteBlockAtPath(t.doc, path) } : t,
      ),
    );
  }, []);

  const addNode = useCallback(
    (schemaType: string) => {
      addNodeToLayer(activeLayerKey, schemaType);
    },
    [activeLayerKey, addNodeToLayer],
  );

  const updateFieldAtPath = useCallback(
    (path: BlockPath, key: string, value: unknown) => {
      setActiveDoc((prev) => updateBlockScalarField(prev, path, key, value));
    },
    [setActiveDoc],
  );

  const deleteFieldAtPath = useCallback(
    (path: BlockPath, key: string) => {
      setActiveDoc((prev) => deleteBlockScalarField(prev, path, key));
    },
    [setActiveDoc],
  );

  const updateMetaAtPath = useCallback(
    (
      path: BlockPath,
      patch: {
        '@type'?: string;
        '@id'?: string;
        disabled?: boolean;
        $if?: string;
        source?: string;
        onInvalid?: 'skip_warn' | 'fail';
        targetId?: string;
      },
    ) => {
      setActiveDoc((prev) => updateBlockMeta(prev, path, patch));
    },
    [setActiveDoc],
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

  const findDiagnosticLocation = useCallback(
    (diag: Diagnostic): { layer: LayerKey; node: NodeIr } | null => {
      const order: Array<[LayerKey, GraphDocument]> = [
        ['template', templateDoc],
        ['global', globalDoc],
        ['override', overrideDoc],
      ];
      if (diag.node_id) {
        const frag = diag.node_id.includes('#') ? `#${diag.node_id.split('#').pop()}` : '';
        for (const [layer, doc] of order) {
          for (const node of doc.nodes) {
            const atId = node['@id'] ?? '';
            if (
              node.id === diag.node_id ||
              (atId !== '' && atId === diag.node_id) ||
              (frag !== '' && atId.endsWith(frag))
            ) {
              return { layer, node };
            }
          }
        }
        return null;
      }
      const typeMatch = diag.message.match(/for type '([^']+)'/);
      if (typeMatch) {
        const targetType = typeMatch[1];
        for (const [layer, doc] of order) {
          for (const node of doc.nodes) {
            if (node['@id']) continue;
            const nodeType = Array.isArray(node['@type']) ? node['@type'][0] : node['@type'];
            if (nodeType === targetType) {
              return { layer, node };
            }
          }
        }
      }
      return null;
    },
    [globalDoc, templateDoc, overrideDoc],
  );

  const jumpToDiagnostic = useCallback(
    (diag: Diagnostic) => {
      const loc = findDiagnosticLocation(diag);
      if (!loc) return;
      setActiveTab(loc.layer);
      setEditorMode('inspector');
      setSelectedBlockPath({ nodeId: loc.node.id, segments: [] });
    },
    [findDiagnosticLocation],
  );

  const quickAddFieldFromDiagnostic = useCallback(
    (diag: Diagnostic) => {
      const field = diag.field;
      if (!field) return;
      const loc = findDiagnosticLocation(diag);
      if (!loc) return;

      setActiveTab(loc.layer);
      setEditorMode('inspector');

      const nodeType = Array.isArray(loc.node['@type'])
        ? loc.node['@type'][0]
        : loc.node['@type'];
      const suggestions = getPropertiesForType(
        nodeType,
        vocab,
        rules,
        Object.keys(loc.node.fields),
      );
      const match = suggestions.find((s) => s.name === field);

      const setter =
        loc.layer === 'global'
          ? setGlobalDoc
          : loc.layer === 'template'
            ? setTemplateDoc
            : setOverrideDoc;

      const rootPath: BlockPath = { nodeId: loc.node.id, segments: [] };
      if (match?.isNestedObject) {
        const preset = getNestedBlockSuggestions(nodeType).find((s) => s.fieldKey === field);
        const rangeType = match.ranges[0] ?? 'Thing';
        const initialValue = preset ? preset.value : { '@type': rangeType, name: '' };
        setter((prev) => {
          const res = addNestedBlockAtPath(prev, rootPath, field, initialValue);
          setSelectedBlockPath(res.childPath);
          return res.doc;
        });
      } else {
        setter((prev) => updateBlockScalarField(prev, rootPath, field, ''));
        setSelectedBlockPath(rootPath);
      }
    },
    [findDiagnosticLocation, vocab, rules],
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
      templates,
      activeTemplate,
      overrideDoc,
      variablesText,
      variablesParseError,
      baseHost,
      isPaginated,
      previousPrice,
      selectedBlockPath: effectivePath,
      activeDoc,
      blockTree,
      globalTree,
      templateTree,
      templateTrees,
      overrideTree,
      pageUrl,
      selectedBlockTarget,
      allEntities,
      availableVariables,
      arrayVariables,
      activeRepeatSource,
      compileOutcome,
      compileError,
    } satisfies SchemaWorkspaceState,
    actions: {
      selectPreset,
      loadProjectWorkspace,
      switchTab,
      setEditorMode,
      selectBlockPath: setSelectedBlockPath,
      selectLayerBlock,
      selectTemplate,
      selectTemplateBlock,
      addTemplate,
      updateTemplateMeta,
      deleteTemplate,
      addNodeToTemplate,
      deleteBlockInTemplate,
      addNode,
      addNodeToLayer,
      addOverrideForTarget,
      deleteBlockInLayer,
      setPageUrl,
      updateFieldAtPath,
      deleteFieldAtPath,
      updateMetaAtPath,
      addNestedBlock,
      deleteBlock,
      jumpToIdRef,
      jumpToDiagnostic,
      quickAddFieldFromDiagnostic,
      replaceActiveDoc,
      importNodesIntoActiveLayer,
      setVariablesText,
      setOverrideDoc,
      setBaseHost,
      setIsPaginated,
      setPreviousPrice,
    },
  };
}
