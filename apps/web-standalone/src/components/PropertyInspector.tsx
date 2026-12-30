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
import type { SiteMode } from '../domain/localProject';
import {
  MVP_SCHEMA_TYPES,
  type ConnectorDiscovery,
  type LayerKey,
  type NodeIr,
  type RuleSet,
  type SchemaVocab,
} from '../domain/types';
import {
  buildDiscoveryVariableGroups,
  findNearestTypeRule,
  getPropertiesForType,
  lookupCompiledFieldValue,
  validateFieldValue,
  type ArrayVariableInfo,
  type EntityRefOption,
  type PropertySuggestion,
} from '../domain/vocabHelpers';

import { getFieldHint } from '../domain/fieldHints';
import { FieldHintTooltip } from './FieldHintTooltip';
import { NotionSelect, type NotionSelectOption } from './NotionSelect';
import { OverlayScrollArea } from './OverlayScrollArea';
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
  siteMode?: SiteMode;
  discovery?: ConnectorDiscovery | null;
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
  siteMode?: SiteMode;
  discovery?: ConnectorDiscovery | null;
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
  siteMode = 'cms',
  discovery,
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
  const [varQuery, setVarQuery] = useState('');
  const pickerRef = useRef<HTMLDivElement>(null);
  const varPopoverRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!pickerOpen) return;
    const onDocClick = (event: MouseEvent) => {
      if (pickerRef.current && !pickerRef.current.contains(event.target as Node)) {
        setPickerOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setPickerOpen(false);
    };
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [pickerOpen]);

  useEffect(() => {
    if (!openVarField) return;
    const onDocClick = (event: MouseEvent) => {
      if (varPopoverRef.current && !varPopoverRef.current.contains(event.target as Node)) {
        setOpenVarField(null);
        setVarQuery('');
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpenVarField(null);
        setVarQuery('');
      }
    };
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [openVarField]);

  const discoveryGroups = useMemo(
    () => buildDiscoveryVariableGroups(discovery ?? null),
    [discovery],
  );
  const discoveredKeySet = useMemo(
    () => new Set((discovery?.fields ?? []).map((f) => f.key)),
    [discovery],
  );
  const normalizedVarQuery = varQuery.trim().toLowerCase();
  const filteredDiscoveryGroups = useMemo(() => {
    if (!normalizedVarQuery) return discoveryGroups;
    return discoveryGroups
      .map((group) => ({
        ...group,
        fields: group.fields.filter(
          (f) =>
            f.key.toLowerCase().includes(normalizedVarQuery) ||
            f.label.toLowerCase().includes(normalizedVarQuery),
        ),
      }))
      .filter((group) => group.fields.length > 0);
  }, [discoveryGroups, normalizedVarQuery]);
  const projectVariables = useMemo(() => {
    const base =
      discoveredKeySet.size > 0
        ? availableVariables.filter((v) => !discoveredKeySet.has(v))
        : availableVariables;
    if (!normalizedVarQuery) return base;
    return base.filter((v) => v.toLowerCase().includes(normalizedVarQuery));
  }, [availableVariables, discoveredKeySet, normalizedVarQuery]);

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

  const typeRule = findNearestTypeRule(schemaType, vocab, rules);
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
  const filteredLoopVars = useMemo(() => {
    if (!normalizedVarQuery) return loopVars;
    return loopVars.filter((v) => v.toLowerCase().includes(normalizedVarQuery));
  }, [loopVars, normalizedVarQuery]);

  const handlePickProperty = (prop: PropertySuggestion) => {
    if (prop.isNestedObject) {
      const matchingPreset = nestedSuggestions.find((s) => s.fieldKey === prop.name);
      const matchingEntity =
        allEntities.find((e) => e.layer === 'global' && prop.ranges.includes(e.schemaType)) ??
        allEntities.find((e) => prop.ranges.includes(e.schemaType));
      const targetRange = prop.ranges[0] ?? 'Thing';
      const initialValue = matchingEntity
        ? { '@id': matchingEntity.atId }
        : matchingPreset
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
    setVarQuery('');
  };

  return (
    <div className="space-y-1.5">
      {/* Header + Add Field/Block Picker */}
      <div ref={pickerRef} className="relative flex flex-wrap items-center justify-between gap-1.5">
        <div className="flex items-center gap-2.5">
          <span className="text-[0.6875rem] font-semibold uppercase tracking-wider text-notion-secondary">
            Поля ({scalarEntries.length})
            {nestedEntries.length > 0 && ` · Вложения (${nestedEntries.length})`}
          </span>
        </div>

        <div className="flex h-6 w-48 items-center gap-1.5 rounded border border-notion-border-strong bg-notion-subtle px-2 focus-within:border-notion-accent">
          <Plus className="h-3 w-3 shrink-0 text-notion-purple" />
          <input
            type="text"
            value={fieldQuery}
            onFocus={() => setPickerOpen(true)}
            onClick={() => setPickerOpen(true)}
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
            className="h-full min-w-0 flex-1 bg-transparent py-0 text-[0.6875rem] leading-none text-notion-text placeholder:text-notion-muted focus:outline-none"
          />
        </div>

        {pickerOpen && (
          <div className="absolute right-0 top-full z-30 mt-1.5 w-full max-w-sm rounded-lg border border-notion-border-strong bg-notion-elevated shadow-2xl">
              <div className="flex items-center justify-between border-b border-notion-border px-3 py-1.5 text-[0.6875rem] text-notion-secondary">
                <span>
                  Свойства для <strong className="text-notion-text">{schemaType ?? 'Thing'}</strong>
                </span>
                <button
                  type="button"
                  onClick={() => setPickerOpen(false)}
                  className="text-notion-muted hover:text-notion-text"
                >
                  Закрыть
                </button>
              </div>

              <div className="max-h-64 overflow-y-auto p-1.5 space-y-2">
                {!fieldQuery.trim() && nestedSuggestions.length > 0 && (
                  <div>
                    <div className="px-2 py-0.5 text-[0.625rem] font-semibold uppercase tracking-wider text-notion-green">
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
                            className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs text-notion-green hover:bg-notion-hover"
                          >
                            <Braces className="h-3 w-3 shrink-0 text-notion-green" />
                            <span>{s.label}</span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                <div>
                  <div className="px-2 py-0.5 text-[0.625rem] font-semibold uppercase tracking-wider text-notion-secondary">
                    Свойства Schema.org
                  </div>
                  <ul className="space-y-0.5">
                    {filteredSuggestions.length === 0 ? (
                      <li className="px-2.5 py-2 text-xs text-notion-muted">
                        {fieldQuery.trim() ? (
                          <button
                            type="button"
                            onClick={handleAddCustomField}
                            className="flex w-full items-center justify-between rounded bg-notion-subtle px-2 py-1.5 text-left text-notion-purple hover:bg-notion-active"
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
                              className="w-full rounded-md px-2.5 py-1.5 text-left text-xs hover:bg-notion-hover"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <div className="flex min-w-0 items-center gap-2">
                                  {prop.isNestedObject && (
                                    <Braces className="h-3 w-3 shrink-0 text-notion-green" />
                                  )}
                                  <span className="truncate font-mono font-medium text-notion-text">
                                    {prop.name}
                                  </span>
                                  {prop.group === 'required' && (
                                    <span className="rounded bg-notion-red-bg px-1 py-0.2 text-[0.5625rem] font-semibold text-notion-red">
                                      REQ
                                    </span>
                                  )}
                                  {prop.group === 'recommended' && (
                                    <span className="rounded bg-notion-amber-bg px-1 py-0.2 text-[0.5625rem] font-semibold text-notion-amber">
                                      REC
                                    </span>
                                  )}
                                </div>
                                <span className="shrink-0 font-mono text-[0.625rem] text-notion-secondary">
                                  {prop.ranges.slice(0, 2).join(' | ')}
                                </span>
                              </div>
                              <div className="mt-0.5 truncate text-[0.625rem] text-notion-secondary">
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
                  className="inline-flex cursor-pointer items-center gap-1 rounded bg-notion-red-bg px-1.5 py-0.5 text-[0.625rem] text-notion-red ring-1 ring-notion-red-border transition hover:opacity-85"
                >
                  <Plus className="h-2.5 w-2.5" /> REQ: {missingReq}
                </button>
              );
            })}
          {(typeRule.required_any_of ?? [])
            .filter((group) => group.length > 0 && !group.some((f) => allKeys.includes(f)))
            .map((group, gIdx) => (
              <span
                key={`any-${gIdx}`}
                className="inline-flex flex-wrap items-center gap-1 rounded bg-notion-red-bg/60 px-1.5 py-0.5 text-[0.625rem] text-notion-red ring-1 ring-notion-red-border"
              >
                <span>REQ (1 из):</span>
                {group.map((field) => {
                  const suggestion = propertySuggestions.find((p) => p.name === field);
                  return (
                    <button
                      key={field}
                      type="button"
                      onClick={() => {
                        if (suggestion) handlePickProperty(suggestion);
                        else onUpdateFieldAtPath(path, field, '');
                      }}
                      className="inline-flex cursor-pointer items-center gap-0.5 rounded bg-notion-red-bg px-1 py-px font-medium text-notion-red hover:underline"
                    >
                      <Plus className="h-2.5 w-2.5" />
                      {field}
                    </button>
                  );
                })}
              </span>
            ))}
        </div>
      )}

      {/* Scalar fields */}
      {scalarEntries.length > 0 && (
        <div className="divide-y divide-notion-border rounded-md border border-notion-border bg-notion-elevated">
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

            const hasEmptyVarResolution =
              rawStr.includes('{{') && (!compiledPreview || compiledPreview.trim() === '');
            const isFieldFilled = unsetDir
              ? true
              : mergeDir
                ? mergeDir.items.some((i) => String(i).trim() !== '')
                : plainArr
                  ? plainArr.some((i) => String(i).trim() !== '')
                  : rawStr.trim() !== '' && !hasEmptyVarResolution;
            const isRequiredEmpty =
              requiredSet.has(key) &&
              !unsetDir &&
              !mergeDir &&
              !plainArr &&
              !isFieldFilled;
            const isRecommendedEmpty =
              recommendedSet.has(key) &&
              !unsetDir &&
              !mergeDir &&
              !plainArr &&
              !isFieldFilled;

            const resolvedForValidation = rawStr.includes('{{') ? compiledPreview : rawStr;
            const fieldFormatError =
              !unsetDir && !mergeDir && !plainArr
                ? validateFieldValue(
                    key,
                    resolvedForValidation,
                    vocab?.properties[key]?.ranges,
                  )
                : null;
            const hasRowError = isRequiredEmpty || Boolean(fieldFormatError);

            return (
              <div
                key={key}
                className="relative px-2.5 py-1 transition first:rounded-t-[5px] last:rounded-b-[5px] hover:bg-notion-hover"
              >
                {(hasRowError || isRecommendedEmpty) && (
                  <span
                    aria-hidden="true"
                    title={
                      fieldFormatError
                        ? fieldFormatError
                        : isRequiredEmpty
                          ? 'Required — заполните обязательное поле'
                          : 'Recommended — рекомендуется заполнить'
                    }
                    className={`pointer-events-none absolute -left-[4px] top-0.5 bottom-0.5 w-[3px] rounded-l-full ${
                      hasRowError ? 'bg-notion-red' : 'bg-notion-amber'
                    }`}
                  />
                )}
                <div className="relative flex flex-col gap-1 @[440px]:flex-row @[440px]:items-start @[440px]:gap-1.5">
                  <div className="flex shrink-0 items-center @[440px]:w-24 @[440px]:pt-1 xl:@[440px]:w-28">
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
                      <span
                        className={`truncate font-mono text-[0.6875rem] font-medium ${
                          hasRowError ? 'text-notion-red' : 'text-notion-text'
                        }`}
                      >
                        {key}
                      </span>
                    </FieldHintTooltip>
                  </div>

                  <div className="relative min-w-0 flex-1">
                    {unsetDir ? (
                      <div className="flex items-center justify-between rounded border border-notion-amber-border bg-notion-amber-bg px-2 py-0.5 text-[0.6875rem] text-notion-amber">
                        <span>$unset</span>
                        <button
                          type="button"
                          onClick={() => onUpdateFieldAtPath(path, key, '')}
                          className="text-[0.625rem] underline hover:text-notion-amber"
                        >
                          Вернуть
                        </button>
                      </div>
                    ) : mergeDir ? (
                      <div className="space-y-1 rounded border border-notion-purple-border bg-notion-bg p-1.5">
                        <div className="flex items-center justify-between gap-1.5 text-[0.6875rem]">
                          <span className="flex items-center gap-1 font-medium text-notion-purple">
                            <ListPlus className="h-3 w-3" />
                            $merge
                          </span>
                          <NotionSelect
                            size="xs"
                            value={mergeDir.$merge}
                            onChange={(nextVal) =>
                              onUpdateFieldAtPath(path, key, {
                                $merge: nextVal,
                                items: mergeDir.items,
                              })
                            }
                            menuMinWidth={110}
                            align="right"
                            options={[
                              { value: 'append', label: 'append' },
                              { value: 'replace', label: 'replace' },
                              { value: 'remove', label: 'remove' },
                            ]}
                          />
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
                                className="flex-1 rounded border border-notion-border-strong bg-notion-elevated px-1.5 py-0.5 font-mono text-xs text-notion-text"
                              />
                              <button
                                type="button"
                                onClick={() =>
                                  onUpdateFieldAtPath(path, key, {
                                    $merge: mergeDir.$merge,
                                    items: mergeDir.items.filter((_, i) => i !== idx),
                                  })
                                }
                                className="rounded p-0.5 text-notion-muted hover:text-notion-red"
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
                            className="inline-flex items-center gap-1 text-[0.625rem] text-notion-purple hover:text-notion-purple"
                          >
                            <Plus className="h-2.5 w-2.5" /> Добавить
                          </button>
                        </div>
                      </div>
                    ) : plainArr ? (
                      <div className="space-y-1 rounded border border-notion-border bg-notion-bg p-1.5">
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
                              className="flex-1 rounded border border-notion-border-strong bg-notion-elevated px-1.5 py-0.5 font-mono text-xs text-notion-text"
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
                              className="rounded p-0.5 text-notion-muted hover:text-notion-red"
                            >
                              <Trash2 className="h-3 w-3" />
                            </button>
                          </div>
                        ))}
                        <button
                          type="button"
                          onClick={() => onUpdateFieldAtPath(path, key, [...plainArr, ''])}
                          className="inline-flex items-center gap-1 text-[0.625rem] text-notion-purple hover:text-notion-purple"
                        >
                          <Plus className="h-2.5 w-2.5" /> Добавить
                        </button>
                      </div>
                    ) : (
                      <TemplateTokenInput
                        value={rawStr}
                        onChange={(next) => onUpdateFieldAtPath(path, key, parseScalar(next))}
                        invalid={hasRowError}
                        placeholder={
                          isRequiredEmpty ? 'Обязательное поле' : 'Значение или {{переменная}}'
                        }
                      />
                    )}
                    {fieldFormatError ? (
                      <div className="mt-0.5 truncate px-1.5 text-[0.625rem] font-medium leading-tight text-notion-red">
                        {compiledPreview !== null && compiledPreview !== rawStr
                          ? `${compiledPreview} · ${fieldFormatError}`
                          : fieldFormatError}
                      </div>
                    ) : isRequiredEmpty && hasEmptyVarResolution ? (
                      <div className="mt-0.5 truncate px-1.5 text-[0.625rem] font-medium leading-tight text-notion-red">
                        Переменная пуста — заполните значение в «Переменных»
                      </div>
                    ) : (
                      compiledPreview !== null &&
                      compiledPreview !== rawStr && (
                        <div className="mt-0.5 truncate px-1.5 font-mono text-[0.625rem] leading-tight text-notion-secondary">
                          {compiledPreview}
                        </div>
                      )
                    )}
                  </div>

                  <div className="flex shrink-0 items-center gap-0.5 @[440px]:pt-0.5">
                    {!unsetDir && !mergeDir && !plainArr && (
                      <button
                        type="button"
                        title="Вставить переменную"
                        onClick={() => {
                          setVarQuery('');
                          setOpenVarField((prev) => (prev === key ? null : key));
                        }}
                        className={`rounded border px-1.5 py-0.5 font-mono text-[0.625rem] leading-tight transition ${
                          openVarField === key
                            ? 'border-notion-purple-border bg-notion-purple-bg text-notion-purple'
                            : 'border-notion-border-strong bg-notion-subtle text-notion-purple hover:bg-notion-active'
                        }`}
                      >
                        {'{{ }}'}
                      </button>
                    )}
                    {layerKey === 'override' && !unsetDir && (
                      <button
                        type="button"
                        onClick={() => onUpdateFieldAtPath(path, key, { $unset: true })}
                        className="rounded bg-notion-subtle px-1 py-0.5 text-[0.5625rem] text-notion-amber hover:bg-notion-active"
                      >
                        $unset
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onDeleteFieldAtPath(path, key)}
                      title="Удалить поле"
                      className="rounded p-1 text-notion-muted hover:bg-notion-red-bg hover:text-notion-red"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>

                  {openVarField === key && !unsetDir && !mergeDir && !plainArr && (
                    <div
                      ref={varPopoverRef}
                      className="absolute right-0 top-full z-30 mt-1 w-[min(18rem,100%)] rounded-lg border border-notion-border-strong bg-notion-elevated p-1.5 shadow-xl"
                    >
                      <div className="mb-1 flex items-center justify-between px-2 py-0.5 text-[0.625rem] text-notion-secondary">
                        <span>Переменные</span>
                        <button
                          type="button"
                          onClick={() => {
                            setOpenVarField(null);
                            setVarQuery('');
                          }}
                          className="text-notion-muted hover:text-notion-text"
                        >
                          ✕
                        </button>
                      </div>
                      <div className="mb-1.5 px-1">
                        <input
                          type="text"
                          value={varQuery}
                          onChange={(e) => setVarQuery(e.target.value)}
                          placeholder="Поиск переменной..."
                          className="w-full rounded border border-notion-border-strong bg-notion-bg px-2 py-1 text-[0.6875rem] text-notion-text placeholder:text-notion-muted focus:border-notion-accent focus:outline-none"
                        />
                      </div>
                      <div className="max-h-64 overflow-y-auto space-y-2">
                        {filteredLoopVars.length > 0 && (
                          <div>
                            <div className="px-2 py-0.5 text-[0.625rem] font-semibold text-notion-amber">
                              Переменные цикла ({repeatSource})
                            </div>
                            <ul className="space-y-0.5">
                              {filteredLoopVars.map((v) => (
                                <li key={v}>
                                  <button
                                    type="button"
                                    onClick={() => insertVarIntoField(key, v)}
                                    className="w-full rounded px-2 py-1 text-left font-mono text-[0.6875rem] text-notion-amber hover:bg-notion-hover"
                                  >
                                    {`{{${v}}}`}
                                  </button>
                                </li>
                              ))}
                            </ul>
                          </div>
                        )}
                        {filteredDiscoveryGroups.map((group) => {
                          const headerClass =
                            group.source === 'wordpress'
                              ? 'text-notion-blue'
                              : group.source === 'woocommerce'
                                ? 'text-notion-green'
                                : group.source === 'acf'
                                  ? 'text-notion-purple'
                                  : 'text-notion-purple';
                          const keyClass =
                            group.source === 'wordpress'
                              ? 'text-notion-blue'
                              : group.source === 'woocommerce'
                                ? 'text-notion-green'
                                : group.source === 'acf'
                                  ? 'text-notion-purple'
                                  : 'text-notion-purple';
                          return (
                            <div key={group.source}>
                              <div className={`px-2 py-0.5 text-[0.625rem] font-semibold ${headerClass}`}>
                                {group.label}
                              </div>
                              <ul className="space-y-0.5">
                                {group.fields.map((field) => (
                                  <li key={field.key}>
                                    <button
                                      type="button"
                                      onClick={() => insertVarIntoField(key, field.key)}
                                      className="w-full rounded px-2 py-1 text-left hover:bg-notion-hover"
                                    >
                                      <div className="flex items-center justify-between gap-2">
                                        <span className={`truncate font-mono text-[0.6875rem] ${keyClass}`}>
                                          {`{{${field.key}}}`}
                                        </span>
                                        <span className="shrink-0 rounded bg-notion-subtle px-1 py-px font-mono text-[0.5625rem] text-notion-secondary">
                                          {field.value_type}
                                        </span>
                                      </div>
                                      <div className="truncate text-[0.625rem] text-notion-secondary">
                                        {field.label}
                                      </div>
                                    </button>
                                  </li>
                                ))}
                              </ul>
                            </div>
                          );
                        })}
                        {projectVariables.length > 0 && (
                          <div>
                            <div className="px-2 py-0.5 text-[0.625rem] font-semibold text-notion-secondary">
                              Переменные проекта
                            </div>
                            <ul className="space-y-0.5">
                              {projectVariables.map((v) => (
                                <li key={v}>
                                  <button
                                    type="button"
                                    onClick={() => insertVarIntoField(key, v)}
                                    className="w-full rounded px-2 py-1 text-left font-mono text-[0.6875rem] text-notion-purple hover:bg-notion-hover"
                                  >
                                    {`{{${v}}}`}
                                  </button>
                                </li>
                              ))}
                            </ul>
                          </div>
                        )}
                        {filteredLoopVars.length === 0 &&
                          filteredDiscoveryGroups.length === 0 &&
                          projectVariables.length === 0 && (
                            <div className="px-2 py-2 text-center text-[0.6875rem] text-notion-muted">
                              Переменные не найдены
                            </div>
                          )}
                      </div>
                    </div>
                  )}
                </div>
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
                    siteMode={siteMode}
                    discovery={discovery}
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
                siteMode={siteMode}
                discovery={discovery}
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
  siteMode?: SiteMode;
  discovery?: ConnectorDiscovery | null;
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
  siteMode = 'cms',
  discovery,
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
    ? 'border-notion-blue-border bg-notion-blue-bg'
    : isRepeat
      ? 'border-notion-amber-border bg-notion-amber-bg'
      : 'border-notion-green-border bg-notion-elevated';

  const lastSeg = path.segments[path.segments.length - 1];
  const rawFieldKey = lastSeg?.kind === 'field' ? lastSeg.key : null;
  const parentPath: BlockPath = {
    nodeId: path.nodeId,
    segments: path.segments.slice(0, -1),
  };

  const handleConvertToInlineBlock = () => {
    if (!rawFieldKey) return;
    const scalarRanges = new Set([
      'Text',
      'URL',
      'Number',
      'Integer',
      'Boolean',
      'Date',
      'DateTime',
    ]);
    const propRanges = vocab?.properties[rawFieldKey]?.ranges ?? [];
    const targetType =
      linkedEntity?.schemaType ??
      propRanges.find((r) => !scalarRanges.has(r)) ??
      'Thing';

    const standaloneObj: Record<string, unknown> = { '@type': targetType };
    const reqFields = findNearestTypeRule(targetType, vocab, rules)?.required ?? [];
    let addedField = false;
    for (const reqProp of reqFields) {
      if (reqProp.startsWith('@') || reqProp.startsWith('$')) continue;
      const reqRanges = vocab?.properties[reqProp]?.ranges ?? [];
      const isNestedOnly =
        reqRanges.length > 0 && reqRanges.every((r) => !scalarRanges.has(r));
      if (isNestedOnly) continue;
      standaloneObj[reqProp] = '';
      addedField = true;
    }
    if (!addedField) {
      standaloneObj.name = '';
    }
    onUpdateFieldAtPath(parentPath, rawFieldKey, standaloneObj);
  };

  if (isIdRef) {
    return (
      <div
        data-block-key={key}
        className={`rounded-md border border-notion-blue-border bg-notion-blue-bg px-2 py-1 transition ${
          isSelected ? 'ring-1 ring-notion-purple-border' : ''
        }`}
      >
        <div className="flex flex-wrap items-center gap-1.5">
          <div className="flex w-24 shrink-0 items-center gap-1.5 @[440px]:w-28">
            <span
              title="Ссылка @id на существующий Элемент графа (без дублирования полей)"
              className="shrink-0"
            >
              <Link2 className="h-3 w-3 text-notion-blue" />
            </span>
            <FieldHintTooltip
              fieldKey={fieldKey}
              schemaType={parentSchemaType}
              ranges={vocab?.properties[fieldKey]?.ranges}
            >
              <span className="truncate font-mono text-[0.6875rem] font-semibold text-notion-text">
                {fieldKey}
              </span>
            </FieldHintTooltip>
          </div>

          <div className="min-w-[130px] flex-1">
            {manualIdMode ? (
              <input
                type="text"
                value={value['@id']}
                onChange={(e) => onUpdateMetaAtPath(path, { targetId: e.target.value })}
                placeholder="{{site.url}}/#entity"
                className="h-6 w-full rounded border border-notion-blue-border bg-notion-bg px-2 py-0 font-mono text-xs text-notion-text focus:border-notion-blue-border focus:outline-none"
              />
            ) : (
              <NotionSelect
                size="sm"
                value={linkedEntity?.atId ?? ''}
                placeholder="— Выберите Элемент графа —"
                className="w-full"
                buttonClassName="bg-notion-bg"
                menuMinWidth={260}
                options={(() => {
                  const opts: NotionSelectOption[] = allEntities.map((ent) => ({
                    value: ent.atId,
                    label: ent.displayName,
                  }));
                  if (rawFieldKey) {
                    opts.push({
                      value: '__inline__',
                      label: '+ Отдельный блок (свои поля)',
                      accent: 'green',
                      dividerBefore: opts.length > 0,
                    });
                  }
                  return opts;
                })()}
                onChange={(nextVal) => {
                  if (nextVal === '__inline__') {
                    handleConvertToInlineBlock();
                  } else if (nextVal) {
                    onUpdateMetaAtPath(path, { targetId: nextVal });
                  }
                }}
              />
            )}
          </div>

          <div className="flex shrink-0 items-center gap-0.5">
            <button
              type="button"
              onClick={() => setManualIdMode((v) => !v)}
              title="Указать @id вручную"
              className={`inline-flex h-6 w-6 items-center justify-center rounded transition ${
                manualIdMode
                  ? 'bg-notion-blue-bg text-notion-blue'
                  : 'text-notion-muted hover:bg-notion-hover hover:text-notion-text'
              }`}
            >
              <Pencil className="h-3 w-3" />
            </button>
            {linkedEntity && (
              <button
                type="button"
                onClick={() => onJumpToIdRef(value['@id'])}
                title={`Перейти к ${linkedEntity.schemaType} (${linkedEntity.layer})`}
                className="inline-flex h-6 w-6 items-center justify-center rounded bg-notion-blue-bg text-[0.625rem] font-medium text-notion-blue hover:bg-notion-blue-bg"
              >
                <ArrowUpRight className="h-3 w-3" />
              </button>
            )}
            <button
              type="button"
              onClick={() => onDeleteBlock(path)}
              title="Удалить ссылку"
              className="inline-flex h-6 w-6 items-center justify-center rounded text-notion-muted hover:bg-notion-red-bg hover:text-notion-red"
            >
              <Trash2 className="h-3 w-3" />
            </button>
          </div>
        </div>
      </div>
    );
  }

  const linkCandidate =
    !isIdRef && !isRepeat && rawFieldKey
      ? (allEntities.find(
          (e) => e.layer === 'global' && Boolean(childSchemaType) && e.schemaType === childSchemaType,
        ) ??
        allEntities.find((e) => Boolean(childSchemaType) && e.schemaType === childSchemaType) ??
        allEntities[0])
      : undefined;

  const allowedNestedTypes = (() => {
    if (isRepeat) return [] as string[];
    const scalarRanges = new Set([
      'Text',
      'URL',
      'Number',
      'Integer',
      'Boolean',
      'Date',
      'DateTime',
    ]);
    const propRanges = vocab?.properties[rawFieldKey ?? fieldKey]?.ranges ?? [];
    const list: string[] = [];
    for (const r of propRanges) {
      if (scalarRanges.has(r)) continue;
      if (!list.includes(r)) list.push(r);
      if (r === 'Organization' && !propRanges.includes('LocalBusiness') && !list.includes('LocalBusiness')) {
        list.push('LocalBusiness');
      }
    }
    if (childSchemaType && !list.includes(childSchemaType)) {
      list.unshift(childSchemaType);
    }
    return list;
  })();

  return (
    <div
      data-block-key={key}
      className={`rounded-md border transition ${borderTheme} ${
        isSelected ? 'ring-1 ring-notion-purple-border' : ''
      }`}
    >
      {/* Card Header */}
      <div
        onClick={() => onToggleCollapse(key)}
        className="flex cursor-pointer items-center justify-between gap-2 px-2 py-1 select-none"
      >
        <div className="flex min-w-0 items-center gap-2">
          {isCollapsed ? (
            <ChevronRight className="h-3.5 w-3.5 shrink-0 text-notion-secondary" />
          ) : (
            <ChevronDown className="h-3.5 w-3.5 shrink-0 text-notion-secondary" />
          )}
          {isRepeat ? (
            <Repeat className="h-3.5 w-3.5 shrink-0 text-notion-amber" />
          ) : (
            <Braces className="h-3.5 w-3.5 shrink-0 text-notion-green" />
          )}
          <FieldHintTooltip
            fieldKey={fieldKey}
            schemaType={parentSchemaType}
            ranges={vocab?.properties[fieldKey]?.ranges}
          >
            <span className="truncate font-mono text-xs font-semibold text-notion-text">
              {fieldKey}
            </span>
          </FieldHintTooltip>
          {!isRepeat && allowedNestedTypes.length >= 2 ? (
            <NotionSelect
              size="xs"
              stopPropagation
              value={childSchemaType ?? allowedNestedTypes[0]}
              title="Выбрать тип вложенного блока (@type)"
              className="max-w-[130px]"
              buttonClassName="bg-notion-bg"
              menuMinWidth={150}
              options={allowedNestedTypes.map((t) => ({ value: t, label: t }))}
              onChange={(nextType) => onUpdateMetaAtPath(path, { '@type': nextType })}
            />
          ) : (
            childSchemaType && (
              <span className="shrink-0 rounded bg-notion-subtle px-1 py-px text-[0.5625rem] text-notion-secondary">
                {isRepeat ? `$repeat → ${childSchemaType}` : childSchemaType}
              </span>
            )
          )}
          {isCollapsed && (
            <span className="truncate text-[0.6875rem] text-notion-secondary">{summaryText}</span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1" onClick={(e) => e.stopPropagation()}>
          {linkCandidate && rawFieldKey && (
            <button
              type="button"
              onClick={() =>
                onUpdateFieldAtPath(parentPath, rawFieldKey, { '@id': linkCandidate.atId })
              }
              title={`Заменить вложенный блок ссылкой по @id на ${linkCandidate.schemaType} (${linkCandidate.atId})`}
              className="inline-flex h-5 shrink-0 items-center gap-1 rounded border border-notion-blue-border bg-notion-blue-bg px-1.5 text-[0.625rem] font-medium text-notion-blue transition hover:opacity-85"
            >
              <Link2 className="h-3 w-3" />
              Связать
            </button>
          )}
          <button
            type="button"
            onClick={() => onDeleteBlock(path)}
            title="Удалить вложенный блок"
            className="rounded p-1 text-notion-muted hover:bg-notion-red-bg hover:text-notion-red"
          >
            <Trash2 className="h-3 w-3" />
          </button>
        </div>
      </div>

      {/* Card Body */}
      {!isCollapsed && (
        <div className="border-t border-notion-border px-2 py-1.5 space-y-1.5">
          {isRepeat ? (
            <div className="space-y-1.5">
              <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-3">
                <label className="block text-xs">
                  <span className="mb-0.5 block text-[0.625rem] text-notion-secondary">
                    Источник массива {repeatArrayInfo ? `(${repeatArrayInfo.count} эл.)` : ''}
                  </span>
                  {arrayVariables.length > 0 ? (
                    <NotionSelect
                      size="sm"
                      value={
                        arrayVariables.some((a) => a.key === repeatSrc) ? repeatSrc : '__custom__'
                      }
                      className="w-full"
                      buttonClassName="bg-notion-bg font-mono text-[0.6875rem]"
                      menuMinWidth={180}
                      options={[
                        ...arrayVariables.map((a) => ({
                          value: a.key,
                          label: `${a.key} (${a.count} эл.)`,
                        })),
                        ...(!arrayVariables.some((a) => a.key === repeatSrc)
                          ? [{ value: '__custom__', label: repeatSrc || 'Вручную...' }]
                          : []),
                      ]}
                      onChange={(nextVal) => {
                        if (nextVal !== '__custom__') {
                          onUpdateMetaAtPath(path, { source: nextVal });
                        }
                      }}
                    />
                  ) : (
                    <input
                      type="text"
                      value={repeatSrc}
                      onChange={(e) => onUpdateMetaAtPath(path, { source: e.target.value })}
                      className="h-6 w-full rounded-[5px] border border-notion-border-strong bg-notion-bg px-1.5 py-0 font-mono text-[0.6875rem] text-notion-text focus:border-notion-accent focus:outline-none"
                    />
                  )}
                </label>

                <label className="block text-xs">
                  <span className="mb-0.5 block text-[0.625rem] text-notion-secondary">Шаблон @type</span>
                  <input
                    type="text"
                    value={childSchemaType ?? ''}
                    onChange={(e) => onUpdateMetaAtPath(path, { '@type': e.target.value })}
                    className="h-6 w-full rounded-[5px] border border-notion-border-strong bg-notion-bg px-1.5 py-0 font-mono text-[0.6875rem] text-notion-text focus:border-notion-accent focus:outline-none"
                  />
                </label>

                <label className="block text-xs">
                  <span className="mb-0.5 block text-[0.625rem] text-notion-secondary">Битый элемент</span>
                  <NotionSelect
                    size="sm"
                    value={repeatOnInvalid}
                    className="w-full"
                    buttonClassName="bg-notion-bg text-[0.6875rem]"
                    menuMinWidth={170}
                    align="right"
                    options={[
                      { value: 'skip_warn', label: 'skip_warn (пропустить)' },
                      { value: 'fail', label: 'fail (блокировать)' },
                    ]}
                    onChange={(nextVal) =>
                      onUpdateMetaAtPath(path, {
                        onInvalid: nextVal as 'skip_warn' | 'fail',
                      })
                    }
                  />
                </label>
              </div>

              {repeatSrc.trim() !== '' && !repeatArrayInfo && (
                <div className="rounded border border-notion-amber-border bg-notion-amber-bg px-2 py-1.5 text-[0.65625rem] leading-snug text-notion-amber">
                  Список <code className="font-mono font-semibold">{repeatSrc}</code> не найден в
                  «Переменных». Добавьте массив объектов с этим ключом во вкладке{' '}
                  <strong>Переменные → JSON</strong> (пример есть в{' '}
                  <strong>Справка → Настройки и синтаксис</strong>).
                </div>
              )}

              <BlockContent
                layerKey={layerKey}
                rootNode={rootNode}
                rootSchemaType={rootSchemaType}
                path={{
                  nodeId: path.nodeId,
                  segments: [...path.segments, { kind: 'repeat_template' }],
                }}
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
                siteMode={siteMode}
                discovery={discovery}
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
              siteMode={siteMode}
              discovery={discovery}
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
  siteMode = 'cms',
  discovery,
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
      <div className="flex h-full items-center justify-center p-6 text-xs text-notion-muted">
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
    <OverlayScrollArea
      viewportRef={containerRef}
      className="h-full bg-notion-bg"
      contentClassName="@container"
    >
      <div className="mx-auto max-w-4xl space-y-4 px-4 py-4 xl:px-6">
      {/* Root Element Header (Notion Page Header) */}
      <section className="space-y-2 border-b border-notion-border pb-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-lg font-semibold tracking-tight text-notion-text">{rootLabel}</h2>
            {rootNode['@id'] && (
              <span className="rounded bg-notion-subtle px-1.5 py-0.5 font-mono text-[0.65625rem] text-notion-secondary">
                {rootNode['@id']}
              </span>
            )}
            {rules && rootSchemaType && (() => {
              const rootRule = findNearestTypeRule(rootSchemaType, vocab, rules);
              if (rootRule && rootRule.kind !== 'schema_structure') return null;
              return (
                <span className="rounded border border-notion-border bg-notion-subtle px-1.5 py-0.5 text-[0.65625rem] text-notion-secondary">
                  Правила Google не проверялись
                </span>
              );
            })()}
            {rootNode.disabled && (
              <span className="rounded bg-notion-red-bg px-1.5 py-0.5 text-[0.65625rem] font-medium text-notion-red">
                Отключён
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5">
            {allNestedKeys.length > 0 && (
              <button
                type="button"
                onClick={toggleCollapseAll}
                className="inline-flex h-6 items-center gap-1 rounded border border-notion-border-strong bg-notion-subtle px-2 text-[0.6875rem] text-notion-secondary hover:bg-notion-active"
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
              className="inline-flex h-6 items-center gap-1 rounded px-2 text-[0.6875rem] text-notion-secondary hover:bg-notion-hover hover:text-notion-text"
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
          <div className="border-t border-notion-border pt-2 space-y-2">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <label className="block text-xs">
                <span className="mb-1 block text-notion-secondary">@type</span>
                <NotionSelect
                  size="md"
                  searchable
                  searchPlaceholder="Поиск типа Schema.org (напр. GeneralContractor)..."
                  value={ownType ?? ''}
                  className="w-full"
                  menuMinWidth={240}
                  options={(() => {
                    const mvpSet = new Set<string>(MVP_SCHEMA_TYPES);
                    const extraTypes = vocab
                      ? Object.keys(vocab.types)
                          .filter((t) => !mvpSet.has(t))
                          .sort()
                      : [];
                    if (ownType && !mvpSet.has(ownType) && !extraTypes.includes(ownType)) {
                      extraTypes.unshift(ownType);
                    }
                    return [
                      { value: '', label: '(Наследовать от родителя)' },
                      ...MVP_SCHEMA_TYPES.map((t) => ({ value: t, label: t })),
                      ...extraTypes.map((t, idx) => ({
                        value: t,
                        label: t,
                        dividerBefore: idx === 0,
                      })),
                    ];
                  })()}
                  onChange={(nextType) => onUpdateMetaAtPath(rootPath, { '@type': nextType })}
                />
              </label>

              <label
                className="block text-xs"
                title="Уникальный идентификатор узла в JSON-LD графе (например {{page.url}}#product) для связей по @id и слияния слоёв"
              >
                <span className="mb-1 block text-notion-secondary">@id</span>
                <input
                  type="text"
                  value={rootNode['@id'] ?? ''}
                  placeholder="{{page.url}}#entity"
                  onChange={(e) => onUpdateMetaAtPath(rootPath, { '@id': e.target.value })}
                  className="h-7 w-full rounded border border-notion-border-strong bg-notion-subtle px-2 py-0 font-mono text-xs text-notion-text"
                />
              </label>

              <label
                className="block text-xs"
                title="Условие вывода узла: блок попадёт в разметку, только если указанная переменная не пуста"
              >
                <span className="mb-1 block text-notion-secondary">$if (условие)</span>
                <input
                  type="text"
                  value={rootNode.$if ?? ''}
                  placeholder="acf.faq_items"
                  onChange={(e) => onUpdateMetaAtPath(rootPath, { $if: e.target.value })}
                  className="h-7 w-full rounded border border-notion-border-strong bg-notion-subtle px-2 py-0 font-mono text-xs text-notion-text"
                />
              </label>
            </div>

            <label className="inline-flex items-center gap-1.5 text-xs text-notion-secondary">
              <input
                type="checkbox"
                checked={Boolean(rootNode.disabled)}
                onChange={(e) => onUpdateMetaAtPath(rootPath, { disabled: e.target.checked })}
                className="rounded border-notion-border-strong bg-notion-subtle text-notion-accent"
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
        siteMode={siteMode}
        discovery={discovery}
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
    </OverlayScrollArea>
  );
}
