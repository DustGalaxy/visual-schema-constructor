import {
  ArrowUpRight,
  Box,
  Braces,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  FileCode,
  Globe,
  HelpCircle,
  Link2,
  Pencil,
  Plus,
  Repeat,
  Sliders,
  Trash2,
  Variable,
  X,
} from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { pathKey, type BlockPath, type BlockTreeNode } from '../domain/blockTree';
import {
  MVP_SCHEMA_TYPES,
  type EditorTab,
  type LayerKey,
  type NodeIr,
  type TemplateEntry,
} from '../domain/types';

interface LayerSidebarProps {
  activeTab: EditorTab;
  globalTree: BlockTreeNode[];
  templateTrees: Array<{ template: TemplateEntry; tree: BlockTreeNode[] }>;
  activeTemplateId: string;
  overrideTree: BlockTreeNode[];
  globalNodes: NodeIr[];
  templateNodes: NodeIr[];
  baseHost: string;
  pageUrl: string;
  variablesCount: number;
  selectedBlockPath: BlockPath | null;
  onSwitchTab: (tab: EditorTab) => void;
  onSelectLayerBlock: (layer: LayerKey, path: BlockPath) => void;
  onSelectTemplate: (templateId: string) => void;
  onSelectTemplateBlock: (templateId: string, path: BlockPath) => void;
  onAddTemplate: (name: string, matchRule: string, initialSchemaType: string) => void;
  onUpdateTemplateMeta: (templateId: string, patch: { name?: string; matchRule?: string }) => void;
  onDeleteTemplate: (templateId: string) => void;
  onAddNodeToLayer: (layer: LayerKey, schemaType: string) => void;
  onAddNodeToTemplate: (templateId: string, schemaType: string) => void;
  onAddOverrideForTarget: (targetNodeId: string) => void;
  onDeleteBlockInLayer: (layer: LayerKey, path: BlockPath) => void;
  onDeleteBlockInTemplate: (templateId: string, path: BlockPath) => void;
  onChangePageUrl: (nextUrl: string) => void;
  onJumpToIdRef: (idRef: string) => void;
  onOpenGuide: () => void;
}

function NodeIcon({ kind }: { kind: BlockTreeNode['kind'] }) {
  switch (kind) {
    case 'root':
      return <Box className="h-3.5 w-3.5 shrink-0 text-indigo-400" />;
    case 'object':
      return <Braces className="h-3.5 w-3.5 shrink-0 text-emerald-400" />;
    case 'repeat':
      return <Repeat className="h-3.5 w-3.5 shrink-0 text-amber-400" />;
    case 'id_ref':
      return <Link2 className="h-3.5 w-3.5 shrink-0 text-sky-400" />;
  }
}

function extractTypeName(node: NodeIr): string {
  if (typeof node['@type'] === 'string') return node['@type'];
  if (Array.isArray(node['@type']) && typeof node['@type'][0] === 'string') {
    return node['@type'][0];
  }
  return node.id;
}

interface TreeRowProps {
  node: BlockTreeNode;
  layer: LayerKey;
  isActiveLayer: boolean;
  depth: number;
  selectedKey: string | null;
  collapsedKeys: Set<string>;
  originBadge?: ReactNode;
  onToggleExpand: (key: string) => void;
  onSelect: (path: BlockPath) => void;
  onDelete: (path: BlockPath) => void;
  onJumpToIdRef: (idRef: string) => void;
}

function TreeRow({
  node,
  layer,
  isActiveLayer,
  depth,
  selectedKey,
  collapsedKeys,
  originBadge,
  onToggleExpand,
  onSelect,
  onDelete,
  onJumpToIdRef,
}: TreeRowProps) {
  const hasChildren = node.children.length > 0;
  const isExpanded = !collapsedKeys.has(node.key);
  const isSelected = isActiveLayer && selectedKey === node.key;

  const selectedRing =
    layer === 'global'
      ? 'bg-sky-500/15 text-slate-100 ring-1 ring-sky-500/50'
      : layer === 'override'
        ? 'bg-amber-500/15 text-slate-100 ring-1 ring-amber-500/50'
        : 'bg-indigo-600/20 text-slate-100 ring-1 ring-indigo-500/50';

  return (
    <li>
      <div
        style={{ paddingLeft: `${depth * 12 + 4}px` }}
        className={`group flex items-center gap-1 rounded-md py-1 pr-1 text-xs transition ${
          isSelected ? selectedRing : 'text-slate-300 hover:bg-slate-800/70'
        }`}
      >
        {hasChildren ? (
          <button
            type="button"
            aria-label={isExpanded ? 'Свернуть' : 'Раскрыть'}
            onClick={(e) => {
              e.stopPropagation();
              onToggleExpand(node.key);
            }}
            className="flex h-4 w-4 shrink-0 items-center justify-center rounded text-slate-500 hover:bg-slate-700 hover:text-slate-200"
          >
            {isExpanded ? (
              <ChevronDown className="h-3 w-3" />
            ) : (
              <ChevronRight className="h-3 w-3" />
            )}
          </button>
        ) : (
          <span className="w-3.5 shrink-0" />
        )}

        <button
          type="button"
          onClick={() => onSelect(node.path)}
          className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
        >
          <NodeIcon kind={node.kind} />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1 truncate">
              <span className="truncate font-medium">{node.label}</span>
              {originBadge}
              {node.kind !== 'root' && node.schemaType && (
                <span className="truncate rounded bg-slate-800/90 px-1 py-0.2 text-[10px] text-slate-400">
                  {node.schemaType}
                </span>
              )}
              {node.kind === 'id_ref' && node.targetIdRef && (
                <span className="truncate rounded bg-sky-500/15 px-1 py-0.2 font-mono text-[10px] text-sky-300">
                  → {node.targetIdRef.split('#').pop() || node.targetIdRef}
                </span>
              )}
              {node.disabled && (
                <span className="rounded bg-rose-500/20 px-1 py-0.2 text-[10px] text-rose-300">
                  off
                </span>
              )}
            </div>
            {node.kind === 'root' && node.atId && (
              <div
                title={node.atId}
                className="truncate font-mono text-[10px] leading-tight text-slate-400/80"
              >
                {node.atId}
              </div>
            )}
          </div>
        </button>

        {node.kind === 'root' && (
          <div className="flex shrink-0 items-center gap-1">
            {node.errorCount > 0 && (
              <span
                title={`${node.errorCount} ошиб.`}
                className="rounded bg-rose-500/20 px-1 py-0.5 text-[10px] font-semibold text-rose-300"
              >
                {node.errorCount}
              </span>
            )}
            {node.warningCount > 0 && (
              <span
                title={`${node.warningCount} предукр.`}
                className="rounded bg-amber-500/20 px-1 py-0.5 text-[10px] font-semibold text-amber-300"
              >
                {node.warningCount}
              </span>
            )}
            {node.errorCount === 0 && node.warningCount === 0 && (
              <CheckCircle2 className="h-3 w-3 text-emerald-400/80" />
            )}
          </div>
        )}

        {node.kind === 'id_ref' && node.targetIdRef && (
          <button
            type="button"
            title={`Перейти к ${node.targetIdRef}`}
            onClick={(e) => {
              e.stopPropagation();
              if (node.targetIdRef) onJumpToIdRef(node.targetIdRef);
            }}
            className="rounded p-0.5 text-sky-400 hover:bg-sky-500/20"
          >
            <ArrowUpRight className="h-3 w-3" />
          </button>
        )}

        <button
          type="button"
          title="Удалить блок"
          onClick={(e) => {
            e.stopPropagation();
            onDelete(node.path);
          }}
          className="rounded p-0.5 text-slate-500 opacity-0 transition hover:bg-rose-500/15 hover:text-rose-400 group-hover:opacity-100"
        >
          <Trash2 className="h-3 w-3" />
        </button>
      </div>

      {hasChildren && isExpanded && (
        <ul className="ml-3 border-l border-slate-800/80 pl-1 space-y-0.5 mt-0.5">
          {node.children.map((child) => (
            <TreeRow
              key={child.key}
              node={child}
              layer={layer}
              isActiveLayer={isActiveLayer}
              depth={depth + 1}
              selectedKey={selectedKey}
              collapsedKeys={collapsedKeys}
              onToggleExpand={onToggleExpand}
              onSelect={onSelect}
              onDelete={onDelete}
              onJumpToIdRef={onJumpToIdRef}
            />
          ))}
        </ul>
      )}
    </li>
  );
}

export function LayerSidebar({
  activeTab,
  globalTree,
  templateTrees,
  activeTemplateId,
  overrideTree,
  globalNodes,
  templateNodes,
  baseHost,
  pageUrl,
  variablesCount,
  selectedBlockPath,
  onSwitchTab,
  onSelectLayerBlock,
  onSelectTemplate,
  onSelectTemplateBlock,
  onAddTemplate,
  onUpdateTemplateMeta,
  onDeleteTemplate,
  onAddNodeToLayer,
  onAddNodeToTemplate,
  onAddOverrideForTarget,
  onDeleteBlockInLayer,
  onDeleteBlockInTemplate,
  onChangePageUrl,
  onJumpToIdRef,
  onOpenGuide,
}: LayerSidebarProps) {
  const [collapsedKeys, setCollapsedKeys] = useState<Set<string>>(() => new Set());
  const [collapsedSections, setCollapsedSections] = useState<Record<LayerKey, boolean>>({
    global: false,
    template: false,
    override: false,
  });

  const [newTplOpen, setNewTplOpen] = useState(false);
  const [newTplName, setNewTplName] = useState('');
  const [newTplRule, setNewTplRule] = useState('post_type = ');
  const [newTplType, setNewTplType] = useState<string>('BlogPosting');

  const [editingTemplateId, setEditingTemplateId] = useState<string | null>(null);
  const [editTplName, setEditTplName] = useState('');
  const [editTplRule, setEditTplRule] = useState('');

  const selectedKey = selectedBlockPath ? pathKey(selectedBlockPath) : null;
  const globalNodeIds = new Set(globalNodes.map((n) => n.id));
  const templateNodeIds = new Set(templateNodes.map((n) => n.id));
  const cleanPagePath = pageUrl.split('?')[0] || '/';

  const toggleExpand = (key: string) => {
    setCollapsedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const toggleSection = (layer: LayerKey) => {
    setCollapsedSections((prev) => ({ ...prev, [layer]: !prev[layer] }));
  };

  const handleCreateTemplate = () => {
    if (!newTplName.trim()) return;
    onAddTemplate(newTplName, newTplRule, newTplType);
    setNewTplName('');
    setNewTplRule('post_type = ');
    setNewTplOpen(false);
  };

  const startEditingTemplate = (tpl: TemplateEntry) => {
    setEditingTemplateId(tpl.id);
    setEditTplName(tpl.name);
    setEditTplRule(tpl.matchRule);
  };

  const saveEditingTemplate = (tplId: string) => {
    if (!editTplName.trim()) return;
    onUpdateTemplateMeta(tplId, {
      name: editTplName.trim(),
      matchRule: editTplRule.trim() || 'post_type = page',
    });
    setEditingTemplateId(null);
  };

  const originBadgeForOverride = (nodeId: string) => {
    if (globalNodeIds.has(nodeId)) {
      return (
        <span
          title="Переопределяет элемент из Global"
          className="shrink-0 rounded bg-sky-500/15 px-1 py-px text-[9px] font-medium text-sky-300"
        >
          ← Global
        </span>
      );
    }
    if (templateNodeIds.has(nodeId)) {
      return (
        <span
          title="Переопределяет элемент из Template"
          className="shrink-0 rounded bg-indigo-500/15 px-1 py-px text-[9px] font-medium text-indigo-300"
        >
          ← Template
        </span>
      );
    }
    return (
      <span
        title="Добавлен только для этого URL"
        className="shrink-0 rounded bg-amber-500/15 px-1 py-px text-[9px] font-medium text-amber-300"
      >
        на URL
      </span>
    );
  };

  return (
    <aside className="flex w-72 shrink-0 flex-col border-r border-slate-800 bg-slate-900/50">
      {/* 1. TOP BLOCK: Variables (separate) */}
      <div className="shrink-0 border-b border-slate-800 p-2">
        <div
          role="button"
          tabIndex={0}
          onClick={() => onSwitchTab('variables')}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              onSwitchTab('variables');
            }
          }}
          className={`flex cursor-pointer items-center justify-between gap-2 rounded-lg border px-2.5 py-2 transition ${
            activeTab === 'variables'
              ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-100 ring-1 ring-emerald-500/30'
              : 'border-slate-800 bg-slate-950/60 text-slate-200 hover:border-slate-700 hover:bg-slate-800/70'
          }`}
        >
          <div className="flex min-w-0 items-center gap-2">
            <Variable className="h-4 w-4 shrink-0 text-emerald-400" />
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="text-xs font-semibold">Переменные</span>
                <span className="rounded bg-slate-800 px-1.5 py-px font-mono text-[10px] text-emerald-300">
                  {variablesCount}
                </span>
              </div>
              <div className="truncate font-mono text-[10px] text-slate-400">
                {baseHost || 'host'} · {cleanPagePath}
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onOpenGuide();
            }}
            title="Как работают слои?"
            className="shrink-0 rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-indigo-300"
          >
            <HelpCircle className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* 2. MIDDLE SCROLLABLE TREE: GLOBAL -> TEMPLATES */}
      <div className="flex-1 min-h-0 overflow-y-auto divide-y divide-slate-800/70">
        {/* GLOBAL Section */}
        <section className="py-1.5">
          <div className="flex items-center justify-between gap-1 px-2.5 py-1">
            <button
              type="button"
              onClick={() => toggleSection('global')}
              className="flex min-w-0 items-center gap-1.5 text-left"
            >
              {collapsedSections.global ? (
                <ChevronRight className="h-3.5 w-3.5 shrink-0 text-slate-500" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5 shrink-0 text-slate-500" />
              )}
              <Globe className="h-3.5 w-3.5 shrink-0 text-sky-400" />
              <span className="text-[11px] font-semibold uppercase tracking-wider text-sky-300">
                Global
              </span>
              <span className="rounded bg-slate-800 px-1 py-px text-[10px] text-slate-400">
                {globalTree.length}
              </span>
            </button>

            <div className="relative group">
              <button
                type="button"
                className="inline-flex items-center gap-0.5 rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-300 hover:bg-slate-700"
              >
                <Plus className="h-3 w-3" /> Элемент
              </button>
              <div className="invisible absolute right-0 top-full z-20 mt-1 w-40 rounded-md border border-slate-700 bg-slate-900 p-1 shadow-xl group-hover:visible group-focus-within:visible">
                {MVP_SCHEMA_TYPES.map((typeName) => (
                  <button
                    key={typeName}
                    type="button"
                    onClick={() => onAddNodeToLayer('global', typeName)}
                    className="block w-full rounded px-2 py-1 text-left text-xs text-slate-200 hover:bg-sky-600/25"
                  >
                    + {typeName}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="px-3 pb-1 text-[10px] text-slate-500 truncate">
            Весь сайт · <span className="font-mono text-sky-300/80">{baseHost || 'domain'}</span>
          </div>

          {!collapsedSections.global && (
            <ul className="space-y-0.5 px-1.5 pb-1">
              {globalTree.map((node) => (
                <TreeRow
                  key={`global-${node.key}`}
                  node={node}
                  layer="global"
                  isActiveLayer={activeTab === 'global'}
                  depth={0}
                  selectedKey={selectedKey}
                  collapsedKeys={collapsedKeys}
                  onToggleExpand={toggleExpand}
                  onSelect={(p) => onSelectLayerBlock('global', p)}
                  onDelete={(p) => onDeleteBlockInLayer('global', p)}
                  onJumpToIdRef={onJumpToIdRef}
                />
              ))}
            </ul>
          )}
        </section>

        {/* TEMPLATES Section */}
        <section className="py-1.5">
          <div className="flex items-center justify-between gap-1 px-2.5 py-1">
            <button
              type="button"
              onClick={() => toggleSection('template')}
              className="flex min-w-0 items-center gap-1.5 text-left"
            >
              {collapsedSections.template ? (
                <ChevronRight className="h-3.5 w-3.5 shrink-0 text-slate-500" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5 shrink-0 text-slate-500" />
              )}
              <FileCode className="h-3.5 w-3.5 shrink-0 text-indigo-400" />
              <span className="text-[11px] font-semibold uppercase tracking-wider text-indigo-300">
                Templates
              </span>
              <span className="rounded bg-slate-800 px-1 py-px text-[10px] text-slate-400">
                {templateTrees.length}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setNewTplOpen((v) => !v)}
              className="inline-flex items-center gap-0.5 rounded bg-indigo-600/20 px-1.5 py-0.5 text-[10px] font-medium text-indigo-200 ring-1 ring-indigo-500/40 hover:bg-indigo-600/30"
            >
              <Plus className="h-3 w-3" /> Шаблон
            </button>
          </div>

          {newTplOpen && (
            <div className="mx-2 mb-2 space-y-1.5 rounded-md border border-indigo-500/30 bg-slate-950/90 p-2 text-[11px]">
              <input
                type="text"
                value={newTplName}
                onChange={(e) => setNewTplName(e.target.value)}
                placeholder="Название (напр. Услуга)"
                className="w-full rounded border border-slate-700 bg-slate-900 px-2 py-1 text-xs text-slate-100 focus:border-indigo-500 focus:outline-none"
              />
              <input
                type="text"
                value={newTplRule}
                onChange={(e) => setNewTplRule(e.target.value)}
                placeholder="post_type = service или /services/*"
                className="w-full rounded border border-slate-700 bg-slate-900 px-2 py-1 font-mono text-[11px] text-slate-200 focus:border-indigo-500 focus:outline-none"
              />
              <select
                value={newTplType}
                onChange={(e) => setNewTplType(e.target.value)}
                className="w-full rounded border border-slate-700 bg-slate-900 px-2 py-1 text-xs text-slate-100"
              >
                {MVP_SCHEMA_TYPES.map((t) => (
                  <option key={t} value={t}>
                    Стартовый тип: {t}
                  </option>
                ))}
              </select>
              <div className="flex justify-end gap-1.5 pt-0.5">
                <button
                  type="button"
                  onClick={() => setNewTplOpen(false)}
                  className="rounded px-2 py-0.5 text-slate-400 hover:bg-slate-800"
                >
                  Отмена
                </button>
                <button
                  type="button"
                  disabled={!newTplName.trim()}
                  onClick={handleCreateTemplate}
                  className="rounded bg-indigo-600 px-2 py-0.5 font-medium text-white hover:bg-indigo-500 disabled:opacity-40"
                >
                  Создать
                </button>
              </div>
            </div>
          )}

          {!collapsedSections.template && (
            <div className="space-y-1.5 px-1.5 pb-1">
              {templateTrees.map(({ template, tree }) => {
                const isTplActive = template.id === activeTemplateId;
                return (
                  <div
                    key={template.id}
                    className={`rounded-md py-1 transition ${
                      isTplActive
                        ? 'border-l-2 border-indigo-400 bg-indigo-500/5 pl-1'
                        : 'pl-1.5 opacity-85 hover:opacity-100'
                    }`}
                  >
                    {editingTemplateId === template.id ? (
                      <div className="mb-1.5 space-y-1 rounded border border-indigo-500/40 bg-slate-950/90 p-1.5 text-[11px]">
                        <input
                          type="text"
                          autoFocus
                          value={editTplName}
                          onChange={(e) => setEditTplName(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') saveEditingTemplate(template.id);
                            if (e.key === 'Escape') setEditingTemplateId(null);
                          }}
                          placeholder="Название шаблона"
                          className="w-full rounded border border-slate-700 bg-slate-900 px-1.5 py-0.5 text-xs text-slate-100 focus:border-indigo-500 focus:outline-none"
                        />
                        <div className="flex items-center gap-1">
                          <input
                            type="text"
                            value={editTplRule}
                            onChange={(e) => setEditTplRule(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') saveEditingTemplate(template.id);
                              if (e.key === 'Escape') setEditingTemplateId(null);
                            }}
                            placeholder="post_type = ... или /url/*"
                            className="min-w-0 flex-1 rounded border border-slate-700 bg-slate-900 px-1.5 py-0.5 font-mono text-[10px] text-indigo-200 focus:border-indigo-500 focus:outline-none"
                          />
                          <button
                            type="button"
                            title="Сохранить"
                            onClick={() => saveEditingTemplate(template.id)}
                            className="rounded bg-indigo-600 p-1 text-white hover:bg-indigo-500"
                          >
                            <Check className="h-3 w-3" />
                          </button>
                          <button
                            type="button"
                            title="Отмена"
                            onClick={() => setEditingTemplateId(null)}
                            className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-200"
                          >
                            <X className="h-3 w-3" />
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="group flex items-center justify-between gap-1 px-1 pb-0.5">
                        <button
                          type="button"
                          onClick={() => onSelectTemplate(template.id)}
                          className="flex min-w-0 flex-1 flex-col text-left"
                        >
                          <div className="flex items-center gap-1.5">
                            <span className="truncate text-[11px] font-semibold text-slate-200">
                              {template.name}
                            </span>
                            {isTplActive && (
                              <span className="rounded bg-indigo-500/20 px-1 py-px text-[9px] text-indigo-300">
                                активен
                              </span>
                            )}
                          </div>
                          <span className="truncate font-mono text-[9px] text-indigo-300/75">
                            {template.matchRule}
                          </span>
                        </button>

                        <div className="flex shrink-0 items-center gap-0.5">
                          <button
                            type="button"
                            title="Изменить название и привязку шаблона"
                            onClick={() => startEditingTemplate(template)}
                            className="rounded p-0.5 text-slate-500 opacity-0 transition hover:bg-slate-800 hover:text-indigo-300 group-hover:opacity-100"
                          >
                            <Pencil className="h-3 w-3" />
                          </button>

                          <div className="relative group/add">
                            <button
                              type="button"
                              title={`Добавить элемент в «${template.name}»`}
                              className="rounded p-0.5 text-slate-400 hover:bg-slate-800 hover:text-indigo-300"
                            >
                              <Plus className="h-3 w-3" />
                            </button>
                            <div className="invisible absolute right-0 top-full z-20 mt-0.5 w-40 rounded-md border border-slate-700 bg-slate-900 p-1 shadow-xl group-hover/add:visible group-focus-within/add:visible">
                              {MVP_SCHEMA_TYPES.map((typeName) => (
                                <button
                                  key={typeName}
                                  type="button"
                                  onClick={() => onAddNodeToTemplate(template.id, typeName)}
                                  className="block w-full rounded px-2 py-1 text-left text-xs text-slate-200 hover:bg-indigo-600/25"
                                >
                                  + {typeName}
                                </button>
                              ))}
                            </div>
                          </div>

                          {templateTrees.length > 1 && (
                            <button
                              type="button"
                              title="Удалить шаблон"
                              onClick={() => onDeleteTemplate(template.id)}
                              className="rounded p-0.5 text-slate-500 opacity-0 transition hover:bg-rose-500/15 hover:text-rose-400 group-hover:opacity-100"
                            >
                              <Trash2 className="h-3 w-3" />
                            </button>
                          )}
                        </div>
                      </div>
                    )}

                    <ul className="space-y-0.5">
                      {tree.map((node) => (
                        <TreeRow
                          key={`${template.id}-${node.key}`}
                          node={node}
                          layer="template"
                          isActiveLayer={activeTab === 'template' && isTplActive}
                          depth={0}
                          selectedKey={selectedKey}
                          collapsedKeys={collapsedKeys}
                          onToggleExpand={toggleExpand}
                          onSelect={(p) => onSelectTemplateBlock(template.id, p)}
                          onDelete={(p) => onDeleteBlockInTemplate(template.id, p)}
                          onJumpToIdRef={onJumpToIdRef}
                        />
                      ))}
                    </ul>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>

      {/* 3. BOTTOM SEPARATED BLOCK: URL OVERRIDES */}
      <section className="flex max-h-[38%] shrink-0 flex-col border-t-2 border-amber-500/30 bg-amber-950/10">
        <div className="flex items-center justify-between gap-1 px-2.5 pt-2 pb-1">
          <button
            type="button"
            onClick={() => toggleSection('override')}
            className="flex min-w-0 items-center gap-1.5 text-left"
          >
            {collapsedSections.override ? (
              <ChevronRight className="h-3.5 w-3.5 shrink-0 text-slate-500" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5 shrink-0 text-slate-500" />
            )}
            <Sliders className="h-3.5 w-3.5 shrink-0 text-amber-400" />
            <span className="text-[11px] font-semibold uppercase tracking-wider text-amber-300">
              URL Overrides
            </span>
            <span className="rounded bg-slate-800 px-1 py-px text-[10px] text-slate-400">
              {overrideTree.length}
            </span>
          </button>

          <div className="relative group">
            <button
              type="button"
              className="inline-flex items-center gap-0.5 rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] text-amber-200 ring-1 ring-amber-500/30 hover:bg-amber-500/25"
            >
              <Plus className="h-3 w-3" /> Override
            </button>
            <div className="invisible absolute bottom-full right-0 z-20 mb-1 max-h-64 w-52 overflow-y-auto rounded-md border border-slate-700 bg-slate-900 p-1 shadow-xl group-hover:visible group-focus-within:visible">
              {(globalNodes.length > 0 || templateNodes.length > 0) && (
                <div className="mb-1 border-b border-slate-800 pb-1">
                  <div className="px-2 py-0.5 text-[9px] font-semibold uppercase tracking-wider text-slate-500">
                    Переопределить узел
                  </div>
                  {globalNodes.map((n) => (
                    <button
                      key={`ov-g-${n.id}`}
                      type="button"
                      onClick={() => onAddOverrideForTarget(n.id)}
                      className="flex w-full items-center justify-between rounded px-2 py-1 text-left text-xs text-slate-200 hover:bg-amber-500/15"
                    >
                      <span className="truncate">{extractTypeName(n)}</span>
                      <span className="text-[9px] text-sky-300">Global</span>
                    </button>
                  ))}
                  {templateNodes.map((n) => (
                    <button
                      key={`ov-t-${n.id}`}
                      type="button"
                      onClick={() => onAddOverrideForTarget(n.id)}
                      className="flex w-full items-center justify-between rounded px-2 py-1 text-left text-xs text-slate-200 hover:bg-amber-500/15"
                    >
                      <span className="truncate">{extractTypeName(n)}</span>
                      <span className="text-[9px] text-indigo-300">Template</span>
                    </button>
                  ))}
                </div>
              )}

              <div className="px-2 py-0.5 text-[9px] font-semibold uppercase tracking-wider text-slate-500">
                Новый узел на URL
              </div>
              {MVP_SCHEMA_TYPES.map((typeName) => (
                <button
                  key={`ov-new-${typeName}`}
                  type="button"
                  onClick={() => onAddNodeToLayer('override', typeName)}
                  className="block w-full rounded px-2 py-1 text-left text-xs text-slate-200 hover:bg-amber-500/15"
                >
                  + {typeName}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Explicit Target URL Scope bar */}
        <div className="mx-2 mb-1.5 flex items-center gap-1.5 rounded border border-amber-500/25 bg-slate-950/80 px-2 py-1">
          <span className="shrink-0 font-mono text-[10px] font-semibold text-amber-400">URL</span>
          <input
            type="text"
            value={pageUrl}
            onChange={(e) => onChangePageUrl(e.target.value)}
            title="Целевой URL, к которому применяются эти Overrides"
            placeholder="/path/"
            className="min-w-0 flex-1 bg-transparent font-mono text-[11px] text-amber-100 placeholder:text-slate-600 focus:outline-none"
          />
        </div>

        {!collapsedSections.override && (
          <div className="flex-1 min-h-0 overflow-y-auto px-1.5 pb-2">
            {overrideTree.length === 0 ? (
              <p className="px-2 py-2 text-[11px] text-slate-500">
                Нет точечных правок для этого URL.
              </p>
            ) : (
              <ul className="space-y-0.5">
                {overrideTree.map((node) => (
                  <TreeRow
                    key={`override-${node.key}`}
                    node={node}
                    layer="override"
                    isActiveLayer={activeTab === 'override'}
                    depth={0}
                    selectedKey={selectedKey}
                    collapsedKeys={collapsedKeys}
                    originBadge={originBadgeForOverride(node.path.nodeId)}
                    onToggleExpand={toggleExpand}
                    onSelect={(p) => onSelectLayerBlock('override', p)}
                    onDelete={(p) => onDeleteBlockInLayer('override', p)}
                    onJumpToIdRef={onJumpToIdRef}
                  />
                ))}
              </ul>
            )}
          </div>
        )}
      </section>
    </aside>
  );
}
