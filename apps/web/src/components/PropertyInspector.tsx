import {
  ArrowUpRight,
  Braces,
  ChevronDown,
  ChevronRight,
  Link2,
  ListPlus,
  Plus,
  Search,
  Settings2,
  Trash2,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import {
  getNestedBlockSuggestions,
  type BlockPath,
  type BlockTarget,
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

interface PropertyInspectorProps {
  layerKey: LayerKey;
  rootLabel: string;
  rootNode: NodeIr | undefined;
  selectedPath: BlockPath | null;
  target: BlockTarget | null;
  vocab: SchemaVocab | null;
  rules: RuleSet | null;
  allEntities: EntityRefOption[];
  availableVariables: string[];
  arrayVariables: ArrayVariableInfo[];
  activeRepeatSource: string | null;
  compiledJsonLd: Record<string, unknown> | undefined;
  onSelectPath: (path: BlockPath) => void;
  onUpdateScalarField: (key: string, value: unknown) => void;
  onDeleteScalarField: (key: string) => void;
  onUpdateMeta: (patch: {
    '@type'?: string;
    '@id'?: string;
    disabled?: boolean;
    $if?: string;
    source?: string;
    onInvalid?: 'skip_warn' | 'fail';
    targetId?: string;
  }) => void;
  onAddNestedBlock: (
    parentPath: BlockPath,
    fieldKey: string,
    value: Record<string, unknown>,
  ) => void;
  onJumpToIdRef: (idRef: string) => void;
}

interface MergeDirective {
  $merge: 'append' | 'replace' | 'remove';
  items: unknown[];
}

function isMergeDirective(val: unknown): val is MergeDirective {
  if (typeof val !== 'object' || val === null || Array.isArray(val)) return false;
  const obj = val as Record<string, unknown>;
  return typeof obj.$merge === 'string' && Array.isArray(obj.items);
}

function isUnsetDirective(val: unknown): boolean {
  return (
    typeof val === 'object' &&
    val !== null &&
    !Array.isArray(val) &&
    (val as Record<string, unknown>).$unset === true
  );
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

export function PropertyInspector({
  layerKey,
  rootLabel,
  rootNode,
  selectedPath,
  target,
  vocab,
  rules,
  allEntities,
  availableVariables,
  arrayVariables,
  activeRepeatSource,
  compiledJsonLd,
  onSelectPath,
  onUpdateScalarField,
  onDeleteScalarField,
  onUpdateMeta,
  onAddNestedBlock,
  onJumpToIdRef,
}: PropertyInspectorProps) {
  const [fieldQuery, setFieldQuery] = useState('');
  const [pickerOpen, setPickerOpen] = useState(false);
  const [showAdvancedMeta, setShowAdvancedMeta] = useState(false);
  const [openVarField, setOpenVarField] = useState<string | null>(null);

  const effectiveType = useMemo(() => {
    if (!target) return undefined;
    if (target.kind === 'root') {
      return target.schemaType ?? (rootLabel.includes('→') ? rootLabel.split('→').pop()?.trim() : undefined);
    }
    if (target.kind === 'object') return target.schemaType;
    if (target.kind === 'repeat') return target.templateType;
    return undefined;
  }, [target, rootLabel]);

  const existingKeys = useMemo(() => {
    if (!target || target.kind === 'id_ref') return [];
    return target.allFieldKeys;
  }, [target]);

  const propertySuggestions = useMemo(
    () => getPropertiesForType(effectiveType, vocab, rules, existingKeys),
    [effectiveType, vocab, rules, existingKeys],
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
    if (!activeRepeatSource) return [];
    const matched = arrayVariables.find((a) => a.key === activeRepeatSource);
    const keys = matched ? matched.itemKeys : ['position', 'index'];
    return keys.map((k) => `item.${k}`);
  }, [activeRepeatSource, arrayVariables]);

  if (!selectedPath || !target) {
    return (
      <div className="flex h-full items-center justify-center p-6 text-xs text-slate-500">
        Выберите Элемент или вложенный блок в «Иерархии блоков» слева.
      </div>
    );
  }

  const typeRule = effectiveType && rules ? rules.types[effectiveType] : undefined;
  const requiredSet = new Set(typeRule?.required ?? []);
  const recommendedSet = new Set(typeRule?.recommended ?? []);
  const nestedSuggestions = getNestedBlockSuggestions(effectiveType);

  const breadcrumbs: Array<{ label: string; path: BlockPath }> = [
    {
      label: rootLabel,
      path: { nodeId: selectedPath.nodeId, segments: [] },
    },
  ];
  selectedPath.segments.forEach((seg, idx) => {
    if (seg.kind === 'field') {
      breadcrumbs.push({
        label: seg.key,
        path: {
          nodeId: selectedPath.nodeId,
          segments: selectedPath.segments.slice(0, idx + 1),
        },
      });
    } else if (seg.kind === 'array_item') {
      breadcrumbs.push({
        label: `[${seg.index}]`,
        path: {
          nodeId: selectedPath.nodeId,
          segments: selectedPath.segments.slice(0, idx + 1),
        },
      });
    }
  });

  const handlePickProperty = (prop: PropertySuggestion) => {
    if (prop.isNestedObject) {
      const matchingPreset = nestedSuggestions.find((s) => s.fieldKey === prop.name);
      const targetRange = prop.ranges[0] ?? 'Thing';
      const initialValue = matchingPreset
        ? matchingPreset.value
        : { '@type': targetRange, name: '' };
      onAddNestedBlock(selectedPath, prop.name, initialValue);
    } else {
      onUpdateScalarField(prop.name, '');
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
    onUpdateScalarField(clean, '');
    setFieldQuery('');
    setPickerOpen(false);
  };

  const insertVarIntoField = (fieldKey: string, varName: string) => {
    if (target.kind === 'id_ref') return;
    const token = `{{${varName}}}`;
    const curr = stringifyScalar(target.scalarFields[fieldKey]);
    onUpdateScalarField(fieldKey, curr ? `${curr} ${token}` : token);
    setOpenVarField(null);
  };

  const badgeForField = (key: string) => {
    if (requiredSet.has(key)) {
      return (
        <span className="rounded bg-rose-500/15 px-1.5 py-0.5 text-[10px] font-medium text-rose-300">
          Required
        </span>
      );
    }
    if (recommendedSet.has(key)) {
      return (
        <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-300">
          Recommended
        </span>
      );
    }
    return (
      <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-400">
        Optional
      </span>
    );
  };

  const linkedEntity =
    target.kind === 'id_ref'
      ? allEntities.find((ent) => {
          if (ent.atId === target.targetId) return true;
          const frag = target.targetId.includes('#')
            ? `#${target.targetId.split('#').pop()}`
            : '';
          return frag !== '' && ent.atId.endsWith(frag);
        })
      : undefined;

  const repeatArrayInfo =
    target.kind === 'repeat'
      ? arrayVariables.find((a) => a.key === target.source)
      : undefined;

  return (
    <div className="flex h-full flex-col overflow-y-auto p-4 space-y-4">
      {/* Breadcrumb */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/80 pb-2.5">
        <nav aria-label="Путь к блоку" className="flex flex-wrap items-center gap-1 text-xs">
          <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] uppercase text-indigo-300">
            {layerKey}
          </span>
          {breadcrumbs.map((bc, idx) => (
            <span key={idx} className="flex items-center gap-1">
              <ChevronRight className="h-3 w-3 text-slate-600" />
              <button
                type="button"
                onClick={() => onSelectPath(bc.path)}
                className={`rounded px-1.5 py-0.5 text-xs ${
                  idx === breadcrumbs.length - 1
                    ? 'bg-indigo-600/20 font-semibold text-indigo-200'
                    : 'text-slate-400 hover:bg-slate-800 hover:text-slate-200'
                }`}
              >
                {bc.label}
              </button>
            </span>
          ))}
        </nav>
      </div>

      {/* Entity Link (@id reference) */}
      {target.kind === 'id_ref' ? (
        <section className="rounded-lg border border-sky-500/30 bg-sky-500/5 p-4 space-y-3">
          <div>
            <h2 className="flex items-center gap-1.5 text-sm font-semibold text-sky-200">
              <Link2 className="h-4 w-4 text-sky-400" />
              Связь с Элементом (поле: <span className="font-mono">{target.fieldKey}</span>)
            </h2>
            <p className="mt-1 text-xs text-slate-400">
              Вместо повторения всех полей (напр. Организации) на каждой странице, это поле
              ссылается на уже созданный Элемент графа по его <code className="text-sky-300">@id</code>.
            </p>
          </div>

          <label className="block text-xs">
            <span className="mb-1.5 block font-medium text-slate-300">Выберите Элемент графа</span>
            <select
              value={linkedEntity?.atId ?? ''}
              onChange={(e) => {
                if (e.target.value) {
                  onUpdateMeta({ targetId: e.target.value });
                }
              }}
              className="w-full rounded-md border border-slate-700 bg-slate-950 px-2.5 py-2 text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
            >
              <option value="">— Выберите существующий Элемент —</option>
              {allEntities.map((ent) => (
                <option key={`${ent.layer}-${ent.nodeId}`} value={ent.atId}>
                  {ent.displayName}
                </option>
              ))}
            </select>
          </label>

          {linkedEntity ? (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-sky-500/20 bg-slate-900/80 px-3 py-2">
              <div className="text-xs">
                <span className="text-slate-400">Ссылается на: </span>
                <span className="font-semibold text-slate-100">{linkedEntity.schemaType}</span>
                <span className="ml-1.5 rounded bg-slate-800 px-1.5 py-0.5 text-[10px] uppercase text-indigo-300">
                  {linkedEntity.layer}
                </span>
              </div>
              <button
                type="button"
                onClick={() => onJumpToIdRef(target.targetId)}
                className="inline-flex items-center gap-1 rounded bg-sky-500/20 px-2.5 py-1 text-xs font-medium text-sky-200 hover:bg-sky-500/30"
              >
                Открыть {linkedEntity.schemaType} ({linkedEntity.layer})
                <ArrowUpRight className="h-3.5 w-3.5" />
              </button>
            </div>
          ) : (
            <div className="rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
              Элемент с таким <code className="font-mono">@id</code> не найден в текущем проекте —
              выберите Элемент из списка выше или проверьте значение ниже.
            </div>
          )}

          <details className="text-xs">
            <summary className="cursor-pointer select-none text-slate-400 hover:text-slate-200">
              Указать @id вручную (продвинутое)
            </summary>
            <input
              type="text"
              value={target.targetId}
              onChange={(e) => onUpdateMeta({ targetId: e.target.value })}
              className="mt-2 w-full rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-xs text-slate-100"
            />
          </details>
        </section>
      ) : target.kind === 'repeat' ? (
        <section className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-3 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-amber-300">
              Цикл $repeat ({target.fieldKey})
            </h2>
            {repeatArrayInfo ? (
              <span className="rounded bg-emerald-500/15 px-2 py-0.5 text-[11px] text-emerald-300">
                Найдено элементов: {repeatArrayInfo.count}
              </span>
            ) : (
              <span className="rounded bg-slate-800 px-2 py-0.5 text-[11px] text-slate-400">
                Массив не найден в Variables
              </span>
            )}
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <label className="block text-xs">
              <span className="mb-1 block text-slate-400">Источник массива</span>
              {arrayVariables.length > 0 ? (
                <select
                  value={arrayVariables.some((a) => a.key === target.source) ? target.source : '__custom__'}
                  onChange={(e) => {
                    if (e.target.value !== '__custom__') {
                      onUpdateMeta({ source: e.target.value });
                    }
                  }}
                  className="w-full rounded border border-slate-700 bg-slate-950 px-2 py-1.5 font-mono text-xs text-slate-100"
                >
                  {arrayVariables.map((a) => (
                    <option key={a.key} value={a.key}>
                      {a.key} ({a.count} эл.)
                    </option>
                  ))}
                  {!arrayVariables.some((a) => a.key === target.source) && (
                    <option value="__custom__">{target.source || 'Вручную...'}</option>
                  )}
                </select>
              ) : (
                <input
                  type="text"
                  value={target.source}
                  onChange={(e) => onUpdateMeta({ source: e.target.value })}
                  className="w-full rounded border border-slate-700 bg-slate-950 px-2 py-1.5 font-mono text-xs text-slate-100"
                />
              )}
            </label>

            <label className="block text-xs">
              <span className="mb-1 block text-slate-400">Шаблон @type</span>
              <input
                type="text"
                value={target.templateType ?? ''}
                onChange={(e) => onUpdateMeta({ '@type': e.target.value })}
                className="w-full rounded border border-slate-700 bg-slate-950 px-2 py-1.5 font-mono text-xs text-slate-100"
              />
            </label>

            <label className="block text-xs">
              <span className="mb-1 block text-slate-400">Битый элемент</span>
              <select
                value={target.onInvalid}
                onChange={(e) =>
                  onUpdateMeta({ onInvalid: e.target.value as 'skip_warn' | 'fail' })
                }
                className="w-full rounded border border-slate-700 bg-slate-950 px-2 py-1.5 text-xs text-slate-100"
              >
                <option value="skip_warn">skip_warn (пропустить + Warning)</option>
                <option value="fail">fail (блокировать сборку)</option>
              </select>
            </label>
          </div>
        </section>
      ) : (
        /* Compact Header + Collapsible Advanced Settings */
        <section className="rounded-lg border border-slate-800 bg-slate-900/50 px-3 py-2.5 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="text-xs font-semibold text-slate-200">{rootLabel}</span>
              {target.kind === 'root' && target.node['@id'] && (
                <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-slate-400">
                  {target.node['@id']}
                </span>
              )}
              {target.kind === 'root' && target.node.disabled && (
                <span className="rounded bg-rose-500/20 px-1.5 py-0.5 text-[10px] text-rose-300">
                  Отключён
                </span>
              )}
            </div>

            <button
              type="button"
              onClick={() => setShowAdvancedMeta((v) => !v)}
              className="inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] text-slate-400 hover:bg-slate-800 hover:text-slate-200"
            >
              <Settings2 className="h-3.5 w-3.5" />
              Настройки (@type, @id, $if)
              {showAdvancedMeta ? (
                <ChevronDown className="h-3 w-3" />
              ) : (
                <ChevronRight className="h-3 w-3" />
              )}
            </button>
          </div>

          {showAdvancedMeta && (
            <div className="border-t border-slate-800 pt-2.5 space-y-2.5">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <label className="block text-xs">
                  <span className="mb-1 block text-slate-400">@type</span>
                  <select
                    value={target.schemaType ?? ''}
                    onChange={(e) => onUpdateMeta({ '@type': e.target.value })}
                    className="w-full rounded border border-slate-700 bg-slate-800 px-2 py-1.5 text-xs text-slate-100"
                  >
                    <option value="">(Наследовать от родителя)</option>
                    {MVP_SCHEMA_TYPES.map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                    {target.schemaType &&
                      !MVP_SCHEMA_TYPES.includes(target.schemaType as never) && (
                        <option value={target.schemaType}>{target.schemaType}</option>
                      )}
                  </select>
                </label>

                {target.kind === 'root' && (
                  <label className="block text-xs">
                    <span className="mb-1 block text-slate-400">@id</span>
                    <input
                      type="text"
                      value={target.node['@id'] ?? ''}
                      placeholder="{{page.url}}#entity"
                      onChange={(e) => onUpdateMeta({ '@id': e.target.value })}
                      className="w-full rounded border border-slate-700 bg-slate-800 px-2 py-1.5 font-mono text-xs text-slate-100"
                    />
                  </label>
                )}

                <label className="block text-xs">
                  <span className="mb-1 block text-slate-400">$if (условие)</span>
                  <input
                    type="text"
                    value={(target.kind === 'root' ? target.node.$if : target.condIf) ?? ''}
                    placeholder="acf.faq_items"
                    onChange={(e) => onUpdateMeta({ $if: e.target.value })}
                    className="w-full rounded border border-slate-700 bg-slate-800 px-2 py-1.5 font-mono text-xs text-slate-100"
                  />
                </label>
              </div>

              {target.kind === 'root' && (
                <label className="inline-flex items-center gap-1.5 text-xs text-slate-300">
                  <input
                    type="checkbox"
                    checked={Boolean(target.node.disabled)}
                    onChange={(e) => onUpdateMeta({ disabled: e.target.checked })}
                    className="rounded border-slate-600 bg-slate-800 text-indigo-500"
                  />
                  Отключён (disabled) на этом уровне
                </label>
              )}
            </div>
          )}
        </section>
      )}

      {/* Fields + Unified Searchable Schema.org Property & Block Picker */}
      {target.kind !== 'id_ref' && (
        <section className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
              Поля ({Object.keys(target.scalarFields).length})
            </h3>

            <div className="relative">
              <div className="flex items-center gap-1">
                <div className="relative">
                  <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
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
                    placeholder="Добавить поле или блок..."
                    className="w-56 rounded border border-slate-700 bg-slate-800 py-1 pl-7 pr-2 text-xs text-slate-100 placeholder:text-slate-500 focus:border-indigo-500 focus:outline-none"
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
                  className="inline-flex items-center gap-1 rounded bg-indigo-600/20 px-2.5 py-1 text-xs font-medium text-indigo-200 ring-1 ring-indigo-500/40 hover:bg-indigo-600/30"
                >
                  <Plus className="h-3.5 w-3.5" /> Добавить
                </button>
              </div>

              {pickerOpen && (
                <div className="absolute right-0 z-20 mt-1.5 w-80 rounded-lg border border-slate-700 bg-slate-900 shadow-2xl">
                  <div className="flex items-center justify-between border-b border-slate-800 px-3 py-1.5 text-[11px] text-slate-400">
                    <span>
                      Свойства для{' '}
                      <strong className="text-slate-200">{effectiveType ?? 'Thing'}</strong>
                    </span>
                    <button
                      type="button"
                      onClick={() => setPickerOpen(false)}
                      className="text-slate-500 hover:text-slate-200"
                    >
                      Закрыть
                    </button>
                  </div>

                  <div className="max-h-72 overflow-y-auto p-1.5 space-y-2">
                    {/* Quick nested block templates */}
                    {!fieldQuery.trim() && nestedSuggestions.length > 0 && (
                      <div>
                        <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-emerald-400">
                          Готовые вложенные блоки
                        </div>
                        <ul className="space-y-0.5">
                          {nestedSuggestions.map((s, idx) => (
                            <li key={`${s.fieldKey}-${idx}`}>
                              <button
                                type="button"
                                onClick={() => {
                                  onAddNestedBlock(selectedPath, s.fieldKey, s.value);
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

                    {/* Schema.org properties */}
                    <div>
                      <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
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
                          filteredSuggestions.map((prop) => (
                            <li key={prop.name}>
                              <button
                                type="button"
                                onClick={() => handlePickProperty(prop)}
                                className="flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left text-xs hover:bg-slate-800"
                              >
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
                              </button>
                            </li>
                          ))
                        )}
                      </ul>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>

          {typeRule && (
            <div className="flex flex-wrap gap-1.5">
              {typeRule.required
                .filter((r) => !target.allFieldKeys.includes(r))
                .map((missingReq) => {
                  const suggestion = propertySuggestions.find((p) => p.name === missingReq);
                  return (
                    <button
                      key={missingReq}
                      type="button"
                      onClick={() => {
                        if (suggestion) handlePickProperty(suggestion);
                        else onUpdateScalarField(missingReq, '');
                      }}
                      className="inline-flex items-center gap-1 rounded bg-rose-500/10 px-2 py-0.5 text-[11px] text-rose-300 ring-1 ring-rose-500/30 hover:bg-rose-500/20"
                    >
                      <Plus className="h-3 w-3" /> Required: {missingReq}
                    </button>
                  );
                })}
            </div>
          )}

          {Object.keys(target.scalarFields).length === 0 ? (
            <p className="rounded-md border border-dashed border-slate-800 p-4 text-center text-xs text-slate-500">
              У этого блока пока нет полей. Выберите свойство в «Добавить поле или блок» выше.
            </p>
          ) : (
            <div className="space-y-2">
              {Object.entries(target.scalarFields).map(([key, val]) => {
                const mergeDir = isMergeDirective(val) ? val : null;
                const plainArr = Array.isArray(val) ? val : null;
                const unsetDir = isUnsetDirective(val);

                const rawStr = stringifyScalar(val);
                const compiledPreview =
                  !mergeDir && !plainArr && !unsetDir
                    ? lookupCompiledFieldValue(
                        compiledJsonLd,
                        rootNode,
                        effectiveType,
                        selectedPath,
                        key,
                      )
                    : null;

                return (
                  <div
                    key={key}
                    className="rounded-md border border-slate-800 bg-slate-900/60 p-2.5 space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-xs font-medium text-slate-200">{key}</span>
                        {badgeForField(key)}
                      </div>
                      <div className="flex items-center gap-1.5">
                        {layerKey === 'override' && !unsetDir && (
                          <button
                            type="button"
                            onClick={() => onUpdateScalarField(key, { $unset: true })}
                            className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-amber-300 hover:bg-slate-700"
                          >
                            $unset
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => onDeleteScalarField(key)}
                          title="Удалить поле"
                          className="rounded p-1 text-slate-500 hover:bg-rose-500/10 hover:text-rose-400"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>

                    {unsetDir ? (
                      <div className="flex items-center justify-between rounded border border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5 text-xs text-amber-200">
                        <span>Поле удалено переопределением ($unset)</span>
                        <button
                          type="button"
                          onClick={() => onUpdateScalarField(key, '')}
                          className="text-[11px] underline hover:text-amber-100"
                        >
                          Вернуть значение
                        </button>
                      </div>
                    ) : mergeDir ? (
                      <div className="space-y-2 rounded border border-indigo-500/20 bg-slate-950/70 p-2.5">
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className="flex items-center gap-1 text-indigo-300 font-medium">
                            <ListPlus className="h-3.5 w-3.5" />
                            Слияние списка ($merge)
                          </span>
                          <select
                            value={mergeDir.$merge}
                            onChange={(e) =>
                              onUpdateScalarField(key, {
                                $merge: e.target.value,
                                items: mergeDir.items,
                              })
                            }
                            className="rounded border border-slate-700 bg-slate-800 px-2 py-0.5 text-xs text-slate-100"
                          >
                            <option value="append">append (добавить к родителю)</option>
                            <option value="replace">replace (заменить)</option>
                            <option value="remove">remove (убрать из родителя)</option>
                          </select>
                        </div>
                        <div className="space-y-1.5">
                          {mergeDir.items.map((item, idx) => (
                            <div key={idx} className="flex items-center gap-1.5">
                              <input
                                type="text"
                                value={stringifyScalar(item)}
                                onChange={(e) => {
                                  const nextItems = [...mergeDir.items];
                                  nextItems[idx] = e.target.value;
                                  onUpdateScalarField(key, {
                                    $merge: mergeDir.$merge,
                                    items: nextItems,
                                  });
                                }}
                                className="flex-1 rounded border border-slate-700 bg-slate-900 px-2 py-1 font-mono text-xs text-slate-100"
                              />
                              <button
                                type="button"
                                onClick={() => {
                                  const nextItems = mergeDir.items.filter((_, i) => i !== idx);
                                  onUpdateScalarField(key, {
                                    $merge: mergeDir.$merge,
                                    items: nextItems,
                                  });
                                }}
                                className="rounded p-1 text-slate-500 hover:text-rose-400"
                              >
                                <Trash2 className="h-3 w-3" />
                              </button>
                            </div>
                          ))}
                          <button
                            type="button"
                            onClick={() =>
                              onUpdateScalarField(key, {
                                $merge: mergeDir.$merge,
                                items: [...mergeDir.items, ''],
                              })
                            }
                            className="inline-flex items-center gap-1 text-[11px] text-indigo-300 hover:text-indigo-200"
                          >
                            <Plus className="h-3 w-3" /> Добавить элемент списка
                          </button>
                        </div>
                      </div>
                    ) : plainArr ? (
                      <div className="space-y-1.5 rounded border border-slate-800 bg-slate-950/70 p-2">
                        {plainArr.map((item, idx) => (
                          <div key={idx} className="flex items-center gap-1.5">
                            <input
                              type="text"
                              value={stringifyScalar(item)}
                              onChange={(e) => {
                                const nextArr = [...plainArr];
                                nextArr[idx] = e.target.value;
                                onUpdateScalarField(key, nextArr);
                              }}
                              className="flex-1 rounded border border-slate-700 bg-slate-900 px-2 py-1 font-mono text-xs text-slate-100"
                            />
                            <button
                              type="button"
                              onClick={() =>
                                onUpdateScalarField(
                                  key,
                                  plainArr.filter((_, i) => i !== idx),
                                )
                              }
                              className="rounded p-1 text-slate-500 hover:text-rose-400"
                            >
                              <Trash2 className="h-3 w-3" />
                            </button>
                          </div>
                        ))}
                        <button
                          type="button"
                          onClick={() => onUpdateScalarField(key, [...plainArr, ''])}
                          className="inline-flex items-center gap-1 text-[11px] text-indigo-300 hover:text-indigo-200"
                        >
                          <Plus className="h-3 w-3" /> Добавить элемент
                        </button>
                      </div>
                    ) : (
                      <>
                        <div className="relative flex items-center gap-1.5">
                          <input
                            type="text"
                            value={rawStr}
                            onChange={(e) => onUpdateScalarField(key, parseScalar(e.target.value))}
                            className="flex-1 rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-xs text-slate-100 focus:border-indigo-500 focus:outline-none"
                          />
                          <button
                            type="button"
                            title="Вставить переменную"
                            onClick={() =>
                              setOpenVarField((prev) => (prev === key ? null : key))
                            }
                            className={`rounded border px-2 py-1.5 font-mono text-[11px] transition ${
                              openVarField === key
                                ? 'border-indigo-500 bg-indigo-600/25 text-indigo-200'
                                : 'border-slate-700 bg-slate-800 text-indigo-300 hover:bg-slate-700'
                            }`}
                          >
                            {'{{ }}'}
                          </button>

                          {openVarField === key && (
                            <div className="absolute right-0 top-full z-20 mt-1 w-64 rounded-lg border border-slate-700 bg-slate-900 p-1.5 shadow-2xl">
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
                                      Переменные цикла ({activeRepeatSource})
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
                          <div className="truncate pl-0.5 font-mono text-[11px] text-emerald-400/90">
                            → {compiledPreview}
                          </div>
                        )}
                      </>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
