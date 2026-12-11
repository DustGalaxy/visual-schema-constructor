import {
  ArrowUpRight,
  Braces,
  ChevronDown,
  ChevronRight,
  Link2,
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
  type RuleSet,
  type SchemaVocab,
} from '../domain/types';
import {
  getPropertiesForType,
  type EntityRefOption,
  type PropertySuggestion,
} from '../domain/vocabHelpers';

interface PropertyInspectorProps {
  layerKey: LayerKey;
  rootLabel: string;
  selectedPath: BlockPath | null;
  target: BlockTarget | null;
  vocab: SchemaVocab | null;
  rules: RuleSet | null;
  allEntities: EntityRefOption[];
  availableVariables: string[];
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
  selectedPath,
  target,
  vocab,
  rules,
  allEntities,
  availableVariables,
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

  const currentType =
    target?.kind === 'root'
      ? target.schemaType
      : target?.kind === 'object'
        ? target.schemaType
        : target?.kind === 'repeat'
          ? target.templateType
          : undefined;

  const existingKeys = useMemo(() => {
    if (!target || target.kind === 'id_ref') return [];
    return target.allFieldKeys;
  }, [target]);

  const propertySuggestions = useMemo(
    () => getPropertiesForType(currentType, vocab, rules, existingKeys),
    [currentType, vocab, rules, existingKeys],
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

  if (!selectedPath || !target) {
    return (
      <div className="flex h-full items-center justify-center p-6 text-xs text-slate-500">
        Выберите Элемент или вложенный блок в «Иерархии блоков» слева.
      </div>
    );
  }

  const typeRule = currentType && rules ? rules.types[currentType] : undefined;
  const requiredSet = new Set(typeRule?.required ?? []);
  const recommendedSet = new Set(typeRule?.recommended ?? []);
  const nestedSuggestions = getNestedBlockSuggestions(currentType);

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

  return (
    <div className="flex h-full flex-col overflow-y-auto p-4 space-y-4">
      {/* Breadcrumb + Add Nested Block */}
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

        {target.kind !== 'id_ref' && (
          <select
            aria-label="Добавить вложенный блок"
            value=""
            onChange={(e) => {
              const idx = Number(e.target.value);
              const picked = nestedSuggestions[idx];
              if (picked) {
                onAddNestedBlock(selectedPath, picked.fieldKey, picked.value);
                e.target.value = '';
              }
            }}
            className="rounded border border-emerald-500/30 bg-emerald-500/10 px-2 py-1 text-xs font-medium text-emerald-300 focus:outline-none"
          >
            <option value="">+ Вложенный блок</option>
            {nestedSuggestions.map((s, idx) => (
              <option
                key={`${s.fieldKey}-${idx}`}
                value={idx}
                className="bg-slate-900 text-slate-100"
              >
                {s.label}
              </option>
            ))}
          </select>
        )}
      </div>

      {/* Entity Link (@id reference) */}
      {target.kind === 'id_ref' ? (
        <section className="rounded-lg border border-sky-500/30 bg-sky-500/5 p-4 space-y-3">
          <div className="flex items-start justify-between gap-3">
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
          <h2 className="text-xs font-semibold uppercase tracking-wider text-amber-300">
            Цикл $repeat ({target.fieldKey})
          </h2>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <label className="block text-xs">
              <span className="mb-1 block text-slate-400">Источник массива (source)</span>
              <input
                type="text"
                value={target.source}
                onChange={(e) => onUpdateMeta({ source: e.target.value })}
                className="w-full rounded border border-slate-700 bg-slate-950 px-2 py-1.5 font-mono text-xs text-slate-100"
              />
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
        /* Compact Header + Collapsible Advanced Settings (@type, @id, $if, disabled) */
        <section className="rounded-lg border border-slate-800 bg-slate-900/50 px-3 py-2.5 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="text-xs font-semibold text-slate-200">
                {currentType ?? (target.kind === 'root' ? 'Элемент' : target.fieldKey)}
              </span>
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
                    value={currentType ?? ''}
                    onChange={(e) => onUpdateMeta({ '@type': e.target.value })}
                    className="w-full rounded border border-slate-700 bg-slate-800 px-2 py-1.5 text-xs text-slate-100"
                  >
                    <option value="">(Наследовать / Custom)</option>
                    {MVP_SCHEMA_TYPES.map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                    {currentType && !MVP_SCHEMA_TYPES.includes(currentType as never) && (
                      <option value={currentType}>{currentType}</option>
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

      {/* Scalar fields + Smart Schema.org Property Picker */}
      {target.kind !== 'id_ref' && (
        <section className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
              Поля ({Object.keys(target.scalarFields).length})
            </h3>

            {/* Searchable Schema.org Property Picker */}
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
                    placeholder="Добавить поле (Schema.org)..."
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
                  <Plus className="h-3.5 w-3.5" /> Поле
                </button>
              </div>

              {pickerOpen && (
                <div className="absolute right-0 z-20 mt-1.5 w-80 rounded-lg border border-slate-700 bg-slate-900 shadow-2xl">
                  <div className="flex items-center justify-between border-b border-slate-800 px-3 py-1.5 text-[11px] text-slate-400">
                    <span>
                      Свойства для <strong className="text-slate-200">{currentType ?? 'Thing'}</strong>
                    </span>
                    <button
                      type="button"
                      onClick={() => setPickerOpen(false)}
                      className="text-slate-500 hover:text-slate-200"
                    >
                      Закрыть
                    </button>
                  </div>

                  <ul className="max-h-64 overflow-y-auto p-1.5 space-y-0.5">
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
              У этого блока пока нет скалярных полей. Выберите свойство в «Добавить поле» выше.
            </p>
          ) : (
            <div className="space-y-2">
              {Object.entries(target.scalarFields).map(([key, val]) => (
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
                      {layerKey === 'override' && (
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

                  <div className="relative flex items-center gap-1.5">
                    <input
                      type="text"
                      value={stringifyScalar(val)}
                      onChange={(e) => onUpdateScalarField(key, parseScalar(e.target.value))}
                      className="flex-1 rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-xs text-slate-100 focus:border-indigo-500 focus:outline-none"
                    />
                    <button
                      type="button"
                      title="Вставить переменную проекта"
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
                          <span>Переменные проекта</span>
                          <button
                            type="button"
                            onClick={() => setOpenVarField(null)}
                            className="text-slate-500 hover:text-slate-200"
                          >
                            ✕
                          </button>
                        </div>
                        <ul className="max-h-48 overflow-y-auto space-y-0.5">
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
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
