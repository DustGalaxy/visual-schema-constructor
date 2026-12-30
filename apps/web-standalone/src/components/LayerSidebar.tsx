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
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { pathKey, type BlockPath, type BlockTreeNode } from '../domain/blockTree';
import type { SiteMode } from '../domain/localProject';
import {
  MVP_SCHEMA_TYPES,
  type ConnectorDiscovery,
  type EditorTab,
  type LayerKey,
  type NodeIr,
  type TemplateEntry,
} from '../domain/types';
import { buildMatchRuleSuggestions } from '../domain/vocabHelpers';
import { NotionSelect } from './NotionSelect';
import { OverlayScrollArea } from './OverlayScrollArea';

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
  width?: number;
  siteMode?: SiteMode;
  discovery?: ConnectorDiscovery | null;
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
}

function NodeIcon({ kind }: { kind: BlockTreeNode['kind'] }) {
  switch (kind) {
    case 'root':
      return <Box className="h-3.5 w-3.5 shrink-0 text-notion-purple" />;
    case 'object':
      return <Braces className="h-3.5 w-3.5 shrink-0 text-notion-green" />;
    case 'repeat':
      return <Repeat className="h-3.5 w-3.5 shrink-0 text-notion-amber" />;
    case 'id_ref':
      return <Link2 className="h-3.5 w-3.5 shrink-0 text-notion-blue" />;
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

  const selectedRing = 'bg-notion-active font-medium text-notion-text';

  return (
    <li>
      <div
        style={{ paddingLeft: `${depth * 12 + 4}px` }}
        className={`group flex items-center gap-1 rounded-[5px] py-1 pr-1 text-[0.78125rem] transition ${
          isSelected ? selectedRing : 'text-notion-secondary hover:bg-notion-hover hover:text-notion-text'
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
            className="flex h-4 w-4 shrink-0 items-center justify-center rounded text-notion-muted hover:bg-notion-active hover:text-notion-text"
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
                <span className="truncate rounded bg-notion-gray-bg px-1 py-px text-[0.625rem] text-notion-gray">
                  {node.schemaType}
                </span>
              )}
              {node.kind === 'id_ref' && node.targetIdRef && (
                <span className="truncate rounded bg-notion-blue-bg px-1 py-px font-mono text-[0.625rem] text-notion-blue">
                  → {node.targetIdRef.split('#').pop() || node.targetIdRef}
                </span>
              )}
              {node.disabled && (
                <span className="rounded bg-notion-red-bg px-1 py-px text-[0.625rem] text-notion-red">
                  off
                </span>
              )}
            </div>
            {node.kind === 'root' && node.atId && (
              <div
                title={node.atId}
                className="truncate font-mono text-[0.625rem] leading-tight text-notion-muted"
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
                className="rounded bg-notion-red-bg px-1 py-0.5 text-[0.625rem] font-semibold text-notion-red"
              >
                {node.errorCount}
              </span>
            )}
            {node.warningCount > 0 && (
              <span
                title={`${node.warningCount} предупр.`}
                className="rounded bg-notion-amber-bg px-1 py-0.5 text-[0.625rem] font-semibold text-notion-amber"
              >
                {node.warningCount}
              </span>
            )}
            {node.errorCount === 0 && node.warningCount === 0 && (
              node.hasGoogleRules === false ? (
                <span
                  title="Правила Google не проверялись"
                  aria-label="Правила Google не проверялись"
                  className="inline-flex items-center text-notion-muted"
                >
                  <HelpCircle className="h-3 w-3" />
                </span>
              ) : (
                <CheckCircle2 className="h-3 w-3 text-notion-green" />
              )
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
            className="rounded p-0.5 text-notion-blue hover:bg-notion-blue-bg"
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
          className="rounded p-0.5 text-notion-muted opacity-0 transition hover:bg-notion-red-bg hover:text-notion-red group-hover:opacity-100"
        >
          <Trash2 className="h-3 w-3" />
        </button>
      </div>

      {hasChildren && isExpanded && (
        <ul className="ml-3 mt-0.5 space-y-0.5 border-l border-notion-border pl-1">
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
  width,
  siteMode = 'cms',
  discovery,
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
}: LayerSidebarProps) {
  const [collapsedKeys, setCollapsedKeys] = useState<Set<string>>(() => new Set());
  const [collapsedSections, setCollapsedSections] = useState<Record<LayerKey, boolean>>({
    global: false,
    template: false,
    override: false,
  });

  const isStatic = siteMode === 'static';
  const [newTplOpen, setNewTplOpen] = useState(false);
  const [newTplName, setNewTplName] = useState('');
  const [newTplRule, setNewTplRule] = useState(isStatic ? '/' : 'post_type = ');
  const [newTplType, setNewTplType] = useState<string>('BlogPosting');

  const [editingTemplateId, setEditingTemplateId] = useState<string | null>(null);
  const [editTplName, setEditTplName] = useState('');
  const [editTplRule, setEditTplRule] = useState('');
  const [openAddMenu, setOpenAddMenu] = useState<string | null>(null);

  useEffect(() => {
    if (!openAddMenu) return;
    const onDocClick = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      if (!target?.closest('[data-add-menu-root]')) {
        setOpenAddMenu(null);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpenAddMenu(null);
    };
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [openAddMenu]);

  const selectedKey = selectedBlockPath ? pathKey(selectedBlockPath) : null;
  const matchSuggestions = useMemo(
    () => buildMatchRuleSuggestions(discovery ?? null),
    [discovery],
  );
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
    onAddTemplate(newTplName, newTplRule.trim() || (isStatic ? '/' : 'post_type = page'), newTplType);
    setNewTplName('');
    setNewTplRule(isStatic ? '/' : 'post_type = ');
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
          className="shrink-0 rounded bg-notion-blue-bg px-1 py-px text-[0.5625rem] font-medium text-notion-blue"
        >
          ← Global
        </span>
      );
    }
    if (templateNodeIds.has(nodeId)) {
      return (
        <span
          title="Переопределяет элемент из Template"
          className="shrink-0 rounded bg-notion-purple-bg px-1 py-px text-[0.5625rem] font-medium text-notion-purple"
        >
          ← Template
        </span>
      );
    }
    return (
      <span
        title="Добавлен только для этого URL"
        className="shrink-0 rounded bg-notion-amber-bg px-1 py-px text-[0.5625rem] font-medium text-notion-amber"
      >
        на URL
      </span>
    );
  };

  return (
    <aside
      style={width ? { width } : undefined}
      className={`@container flex h-full shrink-0 flex-col border-r border-notion-border bg-notion-sidebar ${
        width ? '' : 'w-60 xl:w-64 2xl:w-72'
      }`}
    >
      {/* 1. TOP BLOCK: Variables (static project vars or CMS vars) */}
      <div className="shrink-0 border-b border-notion-border p-2">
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
          className={`flex cursor-pointer items-center justify-between gap-2 rounded-[6px] px-2.5 py-2 transition ${
            activeTab === 'variables'
              ? 'bg-notion-active text-notion-text'
              : 'text-notion-text hover:bg-notion-hover'
          }`}
        >
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <Variable className="h-4 w-4 shrink-0 text-notion-green" />
            <div className="min-w-0 flex-1">
              <div className="flex min-w-0 items-center gap-1.5">
                <span className="truncate text-[0.78125rem] font-medium">
                  {isStatic ? 'Переменные сайта' : 'Переменные'}
                </span>
                <span className="shrink-0 rounded bg-notion-gray-bg px-1.5 py-px font-mono text-[0.625rem] text-notion-secondary">
                  {variablesCount}
                </span>
                {!isStatic && discovery && (
                  <span
                    title={`WP ${discovery.wp_version} · ${discovery.site_url}`}
                    className="shrink-0 rounded bg-notion-blue-bg px-1 py-px font-mono text-[0.5625rem] font-semibold text-notion-blue"
                  >
                    WP
                  </span>
                )}
              </div>
              <div className="truncate font-mono text-[0.625rem] text-notion-muted">
                {isStatic ? baseHost || 'example.com' : `${baseHost || 'host'} · ${cleanPagePath}`}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* 2. MIDDLE SCROLLABLE TREE: GLOBAL -> TEMPLATES */}
      <OverlayScrollArea className="flex-1 min-h-0" contentClassName="divide-y divide-notion-border">
        {/* GLOBAL Section */}
        <section className="py-2">
          <div className="flex items-center justify-between gap-1 px-2.5 py-1">
            <button
              type="button"
              onClick={() => toggleSection('global')}
              className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
            >
              {collapsedSections.global ? (
                <ChevronRight className="h-3.5 w-3.5 shrink-0 text-notion-muted" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5 shrink-0 text-notion-muted" />
              )}
              <Globe className="h-3.5 w-3.5 shrink-0 text-notion-blue" />
              <span className="truncate text-[0.6875rem] font-semibold uppercase tracking-wide text-notion-secondary">
                {isStatic ? 'Весь сайт' : 'Global'}
              </span>
              <span className="shrink-0 rounded bg-notion-gray-bg px-1 py-px text-[0.625rem] text-notion-muted">
                {globalTree.length}
              </span>
            </button>

            <div data-add-menu-root className="relative shrink-0">
              <button
                type="button"
                title="Добавить элемент в Global"
                aria-label="Добавить элемент в Global"
                aria-expanded={openAddMenu === 'global'}
                onClick={() => setOpenAddMenu((prev) => (prev === 'global' ? null : 'global'))}
                className="inline-flex shrink-0 items-center gap-0.5 whitespace-nowrap rounded-[4px] px-1.5 py-0.5 text-[0.65625rem] font-medium text-notion-secondary hover:bg-notion-hover hover:text-notion-text"
              >
                <Plus className="h-3 w-3 shrink-0" />
                <span className="hidden @[235px]:inline">Элемент</span>
              </button>
              {openAddMenu === 'global' && (
                <div className="absolute right-0 top-full z-30 mt-1 w-40 rounded-md border border-notion-border-strong bg-notion-elevated p-1 shadow-lg">
                  {MVP_SCHEMA_TYPES.map((typeName) => (
                    <button
                      key={typeName}
                      type="button"
                      onClick={() => {
                        onAddNodeToLayer('global', typeName);
                        setOpenAddMenu(null);
                      }}
                      className="block w-full rounded-[4px] px-2 py-1 text-left text-xs text-notion-text hover:bg-notion-hover"
                    >
                      + {typeName}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          <div className="truncate px-3 pb-1 text-[0.65625rem] text-notion-muted">
            Весь сайт · <span className="font-mono text-notion-secondary">{baseHost || 'domain'}</span>
          </div>

          {!collapsedSections.global &&
            (globalTree.length === 0 ? (
              <div className="mx-2 mb-1.5 space-y-1.5 rounded-md border border-notion-amber-border bg-notion-amber-bg p-2 text-[0.6875rem] leading-snug text-notion-amber">
                <p>Global пуст — рекомендуется добавить Organization или WebSite для всего сайта.</p>
                <div className="flex flex-wrap gap-1">
                  <button
                    type="button"
                    onClick={() => onAddNodeToLayer('global', 'Organization')}
                    className="rounded-[4px] border border-notion-amber-border bg-notion-elevated px-1.5 py-0.5 font-mono text-[0.625rem] font-medium text-notion-text hover:bg-notion-hover"
                  >
                    + Organization
                  </button>
                  <button
                    type="button"
                    onClick={() => onAddNodeToLayer('global', 'WebSite')}
                    className="rounded-[4px] border border-notion-amber-border bg-notion-elevated px-1.5 py-0.5 font-mono text-[0.625rem] font-medium text-notion-text hover:bg-notion-hover"
                  >
                    + WebSite
                  </button>
                </div>
              </div>
            ) : (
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
            ))}
        </section>

        {/* TEMPLATES Section */}
        <section className="py-2">
          <div className="flex items-center justify-between gap-1 px-2.5 py-1">
            <button
              type="button"
              onClick={() => toggleSection('template')}
              className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
            >
              {collapsedSections.template ? (
                <ChevronRight className="h-3.5 w-3.5 shrink-0 text-notion-muted" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5 shrink-0 text-notion-muted" />
              )}
              <FileCode className="h-3.5 w-3.5 shrink-0 text-notion-purple" />
              <span className="truncate text-[0.6875rem] font-semibold uppercase tracking-wide text-notion-secondary">
                {isStatic ? 'Страницы' : 'Templates'}
              </span>
              <span className="shrink-0 rounded bg-notion-gray-bg px-1 py-px text-[0.625rem] text-notion-muted">
                {templateTrees.length}
              </span>
            </button>

            <button
              type="button"
              title={isStatic ? 'Добавить страницу' : 'Создать новый шаблон'}
              aria-label={isStatic ? 'Добавить страницу' : 'Создать новый шаблон'}
              onClick={() => {
                setNewTplRule(isStatic ? '/' : 'post_type = ');
                setNewTplOpen((v) => !v);
              }}
              className="inline-flex shrink-0 items-center gap-0.5 whitespace-nowrap rounded-[4px] px-1.5 py-0.5 text-[0.65625rem] font-medium text-notion-secondary hover:bg-notion-hover hover:text-notion-text"
            >
              <Plus className="h-3 w-3 shrink-0" />
              <span className="hidden @[235px]:inline">{isStatic ? 'Страница' : 'Шаблон'}</span>
            </button>
          </div>

          {newTplOpen && (
            <div className="mx-2 mb-2 space-y-1.5 rounded-md border border-notion-border bg-notion-elevated p-2 text-[0.6875rem] shadow-sm">
              <input
                type="text"
                value={newTplName}
                onChange={(e) => setNewTplName(e.target.value)}
                placeholder={isStatic ? 'Название (напр. Услуги)' : 'Название (напр. Услуга)'}
                className="w-full rounded-[4px] border border-notion-border bg-notion-bg px-2 py-1 text-xs text-notion-text placeholder:text-notion-muted focus:border-notion-accent focus:outline-none"
              />
              <input
                type="text"
                value={newTplRule}
                onChange={(e) => setNewTplRule(e.target.value)}
                placeholder={isStatic ? '/services/ или /about/' : 'post_type = service или /services/*'}
                className="w-full rounded-[4px] border border-notion-border bg-notion-bg px-2 py-1 font-mono text-[0.6875rem] text-notion-text placeholder:text-notion-muted focus:border-notion-accent focus:outline-none"
              />
              {matchSuggestions.length > 0 && (
                <div className="space-y-1">
                  <div className="text-[0.5625rem] uppercase tracking-wider text-notion-muted">
                    WP Discovery
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {matchSuggestions.map((s) => (
                      <button
                        key={s.rule}
                        type="button"
                        title={s.rule}
                        onClick={() => {
                          setNewTplRule(s.rule);
                          if (newTplName.trim() === '') setNewTplName(s.label);
                        }}
                        className={`rounded px-1.5 py-0.5 font-mono text-[0.625rem] transition ${
                          s.kind === 'taxonomy'
                            ? 'bg-notion-green-bg text-notion-green hover:opacity-85'
                            : 'bg-notion-blue-bg text-notion-blue hover:opacity-85'
                        }`}
                      >
                        {s.rule}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              <NotionSelect
                size="md"
                value={newTplType}
                onChange={setNewTplType}
                className="w-full"
                buttonClassName="bg-notion-bg border-notion-border"
                options={MVP_SCHEMA_TYPES.map((t) => ({
                  value: t,
                  label: `Стартовый тип: ${t}`,
                }))}
              />
              <div className="flex justify-end gap-1.5 pt-0.5">
                <button
                  type="button"
                  onClick={() => setNewTplOpen(false)}
                  className="rounded-[4px] px-2 py-0.5 text-notion-secondary hover:bg-notion-hover hover:text-notion-text"
                >
                  Отмена
                </button>
                <button
                  type="button"
                  disabled={!newTplName.trim()}
                  onClick={handleCreateTemplate}
                  className="rounded-[4px] bg-notion-accent px-2 py-0.5 font-medium text-white hover:bg-notion-accent-hover disabled:opacity-40"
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
                    className={`rounded-[5px] border-l-2 py-1 pl-1.5 transition ${
                      isTplActive
                        ? 'border-notion-purple bg-notion-hover'
                        : 'border-transparent opacity-90 hover:opacity-100'
                    }`}
                  >
                    {editingTemplateId === template.id ? (
                      <div className="mb-1.5 space-y-1 rounded-[5px] border border-notion-border bg-notion-elevated p-1.5 text-[0.6875rem]">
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
                          className="w-full rounded-[4px] border border-notion-border bg-notion-bg px-1.5 py-0.5 text-xs text-notion-text focus:border-notion-accent focus:outline-none"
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
                            className="min-w-0 flex-1 rounded-[4px] border border-notion-border bg-notion-bg px-1.5 py-0.5 font-mono text-[0.625rem] text-notion-text focus:border-notion-accent focus:outline-none"
                          />
                          <button
                            type="button"
                            title="Сохранить"
                            onClick={() => saveEditingTemplate(template.id)}
                            className="rounded-[4px] bg-notion-accent p-1 text-white hover:bg-notion-accent-hover"
                          >
                            <Check className="h-3 w-3" />
                          </button>
                          <button
                            type="button"
                            title="Отмена"
                            onClick={() => setEditingTemplateId(null)}
                            className="rounded-[4px] p-1 text-notion-muted hover:bg-notion-hover hover:text-notion-text"
                          >
                            <X className="h-3 w-3" />
                          </button>
                        </div>
                        {matchSuggestions.length > 0 && (
                          <div className="flex flex-wrap gap-1 pt-0.5">
                            {matchSuggestions.map((s) => (
                              <button
                                key={s.rule}
                                type="button"
                                title={s.label}
                                onClick={() => setEditTplRule(s.rule)}
                                className={`rounded px-1 py-px font-mono text-[0.5625rem] transition ${
                                  s.kind === 'taxonomy'
                                    ? 'bg-notion-green-bg text-notion-green hover:opacity-85'
                                    : 'bg-notion-blue-bg text-notion-blue hover:opacity-85'
                                }`}
                              >
                                {s.rule}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    ) : (
                      <div className="group flex items-center justify-between gap-1 px-1 pb-0.5">
                        <button
                          type="button"
                          onClick={() => onSelectTemplate(template.id)}
                          className="flex min-w-0 flex-1 flex-col text-left"
                        >
                          <span className="truncate text-[0.75rem] font-medium text-notion-text">
                            {template.name}
                          </span>
                          <span className="truncate font-mono text-[0.6rem] text-notion-muted">
                            {template.matchRule}
                          </span>
                        </button>

                        <div className="flex shrink-0 items-center gap-0.5">
                          <button
                            type="button"
                            title="Изменить название и привязку шаблона"
                            onClick={() => startEditingTemplate(template)}
                            className="rounded p-0.5 text-notion-muted opacity-0 transition hover:bg-notion-hover hover:text-notion-text group-hover:opacity-100"
                          >
                            <Pencil className="h-3 w-3" />
                          </button>

                          <div data-add-menu-root className="relative">
                            <button
                              type="button"
                              title={`Добавить элемент в «${template.name}»`}
                              aria-expanded={openAddMenu === `tpl:${template.id}`}
                              onClick={() =>
                                setOpenAddMenu((prev) =>
                                  prev === `tpl:${template.id}` ? null : `tpl:${template.id}`,
                                )
                              }
                              className="rounded p-0.5 text-notion-muted hover:bg-notion-hover hover:text-notion-text"
                            >
                              <Plus className="h-3 w-3" />
                            </button>
                            {openAddMenu === `tpl:${template.id}` && (
                              <div className="absolute right-0 top-full z-30 mt-0.5 w-40 rounded-md border border-notion-border-strong bg-notion-elevated p-1 shadow-lg">
                                {MVP_SCHEMA_TYPES.map((typeName) => (
                                  <button
                                    key={typeName}
                                    type="button"
                                    onClick={() => {
                                      onAddNodeToTemplate(template.id, typeName);
                                      setOpenAddMenu(null);
                                    }}
                                    className="block w-full rounded-[4px] px-2 py-1 text-left text-xs text-notion-text hover:bg-notion-hover"
                                  >
                                    + {typeName}
                                  </button>
                                ))}
                              </div>
                            )}
                          </div>

                          {templateTrees.length > 1 && (
                            <button
                              type="button"
                              title="Удалить шаблон"
                              onClick={() => onDeleteTemplate(template.id)}
                              className="rounded p-0.5 text-notion-muted opacity-0 transition hover:bg-notion-red-bg hover:text-notion-red group-hover:opacity-100"
                            >
                              <Trash2 className="h-3 w-3" />
                            </button>
                          )}
                        </div>
                      </div>
                    )}

                    {tree.length === 0 ? (
                      <p className="px-1.5 py-1 text-[0.65625rem] text-notion-muted">
                        Шаблон пуст — нажмите + чтобы добавить тип разметки.
                      </p>
                    ) : (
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
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </OverlayScrollArea>

      {/* 3. BOTTOM SEPARATED BLOCK: URL OVERRIDES (CMS mode only) */}
      {!isStatic && (
      <section className="flex max-h-[38%] shrink-0 flex-col border-t border-notion-border bg-notion-sidebar">
        <div className="flex items-center justify-between gap-1 px-2.5 pt-2 pb-1">
          <button
            type="button"
            onClick={() => toggleSection('override')}
            className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
          >
            {collapsedSections.override ? (
              <ChevronRight className="h-3.5 w-3.5 shrink-0 text-notion-muted" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5 shrink-0 text-notion-muted" />
            )}
            <Sliders className="h-3.5 w-3.5 shrink-0 text-notion-amber" />
            <span className="truncate text-[0.6875rem] font-semibold uppercase tracking-wide text-notion-secondary">
              Overrides
            </span>
            <span className="shrink-0 rounded bg-notion-gray-bg px-1 py-px text-[0.625rem] text-notion-muted">
              {overrideTree.length}
            </span>
          </button>

          <div data-add-menu-root className="relative shrink-0">
            <button
              type="button"
              title="Добавить URL Override"
              aria-label="Добавить URL Override"
              aria-expanded={openAddMenu === 'override'}
              onClick={() => setOpenAddMenu((prev) => (prev === 'override' ? null : 'override'))}
              className="inline-flex shrink-0 items-center gap-0.5 whitespace-nowrap rounded-[4px] bg-notion-amber-bg px-1.5 py-0.5 text-[0.65625rem] font-medium text-notion-amber hover:opacity-85"
            >
              <Plus className="h-3 w-3 shrink-0" />
              <span className="hidden @[235px]:inline">Override</span>
            </button>
            {openAddMenu === 'override' && (
              <div className="absolute bottom-full right-0 z-30 mb-1 max-h-64 w-52 overflow-y-auto rounded-md border border-notion-border-strong bg-notion-elevated p-1 shadow-lg">
              {(globalNodes.length > 0 || templateNodes.length > 0) && (
                <div className="mb-1 border-b border-notion-border pb-1">
                  <div className="px-2 py-0.5 text-[0.5625rem] font-semibold uppercase tracking-wider text-notion-muted">
                    Переопределить узел
                  </div>
                  {globalNodes.map((n) => (
                    <button
                      key={`ov-g-${n.id}`}
                      type="button"
                      onClick={() => {
                        onAddOverrideForTarget(n.id);
                        setOpenAddMenu(null);
                      }}
                      className="flex w-full items-center justify-between rounded-[4px] px-2 py-1 text-left text-xs text-notion-text hover:bg-notion-hover"
                    >
                      <span className="truncate">{extractTypeName(n)}</span>
                      <span className="text-[0.5625rem] text-notion-blue">Global</span>
                    </button>
                  ))}
                  {templateNodes.map((n) => (
                    <button
                      key={`ov-t-${n.id}`}
                      type="button"
                      onClick={() => {
                        onAddOverrideForTarget(n.id);
                        setOpenAddMenu(null);
                      }}
                      className="flex w-full items-center justify-between rounded-[4px] px-2 py-1 text-left text-xs text-notion-text hover:bg-notion-hover"
                    >
                      <span className="truncate">{extractTypeName(n)}</span>
                      <span className="text-[0.5625rem] text-notion-purple">Template</span>
                    </button>
                  ))}
                </div>
              )}

              <div className="px-2 py-0.5 text-[0.5625rem] font-semibold uppercase tracking-wider text-notion-muted">
                Новый узел на URL
              </div>
              {MVP_SCHEMA_TYPES.map((typeName) => (
                <button
                  key={`ov-new-${typeName}`}
                  type="button"
                  onClick={() => {
                    onAddNodeToLayer('override', typeName);
                    setOpenAddMenu(null);
                  }}
                  className="block w-full rounded-[4px] px-2 py-1 text-left text-xs text-notion-text hover:bg-notion-hover"
                >
                  + {typeName}
                </button>
              ))}
              </div>
            )}
          </div>
        </div>

        {/* Explicit Target URL Scope bar */}
        <div className="mx-2 mb-1.5 flex items-center gap-1.5 rounded-[5px] border border-notion-border bg-notion-bg px-2 py-1">
          <span className="shrink-0 font-mono text-[0.625rem] font-semibold text-notion-amber">URL</span>
          <input
            type="text"
            value={pageUrl}
            onChange={(e) => onChangePageUrl(e.target.value)}
            title="Целевой URL, к которому применяются эти Overrides"
            placeholder="/path/"
            className="min-w-0 flex-1 bg-transparent font-mono text-[0.6875rem] text-notion-text placeholder:text-notion-muted focus:outline-none"
          />
        </div>

        {!collapsedSections.override && (
          <OverlayScrollArea className="flex-1 min-h-0" contentClassName="px-1.5 pb-2">
            {overrideTree.length === 0 ? (
              <p className="px-2 py-2 text-[0.6875rem] text-notion-muted">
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
          </OverlayScrollArea>
        )}
      </section>
      )}
    </aside>
  );
}
