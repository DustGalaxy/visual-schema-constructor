import {
  ArrowUpRight,
  Box,
  Braces,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  FileCode,
  Globe,
  HelpCircle,
  Link2,
  Plus,
  Repeat,
  Sliders,
  Trash2,
  Variable,
} from 'lucide-react';
import { useState } from 'react';
import { pathKey, type BlockPath, type BlockTreeNode } from '../domain/blockTree';
import { LAYER_META } from '../domain/layerMeta';
import { MVP_SCHEMA_TYPES, type EditorTab } from '../domain/types';

interface LayerSidebarProps {
  activeTab: EditorTab;
  globalCount: number;
  templateCount: number;
  overrideCount: number;
  blockTree: BlockTreeNode[];
  selectedBlockPath: BlockPath | null;
  onSwitchTab: (tab: EditorTab) => void;
  onSelectBlockPath: (path: BlockPath) => void;
  onAddNode: (schemaType: string) => void;
  onDeleteBlock: (path: BlockPath) => void;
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

interface TreeRowProps {
  node: BlockTreeNode;
  depth: number;
  selectedKey: string | null;
  collapsedKeys: Set<string>;
  onToggleExpand: (key: string) => void;
  onSelect: (path: BlockPath) => void;
  onDelete: (path: BlockPath) => void;
  onJumpToIdRef: (idRef: string) => void;
}

function TreeRow({
  node,
  depth,
  selectedKey,
  collapsedKeys,
  onToggleExpand,
  onSelect,
  onDelete,
  onJumpToIdRef,
}: TreeRowProps) {
  const hasChildren = node.children.length > 0;
  const isExpanded = !collapsedKeys.has(node.key);
  const isSelected = selectedKey === node.key;

  return (
    <li>
      <div
        style={{ paddingLeft: `${depth * 14 + 6}px` }}
        className={`group flex items-center gap-1 rounded-md py-1 pr-1.5 text-xs transition ${
          isSelected
            ? 'bg-indigo-600/20 text-slate-100 ring-1 ring-indigo-500/50'
            : 'text-slate-300 hover:bg-slate-800/70'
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
          <span className="w-4 shrink-0" />
        )}

        <button
          type="button"
          onClick={() => onSelect(node.path)}
          className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
        >
          <NodeIcon kind={node.kind} />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5 truncate">
              <span className="truncate font-medium">{node.label}</span>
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
          </div>
        </button>

        {node.kind === 'root' && (
          <div className="flex shrink-0 items-center gap-1">
            {node.errorCount > 0 && (
              <span
                title={`${node.errorCount} ошиб.`}
                className="rounded bg-rose-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-rose-300"
              >
                {node.errorCount}
              </span>
            )}
            {node.warningCount > 0 && (
              <span
                title={`${node.warningCount} предупр.`}
                className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-amber-300"
              >
                {node.warningCount}
              </span>
            )}
            {node.errorCount === 0 && node.warningCount === 0 && (
              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400/80" />
            )}
          </div>
        )}

        {node.kind === 'id_ref' && node.targetIdRef && (
          <button
            type="button"
            title={`Перейти к ${node.targetIdRef}`}
            onClick={(e) => {
              e.stopPropagation();
              onJumpToIdRef(node.targetIdRef!);
            }}
            className="rounded p-0.5 text-sky-400 hover:bg-sky-500/15"
          >
            <ArrowUpRight className="h-3.5 w-3.5" />
          </button>
        )}

        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onDelete(node.path);
          }}
          title="Удалить блок"
          className="rounded p-0.5 text-slate-500 opacity-0 hover:bg-rose-500/10 hover:text-rose-400 group-hover:opacity-100 focus:opacity-100"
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
  globalCount,
  templateCount,
  overrideCount,
  blockTree,
  selectedBlockPath,
  onSwitchTab,
  onSelectBlockPath,
  onAddNode,
  onDeleteBlock,
  onJumpToIdRef,
  onOpenGuide,
}: LayerSidebarProps) {
  const [collapsedKeys, setCollapsedKeys] = useState<Set<string>>(() => new Set());

  const tabs: Array<{ id: EditorTab; badge?: number }> = [
    { id: 'global', badge: globalCount },
    { id: 'template', badge: templateCount },
    { id: 'override', badge: overrideCount },
    { id: 'variables' },
  ];

  const tabIcon = (id: EditorTab) => {
    switch (id) {
      case 'global':
        return <Globe className="h-3.5 w-3.5 shrink-0" />;
      case 'template':
        return <FileCode className="h-3.5 w-3.5 shrink-0" />;
      case 'override':
        return <Sliders className="h-3.5 w-3.5 shrink-0" />;
      case 'variables':
        return <Variable className="h-3.5 w-3.5 shrink-0" />;
    }
  };

  const activeMeta = LAYER_META[activeTab];

  const selectedKey = selectedBlockPath ? pathKey(selectedBlockPath) : null;

  const toggleExpand = (key: string) => {
    setCollapsedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  return (
    <aside className="flex w-72 shrink-0 flex-col border-r border-slate-800 bg-slate-900/50">
      <div className="grid grid-cols-2 gap-1 border-b border-slate-800 p-2">
        {tabs.map((tab) => {
          const active = activeTab === tab.id;
          const meta = LAYER_META[tab.id];
          return (
            <button
              key={tab.id}
              type="button"
              title={meta.shortHint}
              onClick={() => onSwitchTab(tab.id)}
              className={`flex items-start justify-between rounded-md px-2 py-1.5 text-left transition ${
                active
                  ? meta.activeTabClass
                  : 'text-slate-400 hover:bg-slate-800 hover:text-slate-200'
              }`}
            >
              <div className="flex min-w-0 items-start gap-1.5">
                <span className="mt-0.5">{tabIcon(tab.id)}</span>
                <div className="min-w-0">
                  <div className="text-xs font-medium leading-tight">{meta.title}</div>
                  <div className="truncate text-[10px] opacity-75 leading-tight">
                    {meta.subtitle}
                  </div>
                </div>
              </div>
              {tab.badge !== undefined && (
                <span className="ml-1 shrink-0 rounded bg-slate-800/90 px-1.5 py-0.5 text-[10px] text-slate-300">
                  {tab.badge}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* Inheritance breadcrumb + inline layer hint */}
      <div className="border-b border-slate-800 bg-slate-950/50 px-2.5 py-1.5 space-y-1">
        <div className="flex items-center justify-between gap-1">
          <div className="flex items-center gap-1 text-[10px]">
            {(['global', 'template', 'override'] as const).map((layer, idx) => {
              const m = LAYER_META[layer];
              const isCurr = activeTab === layer;
              return (
                <span key={layer} className="inline-flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => onSwitchTab(layer)}
                    className={`rounded px-1 py-px font-medium transition ${
                      isCurr
                        ? m.badgeClass
                        : 'text-slate-500 hover:bg-slate-800 hover:text-slate-300'
                    }`}
                  >
                    {m.title}
                  </button>
                  {idx < 2 && <span className="text-slate-600">→</span>}
                </span>
              );
            })}
          </div>
          <button
            type="button"
            onClick={onOpenGuide}
            title="Как работают слои?"
            className="rounded p-0.5 text-slate-400 hover:bg-slate-800 hover:text-indigo-300"
          >
            <HelpCircle className="h-3.5 w-3.5" />
          </button>
        </div>
        <p className="text-[10px] leading-snug text-slate-400">{activeMeta.shortHint}</p>
      </div>

      {activeTab === 'variables' ? (
        <div className="p-3 text-xs text-slate-400 leading-relaxed">
          <p className="font-medium text-slate-200 mb-1">Контекст страницы</p>
          <p>
            Здесь задаются <code className="text-indigo-300">base_host</code>, флаг пагинации и
            JSON-переменные для Live Variable Preview (как их присылает WordPress или Edge).
          </p>
        </div>
      ) : (
        <div className="flex flex-1 flex-col overflow-hidden">
          <div className="flex items-center justify-between border-b border-slate-800/80 px-3 py-2">
            <div>
              <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-300">
                Иерархия блоков
              </span>
              <span className="ml-1.5 text-[11px] text-slate-500">
                ({blockTree.length} эл.)
              </span>
            </div>
            <select
              aria-label="Добавить элемент"
              value=""
              onChange={(e) => {
                if (e.target.value) {
                  onAddNode(e.target.value);
                  e.target.value = '';
                }
              }}
              className="rounded border border-slate-700 bg-slate-800 px-1.5 py-1 text-[11px] text-slate-200 focus:border-indigo-500 focus:outline-none"
            >
              <option value="">+ Элемент</option>
              {MVP_SCHEMA_TYPES.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          </div>

          <ul className="flex-1 space-y-1 overflow-y-auto p-2">
            {blockTree.length === 0 ? (
              <li className="rounded-md border border-dashed border-slate-800 p-3 text-center text-xs text-slate-500">
                На этом уровне нет элементов.
                <button
                  type="button"
                  onClick={() => onAddNode('Organization')}
                  className="mt-2 inline-flex items-center gap-1 text-indigo-400 hover:text-indigo-300"
                >
                  <Plus className="h-3 w-3" /> Добавить Элемент
                </button>
              </li>
            ) : (
              blockTree.map((node) => (
                <TreeRow
                  key={node.key}
                  node={node}
                  depth={0}
                  selectedKey={selectedKey}
                  collapsedKeys={collapsedKeys}
                  onToggleExpand={toggleExpand}
                  onSelect={onSelectBlockPath}
                  onDelete={onDeleteBlock}
                  onJumpToIdRef={onJumpToIdRef}
                />
              ))
            )}
          </ul>
        </div>
      )}
    </aside>
  );
}
