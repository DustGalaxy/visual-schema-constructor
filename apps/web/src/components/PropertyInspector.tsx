import {
  ArrowUpRight,
  Braces,
  ChevronsDownUp,
  ChevronsUpDown,
  ChevronDown,
  ChevronRight,
  Link2,
  ListPlus,
  Pencil,
  Plus,
  Repeat,
  Search,
  Settings2,
  Trash2,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  getNestedBlockSuggestions,
  isNestedBlockValue,
  pathKey,
  type BlockPath,
} from '../domain/blockTree';
import {
  MVP_SCHEMA_TYPES,
  type LayerKey,
  type NodeIr,
  type RuleSet,
  type SchemaVocab,
} from '../domain/types';
import {
  getPropertiesForType,
  lookupCompiledFieldValue,
  type ArrayVariableInfo,
  type EntityRefOption,
  type PropertySuggestion,
} from '../domain/vocabHelpers';

import { getFieldHint } from '../domain/fieldHints';
import { FieldHintTooltip } from './FieldHintTooltip';
import { TemplateTokenInput } from './TemplateTokenInput';

export interface BlockMetaPatch {
  '@type'?: string;
  '@id'?: string;
  disabled?: boolean;
  $if?: string;
  source?: string;
  onInvalid?: 'skip_warn' | 'fail';
  targetId?: string;
}

interface PropertyInspectorProps {
  layerKey: LayerKey;
  rootLabel: string;
  rootNode: NodeIr | undefined;
  selectedPath: BlockPath | null;
  vocab: SchemaVocab | null;
  rules: RuleSet | null;
  allEntities: EntityRefOption[];
  availableVariables: string[];
  arrayVariables: ArrayVariableInfo[];
  compiledJsonLd: Record<string, unknown> | undefined;
  onSelectPath: (path: BlockPath) => void;
  onUpdateFieldAtPath: (path: BlockPath, key: string, value: unknown) => void;
  onDeleteFieldAtPath: (path: BlockPath, key: string) => void;
  onUpdateMetaAtPath: (path: BlockPath, patch: BlockMetaPatch) => void;
  onAddNestedBlock: (
    parentPath: BlockPath,
    fieldKey: string,
    value: Record<string, unknown>,
  ) => void;
  onDeleteBlock: (path: BlockPath) => void;
  onJumpToIdRef: (idRef: string) => void;
}

interface MergeDirective {
  $merge: 'append' | 'replace' | 'remove';
  items: unknown[];
}

function isPlainRecord(val: unknown): val is Record<string, unknown> {
  return typeof val === 'object' && val !== null && !Array.isArray(val);
}

function isMergeDirective(val: unknown): val is MergeDirective {
  if (!isPlainRecord(val)) return false;
  return typeof val.$merge === 'string' && Array.isArray(val.items);
}

function isUnsetDirective(val: unknown): boolean {
  return isPlainRecord(val) && val.$unset === true;
}

function isPureIdRef(val: unknown): val is { '@id': string } {
  if (!isPlainRecord(val)) return false;
  return (
    typeof val['@id'] === 'string' &&
    typeof val['@type'] !== 'string' &&
    !Array.isArray(val['@type']) &&
    !('$repeat' in val) &&
    Object.keys(val).every((k) => k === '@id')
  );
}

function isRepeatSpecObject(val: unknown): val is { $repeat: Record<string, unknown> } {
  return isPlainRecord(val) && isPlainRecord(val.$repeat);
}

function stringifyScalar(val: unknown): string {
  if (typeof val === 'string') return val;
  if (val === null || val === undefined) return '';
  return String(val);
}

function parseScalar(raw: string): unknown {
  if (raw === 'true') return true;
  if (raw === 'false') return false;
  return raw;
}

function extractSchemaType(val: unknown): string | undefined {
  if (typeof val === 'string') return val;
  if (Array.isArray(val) && typeof val[0] === 'string') return val[0];
  return undefined;
}

function collectAllNestedKeys(nodeId: string, obj: Record<string, unknown>, segments: BlockPath['segments'], out: string[]) {
  for (const [key, val] of Object.entries(obj)) {
    if (key.startsWith('@') || key.startsWith('$')) continue;
    if (!isNestedBlockValue(val)) continue;
    const childPath: BlockPath = { nodeId, segments: [...segments, { kind: 'field', key }] };
    out.push(pathKey(childPath));
    if (isRepeatSpecObject(val)) {
      const tpl = isPlainRecord(val.$repeat.template) ? val.$repeat.template : {};
      collectAllNestedKeys(nodeId, tpl, [...childPath.segments, { kind: 'repeat_template' }], out);
    } else if (isPlainRecord(val) && !isPureIdRef(val)) {
      collectAllNestedKeys(nodeId, val, childPath.segments, out);
    } else if (Array.isArray(val)) {
      val.forEach((item, idx) => {
        if (isPlainRecord(item)) {
          const itemPath: BlockPath = {
            nodeId,
            segments: [...childPath.segments, { kind: 'array_item', index: idx }],
          };
          out.push(pathKey(itemPath));
          if (!isPureIdRef(item)) {
            collectAllNestedKeys(nodeId, item, itemPath.segments, out);
          }
        }
      });
    }
  }
}

interface BlockContentProps {
  layerKey: LayerKey;
  rootNode: NodeIr;
  rootSchemaType: string | undefined;
  path: BlockPath;
  schemaType: string | undefined;
  fieldsMap: Record<string, unknown>;
  repeatSource: string | null;
  selectedKey: string | null;
  collapsedPaths: Set<string>;
  vocab: SchemaVocab | null;
  rules: RuleSet | null;
  allEntities: EntityRefOption[];
  availableVariables: string[];
  arrayVariables: ArrayVariableInfo[];
  compiledJsonLd: Record<string, unknown> | undefined;
  onToggleCollapse: (key: string) => void;
  onSelectPath: (path: BlockPath) => void;
  onUpdateFieldAtPath: (path: BlockPath, key: string, value: unknown) => void;
  onDeleteFieldAtPath: (path: BlockPath, key: string) => void;
  onUpdateMetaAtPath: (path: BlockPath, patch: BlockMetaPatch) => void;
  onAddNestedBlock: (
    parentPath: BlockPath,
    fieldKey: string,
    value: Record<string, unknown>,
  ) => void;
  onDeleteBlock: (path: BlockPath) => void;
  onJumpToIdRef: (idRef: string) => void;
}

function BlockContent({
  layerKey,
  rootNode,
  rootSchemaType,
  path,
  schemaType,
  fieldsMap,
  repeatSource,
  selectedKey,
  collapsedPaths,
  vocab,
  rules,
  allEntities,
  availableVariables,
  arrayVariables,
  compiledJsonLd,
  onToggleCollapse,
  onSelectPath,
  onUpdateFieldAtPath,
  onDeleteFieldAtPath,
  onUpdateMetaAtPath,
  onAddNestedBlock,
  onDeleteBlock,
  onJumpToIdRef,
}: BlockContentProps) {
  const [fieldQuery, setFieldQuery] = useState('');
  const [pickerOpen, setPickerOpen] = useState(false);
  const [openVarField, setOpenVarField] = useState<string | null>(null);

  const allKeys = useMemo(
    () => Object.keys(fieldsMap).filter((k) => !k.startsWith('@') && !k.startsWith('$')),
    [fieldsMap],
  );

  const scalarEntries = useMemo(
    () =>
      Object.entries(fieldsMap).filter(
        ([k, v]) => !k.startsWith('@') && !k.startsWith('$') && !isNestedBlockValue(v),
      ),
    [fieldsMap],
  );

  const nestedEntries = useMemo(
    () =>
      Object.entries(fieldsMap).filter(
        ([k, v]) => !k.startsWith('@') && !k.startsWith('$') && isNestedBlockValue(v),
      ),
    [fieldsMap],
  );

  const typeRule = schemaType && rules ? rules.types[schemaType] : undefined;
  const requiredSet = new Set(typeRule?.required ?? []);
  const recommendedSet = new Set(typeRule?.recommended ?? []);
  const nestedSuggestions = useMemo(() => getNestedBlockSuggestions(schemaType), [schemaType]);

  const propertySuggestions = useMemo(
    () => getPropertiesForType(schemaType, vocab, rules, allKeys),
    [schemaType, vocab, rules, allKeys],
  );

  const filteredSuggestions = useMemo(() => {
    const q = fieldQuery.trim().toLowerCase();
    if (!q) return propertySuggestions;
    return propertySuggestions.filter(
      (s) =>
        s.name.toLowerCase().includes(q) ||
        s.ranges.some((r) => r.toLowerCase().includes(q)),
    );
  }, [propertySuggestions, fieldQuery]);

  const loopVars = useMemo(() => {
    if (!repeatSource) return [];
    const matched = arrayVariables.find((a) => a.key === repeatSource);
    const keys = matched ? matched.itemKeys : ['position', 'index'];
    return keys.map((k) => `item.${k}`);
  }, [repeatSource, arrayVariables]);

  const handlePickProperty = (prop: PropertySuggestion) => {
    if (prop.isNestedObject) {
      const matchingPreset = nestedSuggestions.find((s) => s.fieldKey === prop.name);
      const targetRange = prop.ranges[0] ?? 'Thing';
      const initialValue = matchingPreset
        ? matchingPreset.value
        : { '@type': targetRange, name: '' };
      onAddNestedBlock(path, prop.name, initialValue);
    } else {
      onUpdateFieldAtPath(path, prop.name, '');
    }
    setFieldQuery('');
    setPickerOpen(false);
  };

  const handleAddCustomField = () => {
    const clean = fieldQuery.trim();
    if (!clean) return;
    const exactMatch = propertySuggestions.find(
      (s) => s.name.toLowerCase() === clean.toLowerCase(),
    );
    if (exactMatch) {
      handlePickProperty(exactMatch);
      return;
    }
    onUpdateFieldAtPath(path, clean, '');
    setFieldQuery('');
    setPickerOpen(false);
  };

  const insertVarIntoField = (fieldKey: string, varName: string) => {
    const token = `{{${varName}}}`;
    const curr = stringifyScalar(fieldsMap[fieldKey]);
    onUpdateFieldAtPath(path, fieldKey, curr ? `${curr} ${token}` : token);
    setOpenVarField(null);
  };

  const statusDotForField = (key: string) => {
    if (requiredSet.has(key)) {
      return (
        <span
          title="Required — обязательное поле"
          className="h-1.5 w-1.5 shrink-0 rounded-full bg-rose-400 ring-2 ring-rose-500/25"
        />
      );
    }
    if (recommendedSet.has(key)) {
      return (
        <span
          title="Recommended — рекомендуемое поле"
          className="h-1.5 w-1.5 shrink-0 rounded-full bg-amber-400 ring-2 ring-amber-500/20"
        />
      );
    }
    return <span className="h-1.5 w-1.5 shrink-0" />;
  };

  return (
    <div className="space-y-1.5">
      {/* Header + Add Field/Block Picker */}
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <div className="flex items-center gap-2.5">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Поля ({scalarEntries.length})
            {nestedEntries.length > 0 && ` · Вложения (${nestedEntries.length})`}
          </span>
          <span className="hidden items-center gap-2 text-[10px] text-slate-500 sm:inline-flex">
            <span className="inline-flex items-center gap-1">
              <span className="h-1.5 w-1.5 rounded-full bg-rose-400" />
              Req
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-1.5 w-1.5 rounded-full bg-amber-400" />
              Rec
            </span>
          </span>
        </div>

        <div className="relative">
          <div className="flex items-center gap-1">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2 top-1/2 h-3 w-3 -translate-y-1/2 text-slate-500" />
              <input
                type="text"
                value={fieldQuery}
                onFocus={() => setPickerOpen(true)}
                onChange={(e) => {
                  setFieldQuery(e.target.value);
                  setPickerOpen(true);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleAddCustomField();
                  } else if (e.key === 'Escape') {
                    setPickerOpen(false);
                  }
                }}
                placeholder="Добавить поле / блок..."
                className="w-44 rounded border border-slate-700 bg-slate-800 py-0.5 pl-6 pr-2 text-[11px] text-slate-100 placeholder:text-slate-500 focus:border-indigo-500 focus:outline-none"
              />
            </div>
            <button
              type="button"
              onClick={() => {
                if (fieldQuery.trim()) {
                  handleAddCustomField();
                } else {
                  setPickerOpen((v) => !v);
                }
              }}
              className="inline-flex items-center gap-1 rounded bg-indigo-600/20 px-1.5 py-0.5 text-[11px] font-medium text-indigo-200 ring-1 ring-indigo-500/40 hover:bg-indigo-600/30"
            >
              <Plus className="h-3 w-3" /> Добавить
            </button>
          </div>

          {pickerOpen && (
            <div className="absolute right-0 z-30 mt-1.5 w-80 rounded-lg border border-slate-700 bg-slate-900 shadow-2xl">
              <div className="flex items-center justify-between border-b border-slate-800 px-3 py-1.5 text-[11px] text-slate-400">
                <span>
                  Свойства для <strong className="text-slate-200">{schemaType ?? 'Thing'}</strong>
                </span>
                <button
                  type="button"
                  onClick={() => setPickerOpen(false)}
                  className="text-slate-500 hover:text-slate-200"
                >
                  Закрыть
                </button>
              </div>

              <div className="max-h-64 overflow-y-auto p-1.5 space-y-2">
                {!fieldQuery.trim() && nestedSuggestions.length > 0 && (
                  <div>
                    <div className="px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-emerald-400">
                      Готовые вложенные блоки
                    </div>
                    <ul className="space-y-0.5">
                      {nestedSuggestions.map((s, idx) => (
                        <li key={`${s.fieldKey}-${idx}`}>
                          <button
                            type="button"
                            onClick={() => {
                              onAddNestedBlock(path, s.fieldKey, s.value);
                              setPickerOpen(false);
                            }}
                            className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs text-emerald-200 hover:bg-slate-800"
                          >
                            <Braces className="h-3 w-3 shrink-0 text-emerald-400" />
                            <span>{s.label}</span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                <div>
                  <div className="px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                    Свойства Schema.org
                  </div>
                  <ul className="space-y-0.5">
                    {filteredSuggestions.length === 0 ? (
                      <li className="px-2.5 py-2 text-xs text-slate-500">
                        {fieldQuery.trim() ? (
                          <button
                            type="button"
                            onClick={handleAddCustomField}
                            className="flex w-full items-center justify-between rounded bg-slate-800 px-2 py-1.5 text-left text-indigo-300 hover:bg-slate-700"
                          >
                            <span>Добавить кастомное поле «{fieldQuery.trim()}»</span>
                            <Plus className="h-3.5 w-3.5" />
                          </button>
                        ) : (
                          'Все известные свойства уже добавлены.'
                        )}
                      </li>
                    ) : (
                      filteredSuggestions.map((prop) => {
                        const propHint = getFieldHint(prop.name, schemaType, prop.ranges);
                        return (
                          <li key={prop.name}>
                            <button
                              type="button"
                              onClick={() => handlePickProperty(prop)}
                              className="w-full rounded-md px-2.5 py-1.5 text-left text-xs hover:bg-slate-800"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <div className="flex min-w-0 items-center gap-1.5">
                                  {prop.isNestedObject && (
                                    <Braces className="h-3 w-3 shrink-0 text-emerald-400" />
                                  )}
                                  <span className="truncate font-mono font-medium text-slate-100">
                                    {prop.name}
                                  </span>
                                  {prop.group === 'required' && (
                                    <span className="rounded bg-rose-500/20 px-1 py-0.2 text-[9px] font-semibold text-rose-300">
                                      REQ
                                    </span>
                                  )}
                                  {prop.group === 'recommended' && (
                                    <span className="rounded bg-amber-500/20 px-1 py-0.2 text-[9px] font-semibold text-amber-300">
                                      REC
                                    </span>
                                  )}
                                </div>
                                <span className="shrink-0 font-mono text-[10px] text-slate-400">
                                  {prop.ranges.slice(0, 2).join(' | ')}
                                </span>
                              </div>
                              <div className="mt-0.5 truncate text-[10px] text-slate-400">
                                {propHint.description}
                              </div>
                            </button>
                          </li>
                        );
                      })
                    )}
                  </ul>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Missing required pills */}
      {typeRule && (
        <div className="flex flex-wrap gap-1">
          {typeRule.required
            .filter((r) => !allKeys.includes(r))
            .map((missingReq) => {
              const suggestion = propertySuggestions.find((p) => p.name === missingReq);
              return (
                <button
                  key={missingReq}
                  type="button"
                  onClick={() => {
                    if (suggestion) handlePickProperty(suggestion);
                    else onUpdateFieldAtPath(path, missingReq, '');
                  }}
                  className="inline-flex items-center gap-1 rounded bg-rose-500/10 px-1.5 py-0.5 text-[10px] text-rose-300 ring-1 ring-rose-500/30 hover:bg-rose-500/20"
                >
                  <Plus className="h-2.5 w-2.5" /> REQ: {missingReq}
                </button>
              );
            })}
        </div>
      )}

      {/* Scalar fields */}
      {scalarEntries.length > 0 && (
        <div className="divide-y divide-slate-800/60 rounded-md border border-slate-800/80 bg-slate-900/40">
          {scalarEntries.map(([key, val]) => {
            const mergeDir = isMergeDirective(val) ? val : null;
            const plainArr = Array.isArray(val) ? val : null;
            const unsetDir = isUnsetDirective(val);
            const rawStr = stringifyScalar(val);
            const compiledPreview =
              !mergeDir && !plainArr && !unsetDir
                ? lookupCompiledFieldValue(
                    compiledJsonLd,
                    rootNode,
                    rootSchemaType,
                    path,
                    key,
                  )
                : null;

            return (
              <div key={key} className="px-2 py-1 hover:bg-slate-800/25">
                <div className="relative flex items-center gap-1.5">
                  <div className="flex w-28 shrink-0 items-center gap-1.5 sm:w-32">
                    {statusDotForField(key)}
                    <FieldHintTooltip
                      fieldKey={key}
                      schemaType={schemaType}
                      requirement={
                        requiredSet.has(key)
                          ? 'required'
                          : recommendedSet.has(key)
                            ? 'recommended'
                            : 'optional'
                      }
                      ranges={vocab?.properties[key]?.ranges}
                    >
                      <span className="truncate font-mono text-[11px] font-medium text-slate-200">
                        {key}
                      </span>
                    </FieldHintTooltip>
                  </div>

                  <div className="relative min-w-0 flex-1">
                    {unsetDir ? (
                      <div className="flex items-center justify-between rounded border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[11px] text-amber-200">
                        <span>$unset</span>
                        <button
                          type="button"
                          onClick={() => onUpdateFieldAtPath(path, key, '')}
                          className="text-[10px] underline hover:text-amber-100"
                        >
                          Вернуть
                        </button>
                      </div>
                    ) : mergeDir ? (
                      <div className="space-y-1 rounded border border-indigo-500/20 bg-slate-950/70 p-1.5">
                        <div className="flex items-center justify-between gap-1.5 text-[11px]">
                          <span className="flex items-center gap-1 font-medium text-indigo-300">
                            <ListPlus className="h-3 w-3" />
                            $merge
                          </span>
                          <select
                            value={mergeDir.$merge}
                            onChange={(e) =>
                              onUpdateFieldAtPath(path, key, {
                                $merge: e.target.value,
                                items: mergeDir.items,
                              })
                            }
                            className="rounded border border-slate-700 bg-slate-800 px-1.5 py-0.5 text-[11px] text-slate-100"
                          >
                            <option value="append">append</option>
                            <option value="replace">replace</option>
                            <option value="remove">remove</option>
                          </select>
                        </div>
                        <div className="space-y-1">
                          {mergeDir.items.map((item, idx) => (
                            <div key={idx} className="flex items-center gap-1">
                              <input
                                type="text"
                                value={stringifyScalar(item)}
                                onChange={(e) => {
                                  const nextItems = [...mergeDir.items];
                                  nextItems[idx] = e.target.value;
                                  onUpdateFieldAtPath(path, key, {
                                    $merge: mergeDir.$merge,
                                    items: nextItems,
                                  });
                                }}
                                className="flex-1 rounded border border-slate-700 bg-slate-900 px-1.5 py-0.5 font-mono text-xs text-slate-100"
                              />
                              <button
                                type="button"
                                onClick={() =>
                                  onUpdateFieldAtPath(path, key, {
                                    $merge: mergeDir.$merge,
                                    items: mergeDir.items.filter((_, i) => i !== idx),
                                  })
                                }
                                className="rounded p-0.5 text-slate-500 hover:text-rose-400"
                              >
                                <Trash2 className="h-3 w-3" />
                              </button>
                            </div>
                          ))}
                          <button
                            type="button"
                            onClick={() =>
                              onUpdateFieldAtPath(path, key, {
                                $merge: mergeDir.$merge,
                                items: [...mergeDir.items, ''],
                              })
                            }
                            className="inline-flex items-center gap-1 text-[10px] text-indigo-300 hover:text-indigo-200"
                          >
                            <Plus className="h-2.5 w-2.5" /> Добавить
                          </button>
                        </div>
                      </div>
                    ) : plainArr ? (
                      <div className="space-y-1 rounded border border-slate-800 bg-slate-950/70 p-1.5">
                        {plainArr.map((item, idx) => (
                          <div key={idx} className="flex items-center gap-1">
                            <input
                              type="text"
                              value={stringifyScalar(item)}
                              onChange={(e) => {
                                const nextArr = [...plainArr];
                                nextArr[idx] = e.target.value;
                                onUpdateFieldAtPath(path, key, nextArr);
                              }}
                              className="flex-1 rounded border border-slate-700 bg-slate-900 px-1.5 py-0.5 font-mono text-xs text-slate-100"
                            />
                            <button
                              type="button"
                              onClick={() =>
                                onUpdateFieldAtPath(
                                  path,
                                  key,
                                  plainArr.filter((_, i) => i !== idx),
                                )
                              }
                              className="rounded p-0.5 text-slate-500 hover:text-rose-400"
                            >
                              <Trash2 className="h-3 w-3" />
                            </button>
                          </div>
                        ))}
                        <button
                          type="button"
                          onClick={() => onUpdateFieldAtPath(path, key, [...plainArr, ''])}
                          className="inline-flex items-center gap-1 text-[10px] text-indigo-300 hover:text-indigo-200"
                        >
                          <Plus className="h-2.5 w-2.5" /> Добавить
                        </button>
                      </div>
                    ) : (
                      <TemplateTokenInput
                        value={rawStr}
                        onChange={(next) => onUpdateFieldAtPath(path, key, parseScalar(next))}
                        placeholder="Значение или {{переменная}}"
                      />
                    )}
                  </div>

                  <div className="flex shrink-0 items-center gap-0.5">
                    {!unsetDir && !mergeDir && !plainArr && (
                      <button
                        type="button"
                        title="Вставить переменную"
                        onClick={() => setOpenVarField((prev) => (prev === key ? null : key))}
                        className={`rounded border px-1.5 py-0.5 font-mono text-[10px] leading-tight transition ${
                          openVarField === key
                            ? 'border-indigo-500 bg-indigo-600/25 text-indigo-200'
                            : 'border-slate-700 bg-slate-800 text-indigo-300 hover:bg-slate-700'
                        }`}
                      >
                        {'{{ }}'}
                      </button>
                    )}
                    {layerKey === 'override' && !unsetDir && (
                      <button
                        type="button"
                        onClick={() => onUpdateFieldAtPath(path, key, { $unset: true })}
                        className="rounded bg-slate-800 px-1 py-0.5 text-[9px] text-amber-300 hover:bg-slate-700"
                      >
                        $unset
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onDeleteFieldAtPath(path, key)}
                      title="Удалить поле"
                      className="rounded p-1 text-slate-500 hover:bg-rose-500/10 hover:text-rose-400"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>

                  {openVarField === key && !unsetDir && !mergeDir && !plainArr && (
                    <div className="absolute right-0 top-full z-30 mt-1 w-64 rounded-lg border border-slate-700 bg-slate-900 p-1.5 shadow-2xl">
                      <div className="mb-1 flex items-center justify-between px-2 py-0.5 text-[10px] text-slate-400">
                        <span>Переменные</span>
                        <button
                          type="button"
                          onClick={() => setOpenVarField(null)}
                          className="text-slate-500 hover:text-slate-200"
                        >
                          ✕
                        </button>
                      </div>
                      <div className="max-h-56 overflow-y-auto space-y-2">
                        {loopVars.length > 0 && (
                          <div>
                            <div className="px-2 py-0.5 text-[10px] font-semibold text-amber-300">
                              Переменные цикла ({repeatSource})
                            </div>
                            <ul className="space-y-0.5">
                              {loopVars.map((v) => (
                                <li key={v}>
                                  <button
                                    type="button"
                                    onClick={() => insertVarIntoField(key, v)}
                                    className="w-full rounded px-2 py-1 text-left font-mono text-[11px] text-amber-200 hover:bg-slate-800"
                                  >
                                    {`{{${v}}}`}
                                  </button>
                                </li>
                              ))}
                            </ul>
                          </div>
                        )}
                        <div>
                          <div className="px-2 py-0.5 text-[10px] font-semibold text-slate-400">
                            Переменные проекта
                          </div>
                          <ul className="space-y-0.5">
                            {availableVariables.map((v) => (
                              <li key={v}>
                                <button
                                  type="button"
                                  onClick={() => insertVarIntoField(key, v)}
                                  className="w-full rounded px-2 py-1 text-left font-mono text-[11px] text-indigo-300 hover:bg-slate-800"
                                >
                                  {`{{${v}}}`}
                                </button>
                              </li>
                            ))}
                          </ul>
                        </div>
                      </div>
                    </div>
                  )}
                </div>

                {compiledPreview !== null && compiledPreview !== rawStr && (
                  <div className="mt-0.5 truncate pl-[118px] pr-10 font-mono text-[10px] leading-tight text-emerald-400/85 sm:pl-[134px]">
                    → {compiledPreview}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Nested child blocks rendered inline ("поля в полях") */}
      {nestedEntries.length > 0 && (
        <div className="space-y-1.5">
          {nestedEntries.map(([fieldKey, val]) => {
            const childPath: BlockPath = {
              nodeId: path.nodeId,
              segments: [...path.segments, { kind: 'field', key: fieldKey }],
            };

            if (Array.isArray(val)) {
              return val.map((item, idx) => {
                if (!isPlainRecord(item)) return null;
                const itemPath: BlockPath = {
                  nodeId: path.nodeId,
                  segments: [...childPath.segments, { kind: 'array_item', index: idx }],
                };
                return (
                  <NestedBlockCard
                    key={pathKey(itemPath)}
                    layerKey={layerKey}
                    rootNode={rootNode}
                    rootSchemaType={rootSchemaType}
                    parentSchemaType={schemaType}
                    fieldKey={`${fieldKey}[${idx}]`}
                    value={item}
                    path={itemPath}
                    repeatSource={repeatSource}
                    selectedKey={selectedKey}
                    collapsedPaths={collapsedPaths}
                    vocab={vocab}
                    rules={rules}
                    allEntities={allEntities}
                    availableVariables={availableVariables}
                    arrayVariables={arrayVariables}
                    compiledJsonLd={compiledJsonLd}
                    onToggleCollapse={onToggleCollapse}
                    onSelectPath={onSelectPath}
                    onUpdateFieldAtPath={onUpdateFieldAtPath}
                    onDeleteFieldAtPath={onDeleteFieldAtPath}
                    onUpdateMetaAtPath={onUpdateMetaAtPath}
                    onAddNestedBlock={onAddNestedBlock}
                    onDeleteBlock={onDeleteBlock}
                    onJumpToIdRef={onJumpToIdRef}
                  />
                );
              });
            }

            if (!isPlainRecord(val)) return null;

            return (
              <NestedBlockCard
                key={pathKey(childPath)}
                layerKey={layerKey}
                rootNode={rootNode}
                rootSchemaType={rootSchemaType}
                parentSchemaType={schemaType}
                fieldKey={fieldKey}
                value={val}
                path={childPath}
                repeatSource={repeatSource}
                selectedKey={selectedKey}
                collapsedPaths={collapsedPaths}
                vocab={vocab}
                rules={rules}
                allEntities={allEntities}
                availableVariables={availableVariables}
                arrayVariables={arrayVariables}
                compiledJsonLd={compiledJsonLd}
                onToggleCollapse={onToggleCollapse}
                onSelectPath={onSelectPath}
                onUpdateFieldAtPath={onUpdateFieldAtPath}
                onDeleteFieldAtPath={onDeleteFieldAtPath}
                onUpdateMetaAtPath={onUpdateMetaAtPath}
                onAddNestedBlock={onAddNestedBlock}
                onDeleteBlock={onDeleteBlock}
                onJumpToIdRef={onJumpToIdRef}
              />
            );
          })}
        </div>
      )}
    </div>
  );
}

interface NestedBlockCardProps {
  layerKey: LayerKey;
  rootNode: NodeIr;
  rootSchemaType: string | undefined;
  parentSchemaType?: string;
  fieldKey: string;
  value: Record<string, unknown>;
  path: BlockPath;
  repeatSource: string | null;
  selectedKey: string | null;
  collapsedPaths: Set<string>;
  vocab: SchemaVocab | null;
  rules: RuleSet | null;
  allEntities: EntityRefOption[];
  availableVariables: string[];
  arrayVariables: ArrayVariableInfo[];
  compiledJsonLd: Record<string, unknown> | undefined;
  onToggleCollapse: (key: string) => void;
  onSelectPath: (path: BlockPath) => void;
  onUpdateFieldAtPath: (path: BlockPath, key: string, value: unknown) => void;
  onDeleteFieldAtPath: (path: BlockPath, key: string) => void;
  onUpdateMetaAtPath: (path: BlockPath, patch: BlockMetaPatch) => void;
  onAddNestedBlock: (
    parentPath: BlockPath,
    fieldKey: string,
    value: Record<string, unknown>,
  ) => void;
  onDeleteBlock: (path: BlockPath) => void;
  onJumpToIdRef: (idRef: string) => void;
}

function NestedBlockCard({
  layerKey,
  rootNode,
  rootSchemaType,
  parentSchemaType,
  fieldKey,
  value,
  path,
  repeatSource,
  selectedKey,
  collapsedPaths,
  vocab,
  rules,
  allEntities,
  availableVariables,
  arrayVariables,
  compiledJsonLd,
  onToggleCollapse,
  onSelectPath,
  onUpdateFieldAtPath,
  onDeleteFieldAtPath,
  onUpdateMetaAtPath,
  onAddNestedBlock,
  onDeleteBlock,
  onJumpToIdRef,
}: NestedBlockCardProps) {
  const [manualIdMode, setManualIdMode] = useState(false);
  const key = pathKey(path);
  const isCollapsed = collapsedPaths.has(key);
  const isSelected = selectedKey === key;

  const isIdRef = isPureIdRef(value);
  const isRepeat = isRepeatSpecObject(value);

  const repeatSpec = isRepeat ? value.$repeat : null;
  const repeatSrc =
    repeatSpec && typeof repeatSpec.source === 'string' ? repeatSpec.source : '';
  const repeatOnInvalid =
    repeatSpec && repeatSpec.on_invalid === 'fail' ? 'fail' : 'skip_warn';
  const repeatTpl =
    repeatSpec && isPlainRecord(repeatSpec.template) ? repeatSpec.template : {};
  const repeatArrayInfo = isRepeat
    ? arrayVariables.find((a) => a.key === repeatSrc)
    : undefined;

  const childSchemaType = isRepeat
    ? extractSchemaType(repeatTpl['@type'])
    : extractSchemaType(value['@type']);

  const linkedEntity = isIdRef
    ? allEntities.find((ent) => {
        if (ent.atId === value['@id']) return true;
        const frag = value['@id'].includes('#') ? `#${value['@id'].split('#').pop()}` : '';
        return frag !== '' && ent.atId.endsWith(frag);
      })
    : undefined;

  const summaryText = isIdRef
    ? linkedEntity
      ? `→ ${linkedEntity.schemaType} (${linkedEntity.layer})`
      : value['@id']
    : isRepeat
      ? `${repeatSrc || 'array'} (${repeatArrayInfo ? `${repeatArrayInfo.count} эл.` : '0 эл.'})`
      : `${Object.keys(value).filter((k) => !k.startsWith('@') && !k.startsWith('$')).length} пол.`;

  const borderTheme = isIdRef
    ? 'border-sky-500/30 bg-sky-500/5'
    : isRepeat
      ? 'border-amber-500/30 bg-amber-500/5'
      : 'border-emerald-500/25 bg-slate-900/70';

  if (isIdRef) {
    return (
      <div
        data-block-key={key}
        className={`rounded-md border border-sky-500/25 bg-sky-500/5 px-2 py-1 transition ${
          isSelected ? 'ring-1 ring-indigo-500/70' : ''
        }`}
      >
        <div className="flex items-center gap-1.5">
          <div className="flex w-28 shrink-0 items-center gap-1.5 sm:w-32">
            <span
              title="Ссылка @id на существующий Элемент графа (без дублирования полей)"
              className="shrink-0"
            >
              <Link2 className="h-3 w-3 text-sky-400" />
            </span>
            <FieldHintTooltip
              fieldKey={fieldKey}
              schemaType={parentSchemaType}
              ranges={vocab?.properties[fieldKey]?.ranges}
            >
              <span className="truncate font-mono text-[11px] font-semibold text-slate-100">
                {fieldKey}
              </span>
            </FieldHintTooltip>
          </div>

          <div className="min-w-0 flex-1">
            {manualIdMode ? (
              <input
                type="text"
                value={value['@id']}
                onChange={(e) => onUpdateMetaAtPath(path, { targetId: e.target.value })}
                placeholder="{{site.url}}/#entity"
                className="w-full rounded border border-sky-500/50 bg-slate-950/90 px-2 py-0.5 font-mono text-xs text-slate-100 focus:border-sky-400 focus:outline-none"
              />
            ) : (
              <select
                value={linkedEntity?.atId ?? ''}
                onChange={(e) => {
                  if (e.target.value) {
                    onUpdateMetaAtPath(path, { targetId: e.target.value });
                  }
                }}
                className="w-full min-w-0 max-w-full truncate rounded border border-slate-700/80 bg-slate-950/90 px-2 py-0.5 text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
              >
                <option value="">— Выберите Элемент графа —</option>
                {allEntities.map((ent) => (
                  <option key={`${ent.layer}-${ent.nodeId}`} value={ent.atId}>
                    {ent.displayName}
                  </option>
                ))}
              </select>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-0.5">
            <button
              type="button"
              onClick={() => setManualIdMode((v) => !v)}
              title="Указать @id вручную"
              className={`rounded p-1 transition ${
                manualIdMode
                  ? 'bg-sky-500/20 text-sky-300'
                  : 'text-slate-500 hover:bg-slate-800 hover:text-slate-200'
              }`}
            >
              <Pencil className="h-3 w-3" />
            </button>
            {linkedEntity && (
              <button
                type="button"
                onClick={() => onJumpToIdRef(value['@id'])}
                title={`Перейти к ${linkedEntity.schemaType} (${linkedEntity.layer})`}
                className="inline-flex items-center gap-0.5 rounded bg-sky-500/15 px-1.5 py-0.5 text-[10px] font-medium text-sky-300 hover:bg-sky-500/25"
              >
                <ArrowUpRight className="h-3 w-3" />
              </button>
            )}
            <button
              type="button"
              onClick={() => onDeleteBlock(path)}
              title="Удалить ссылку"
              className="rounded p-1 text-slate-500 hover:bg-rose-500/10 hover:text-rose-400"
            >
              <Trash2 className="h-3 w-3" />
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      data-block-key={key}
      className={`rounded-md border transition ${borderTheme} ${
        isSelected ? 'ring-1 ring-indigo-500/70' : ''
      }`}
    >
      {/* Card Header */}
      <div
        onClick={() => onToggleCollapse(key)}
        className="flex cursor-pointer items-center justify-between gap-2 px-2 py-1 select-none"
      >
        <div className="flex min-w-0 items-center gap-1.5">
          {isCollapsed ? (
            <ChevronRight className="h-3.5 w-3.5 shrink-0 text-slate-400" />
          ) : (
            <ChevronDown className="h-3.5 w-3.5 shrink-0 text-slate-400" />
          )}
          {isRepeat ? (
            <Repeat className="h-3.5 w-3.5 shrink-0 text-amber-400" />
          ) : (
            <Braces className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
          )}
          <FieldHintTooltip
            fieldKey={fieldKey}
            schemaType={parentSchemaType}
            ranges={vocab?.properties[fieldKey]?.ranges}
          >
            <span className="font-mono text-xs font-semibold text-slate-100">{fieldKey}</span>
          </FieldHintTooltip>
          {childSchemaType && (
            <span className="rounded bg-slate-800 px-1 py-px text-[9px] text-slate-300">
              {isRepeat ? `$repeat → ${childSchemaType}` : childSchemaType}
            </span>
          )}
          {isCollapsed && (
            <span className="truncate text-[11px] text-slate-400">{summaryText}</span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1" onClick={(e) => e.stopPropagation()}>
          <button
            type="button"
            onClick={() => onDeleteBlock(path)}
            title="Удалить вложенный блок"
            className="rounded p-1 text-slate-500 hover:bg-rose-500/10 hover:text-rose-400"
          >
            <Trash2 className="h-3 w-3" />
          </button>
        </div>
      </div>

      {/* Card Body */}
      {!isCollapsed && (
        <div className="border-t border-slate-800/70 px-2 py-1.5 space-y-1.5">
          {isRepeat ? (
            <div className="space-y-1.5">
              <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-3">
                <label className="block text-xs">
                  <span className="mb-0.5 block text-[10px] text-slate-400">
                    Источник массива {repeatArrayInfo ? `(${repeatArrayInfo.count} эл.)` : ''}
                  </span>
                  {arrayVariables.length > 0 ? (
                    <select
                      value={
                        arrayVariables.some((a) => a.key === repeatSrc) ? repeatSrc : '__custom__'
                      }
                      onChange={(e) => {
                        if (e.target.value !== '__custom__') {
                          onUpdateMetaAtPath(path, { source: e.target.value });
                        }
                      }}
                      className="w-full rounded border border-slate-700 bg-slate-950 px-1.5 py-0.5 font-mono text-[11px] text-slate-100"
                    >
                      {arrayVariables.map((a) => (
                        <option key={a.key} value={a.key}>
                          {a.key} ({a.count} эл.)
                        </option>
                      ))}
                      {!arrayVariables.some((a) => a.key === repeatSrc) && (
                        <option value="__custom__">{repeatSrc || 'Вручную...'}</option>
                      )}
                    </select>
                  ) : (
                    <input
                      type="text"
                      value={repeatSrc}
                      onChange={(e) => onUpdateMetaAtPath(path, { source: e.target.value })}
                      className="w-full rounded border border-slate-700 bg-slate-950 px-1.5 py-0.5 font-mono text-[11px] text-slate-100"
                    />
                  )}
                </label>

                <label className="block text-xs">
                  <span className="mb-0.5 block text-[10px] text-slate-400">Шаблон @type</span>
                  <input
                    type="text"
                    value={childSchemaType ?? ''}
                    onChange={(e) => onUpdateMetaAtPath(path, { '@type': e.target.value })}
                    className="w-full rounded border border-slate-700 bg-slate-950 px-1.5 py-0.5 font-mono text-[11px] text-slate-100"
                  />
                </label>

                <label className="block text-xs">
                  <span className="mb-0.5 block text-[10px] text-slate-400">Битый элемент</span>
                  <select
                    value={repeatOnInvalid}
                    onChange={(e) =>
                      onUpdateMetaAtPath(path, {
                        onInvalid: e.target.value as 'skip_warn' | 'fail',
                      })
                    }
                    className="w-full rounded border border-slate-700 bg-slate-950 px-1.5 py-0.5 text-[11px] text-slate-100"
                  >
                    <option value="skip_warn">skip_warn (пропустить)</option>
                    <option value="fail">fail (блокировать)</option>
                  </select>
                </label>
              </div>

              <BlockContent
                layerKey={layerKey}
                rootNode={rootNode}
                rootSchemaType={rootSchemaType}
                path={path}
                schemaType={childSchemaType}
                fieldsMap={repeatTpl}
                repeatSource={repeatSrc || repeatSource}
                selectedKey={selectedKey}
                collapsedPaths={collapsedPaths}
                vocab={vocab}
                rules={rules}
                allEntities={allEntities}
                availableVariables={availableVariables}
                arrayVariables={arrayVariables}
                compiledJsonLd={compiledJsonLd}
                onToggleCollapse={onToggleCollapse}
                onSelectPath={onSelectPath}
                onUpdateFieldAtPath={onUpdateFieldAtPath}
                onDeleteFieldAtPath={onDeleteFieldAtPath}
                onUpdateMetaAtPath={onUpdateMetaAtPath}
                onAddNestedBlock={onAddNestedBlock}
                onDeleteBlock={onDeleteBlock}
                onJumpToIdRef={onJumpToIdRef}
              />
            </div>
          ) : (
            <BlockContent
              layerKey={layerKey}
              rootNode={rootNode}
              rootSchemaType={rootSchemaType}
              path={path}
              schemaType={childSchemaType}
              fieldsMap={value}
              repeatSource={repeatSource}
              selectedKey={selectedKey}
              collapsedPaths={collapsedPaths}
              vocab={vocab}
              rules={rules}
              allEntities={allEntities}
              availableVariables={availableVariables}
              arrayVariables={arrayVariables}
              compiledJsonLd={compiledJsonLd}
              onToggleCollapse={onToggleCollapse}
              onSelectPath={onSelectPath}
              onUpdateFieldAtPath={onUpdateFieldAtPath}
              onDeleteFieldAtPath={onDeleteFieldAtPath}
              onUpdateMetaAtPath={onUpdateMetaAtPath}
              onAddNestedBlock={onAddNestedBlock}
              onDeleteBlock={onDeleteBlock}
              onJumpToIdRef={onJumpToIdRef}
            />
          )}
        </div>
      )}
    </div>
  );
}

export function PropertyInspector({
  layerKey,
  rootLabel,
  rootNode,
  selectedPath,
  vocab,
  rules,
  allEntities,
  availableVariables,
  arrayVariables,
  compiledJsonLd,
  onSelectPath,
  onUpdateFieldAtPath,
  onDeleteFieldAtPath,
  onUpdateMetaAtPath,
  onAddNestedBlock,
  onDeleteBlock,
  onJumpToIdRef,
}: PropertyInspectorProps) {
  const [collapsedPaths, setCollapsedPaths] = useState<Set<string>>(() => new Set());
  const [showAdvancedMeta, setShowAdvancedMeta] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  const selectedKey = selectedPath ? pathKey(selectedPath) : null;

  // Auto-expand ancestors when user clicks a nested item in the left tree & scroll it into view
  useEffect(() => {
    if (!selectedPath || selectedPath.segments.length === 0) return;

    const keysToExpand: string[] = [];
    for (let i = 1; i <= selectedPath.segments.length; i += 1) {
      keysToExpand.push(
        pathKey({ nodeId: selectedPath.nodeId, segments: selectedPath.segments.slice(0, i) }),
      );
    }

    setCollapsedPaths((prev) => {
      let changed = false;
      const next = new Set(prev);
      for (const k of keysToExpand) {
        if (next.delete(k)) changed = true;
      }
      return changed ? next : prev;
    });

    const targetKey = pathKey(selectedPath);
    const el = containerRef.current?.querySelector(`[data-block-key="${CSS.escape(targetKey)}"]`);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }, [selectedPath]);

  if (!rootNode) {
    return (
      <div className="flex h-full items-center justify-center p-6 text-xs text-slate-500">
        Выберите Элемент в «Иерархии блоков» слева.
      </div>
    );
  }

  const rootPath: BlockPath = { nodeId: rootNode.id, segments: [] };
  const ownType = extractSchemaType(rootNode['@type']);
  const rootSchemaType =
    ownType ?? (rootLabel.includes('→') ? rootLabel.split('→').pop()?.trim() : undefined);

  const allNestedKeys: string[] = [];
  collectAllNestedKeys(rootNode.id, rootNode.fields, [], allNestedKeys);
  const allCollapsed =
    allNestedKeys.length > 0 && allNestedKeys.every((k) => collapsedPaths.has(k));

  const toggleCollapseAll = () => {
    if (allCollapsed) {
      setCollapsedPaths(new Set());
    } else {
      setCollapsedPaths(new Set(allNestedKeys));
    }
  };

  const toggleCollapseKey = (k: string) => {
    setCollapsedPaths((prev) => {
      const next = new Set(prev);
      if (next.has(k)) next.delete(k);
      else next.add(k);
      return next;
    });
  };

  return (
    <div ref={containerRef} className="flex h-full flex-col overflow-y-auto p-2.5 space-y-2">
      {/* Root Element Header */}
      <section className="rounded-lg border border-slate-800 bg-slate-900/60 px-2.5 py-1.5 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] uppercase text-indigo-300">
              {layerKey}
            </span>
            <h2 className="text-sm font-semibold text-slate-100">{rootLabel}</h2>
            {rootNode['@id'] && (
              <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-slate-400">
                {rootNode['@id']}
              </span>
            )}
            {rootNode.disabled && (
              <span className="rounded bg-rose-500/20 px-1.5 py-0.5 text-[10px] text-rose-300">
                Отключён
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5">
            {allNestedKeys.length > 0 && (
              <button
                type="button"
                onClick={toggleCollapseAll}
                className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-800 px-2 py-0.5 text-[11px] text-slate-300 hover:bg-slate-700"
              >
                {allCollapsed ? (
                  <>
                    <ChevronsUpDown className="h-3 w-3" />
                    Развернуть все
                  </>
                ) : (
                  <>
                    <ChevronsDownUp className="h-3 w-3" />
                    Свернуть все
                  </>
                )}
              </button>
            )}

            <button
              type="button"
              onClick={() => setShowAdvancedMeta((v) => !v)}
              className="inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] text-slate-400 hover:bg-slate-800 hover:text-slate-200"
            >
              <Settings2 className="h-3 w-3" />
              Настройки
              {showAdvancedMeta ? (
                <ChevronDown className="h-3 w-3" />
              ) : (
                <ChevronRight className="h-3 w-3" />
              )}
            </button>
          </div>
        </div>

        {showAdvancedMeta && (
          <div className="border-t border-slate-800 pt-2 space-y-2">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <label className="block text-xs">
                <span className="mb-1 block text-slate-400">@type</span>
                <select
                  value={ownType ?? ''}
                  onChange={(e) => onUpdateMetaAtPath(rootPath, { '@type': e.target.value })}
                  className="w-full rounded border border-slate-700 bg-slate-800 px-2 py-1.5 text-xs text-slate-100"
                >
                  <option value="">(Наследовать от родителя)</option>
                  {MVP_SCHEMA_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                  {ownType && !MVP_SCHEMA_TYPES.includes(ownType as never) && (
                    <option value={ownType}>{ownType}</option>
                  )}
                </select>
              </label>

              <label
                className="block text-xs"
                title="Уникальный идентификатор узла в JSON-LD графе (например {{page.url}}#product) для связей по @id и слияния слоёв"
              >
                <span className="mb-1 block text-slate-400">@id</span>
                <input
                  type="text"
                  value={rootNode['@id'] ?? ''}
                  placeholder="{{page.url}}#entity"
                  onChange={(e) => onUpdateMetaAtPath(rootPath, { '@id': e.target.value })}
                  className="w-full rounded border border-slate-700 bg-slate-800 px-2 py-1.5 font-mono text-xs text-slate-100"
                />
              </label>

              <label
                className="block text-xs"
                title="Условие вывода узла: блок попадёт в разметку, только если указанная переменная не пуста"
              >
                <span className="mb-1 block text-slate-400">$if (условие)</span>
                <input
                  type="text"
                  value={rootNode.$if ?? ''}
                  placeholder="acf.faq_items"
                  onChange={(e) => onUpdateMetaAtPath(rootPath, { $if: e.target.value })}
                  className="w-full rounded border border-slate-700 bg-slate-800 px-2 py-1.5 font-mono text-xs text-slate-100"
                />
              </label>
            </div>

            <label className="inline-flex items-center gap-1.5 text-xs text-slate-300">
              <input
                type="checkbox"
                checked={Boolean(rootNode.disabled)}
                onChange={(e) => onUpdateMetaAtPath(rootPath, { disabled: e.target.checked })}
                className="rounded border-slate-600 bg-slate-800 text-indigo-500"
              />
              Отключён (disabled) на этом уровне
            </label>
          </div>
        )}
      </section>

      {/* Root Element Content + Recursive Nested Cards */}
      <BlockContent
        layerKey={layerKey}
        rootNode={rootNode}
        rootSchemaType={rootSchemaType}
        path={rootPath}
        schemaType={rootSchemaType}
        fieldsMap={rootNode.fields}
        repeatSource={null}
        selectedKey={selectedKey}
        collapsedPaths={collapsedPaths}
        vocab={vocab}
        rules={rules}
        allEntities={allEntities}
        availableVariables={availableVariables}
        arrayVariables={arrayVariables}
        compiledJsonLd={compiledJsonLd}
        onToggleCollapse={toggleCollapseKey}
        onSelectPath={onSelectPath}
        onUpdateFieldAtPath={onUpdateFieldAtPath}
        onDeleteFieldAtPath={onDeleteFieldAtPath}
        onUpdateMetaAtPath={onUpdateMetaAtPath}
        onAddNestedBlock={onAddNestedBlock}
        onDeleteBlock={onDeleteBlock}
        onJumpToIdRef={onJumpToIdRef}
      />
    </div>
  );
}
