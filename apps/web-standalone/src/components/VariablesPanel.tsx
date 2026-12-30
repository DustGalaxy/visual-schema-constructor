import Editor from '@monaco-editor/react';
import { Code2, Plus, RefreshCw, SlidersHorizontal, Trash2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { SiteMode } from '../domain/localProject';
import type { ConnectorDiscovery } from '../domain/types';
import {
  deleteVariableKey,
  parseVariablesModel,
  setVariableValue,
} from '../domain/variablesModel';
import { OverlayScrollArea } from './OverlayScrollArea';

interface VariablesPanelProps {
  baseHost: string;
  isPaginated: boolean;
  previousPrice: string;
  variablesText: string;
  variablesParseError: string | null;
  siteMode?: SiteMode;
  discovery?: ConnectorDiscovery | null;
  hasProject?: boolean;
  monacoTheme?: 'vs' | 'vs-dark';
  codeFontSize?: number;
  onRefreshDiscovery?: () => void;
  onChangeBaseHost: (v: string) => void;
  onChangePaginated: (v: boolean) => void;
  onChangePreviousPrice: (v: string) => void;
  onChangeVariablesText: (v: string) => void;
}

export function VariablesPanel({
  baseHost,
  isPaginated,
  previousPrice,
  variablesText,
  variablesParseError,
  siteMode = 'cms',
  discovery,
  hasProject,
  monacoTheme = 'vs-dark',
  codeFontSize = 12,
  onRefreshDiscovery,
  onChangeBaseHost,
  onChangePaginated,
  onChangePreviousPrice,
  onChangeVariablesText,
}: VariablesPanelProps) {
  const [viewMode, setViewMode] = useState<'form' | 'json'>('form');
  const [newKey, setNewKey] = useState('');
  const [newValue, setNewValue] = useState('');

  const isStatic = siteMode === 'static';
  const model = useMemo(() => parseVariablesModel(variablesText), [variablesText]);

  const handleAddVariable = () => {
    const cleanKey = newKey.trim();
    if (!cleanKey) return;
    onChangeVariablesText(setVariableValue(variablesText, cleanKey, newValue));
    setNewKey('');
    setNewValue('');
  };

  return (
    <div className="flex h-full flex-col bg-notion-bg">
      {/* Top project settings bar */}
      <div className="flex flex-wrap items-end justify-between gap-3 border-b border-notion-border bg-notion-sidebar/60 px-4 py-3">
        <div
          className={`grid flex-1 grid-cols-1 gap-3 ${
            isStatic ? 'max-w-xs' : 'sm:grid-cols-3'
          }`}
        >
          <label className="block text-xs">
            <span className="mb-1 block font-medium text-notion-secondary">Домен сайта</span>
            <input
              type="text"
              value={baseHost}
              onChange={(e) => onChangeBaseHost(e.target.value)}
              placeholder="example.com"
              className="h-7 w-full rounded-[5px] border border-notion-border bg-notion-bg px-2.5 py-0 font-mono text-xs text-notion-text placeholder:text-notion-muted focus:border-notion-accent focus:outline-none"
            />
          </label>

          {!isStatic && (
            <>
              <label className="block text-xs">
                <span className="mb-1 block font-medium text-notion-secondary">
                  Прошлая цена (защита LKG)
                </span>
                <input
                  type="number"
                  step="any"
                  value={previousPrice}
                  onChange={(e) => onChangePreviousPrice(e.target.value)}
                  placeholder="480"
                  className="h-7 w-full rounded-[5px] border border-notion-border bg-notion-bg px-2.5 py-0 font-mono text-xs text-notion-text placeholder:text-notion-muted focus:border-notion-accent focus:outline-none"
                />
              </label>

              <div className="flex items-end pb-1">
                <label className="flex cursor-pointer items-center gap-2 text-xs text-notion-text">
                  <input
                    type="checkbox"
                    checked={isPaginated}
                    onChange={(e) => onChangePaginated(e.target.checked)}
                    className="rounded border-notion-border-strong"
                  />
                  <span>Страница пагинации (/page/2/)</span>
                </label>
              </div>
            </>
          )}
        </div>

        {/* Form | JSON toggle */}
        <div className="flex shrink-0 rounded-[5px] border border-notion-border bg-notion-subtle p-0.5">
          <button
            type="button"
            onClick={() => setViewMode('form')}
            className={`inline-flex h-6 items-center gap-1.5 whitespace-nowrap rounded-[4px] px-2.5 text-xs font-medium transition ${
              viewMode === 'form'
                ? 'bg-notion-elevated text-notion-text shadow-xs'
                : 'text-notion-secondary hover:text-notion-text'
            }`}
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
            Поля
          </button>
          <button
            type="button"
            onClick={() => setViewMode('json')}
            className={`inline-flex h-6 items-center gap-1.5 whitespace-nowrap rounded-[4px] px-2.5 text-xs font-medium transition ${
              viewMode === 'json'
                ? 'bg-notion-elevated text-notion-text shadow-xs'
                : 'text-notion-secondary hover:text-notion-text'
            }`}
          >
            <Code2 className="h-3.5 w-3.5" />
            JSON
          </button>
        </div>
      </div>

      {!isStatic && discovery ? (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-notion-blue-border bg-notion-blue-bg px-4 py-1.5 text-[0.6875rem] text-notion-blue">
          <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
            <span className="font-semibold">WP Discovery:</span>
            <span className="truncate font-mono">{discovery.site_url}</span>
            <span className="opacity-80">· WP {discovery.wp_version}</span>
            <span className="opacity-80">· {discovery.post_types.length} типов</span>
            <span className="opacity-80">· {discovery.fields.length} полей</span>
          </div>
          {onRefreshDiscovery && (
            <button
              type="button"
              onClick={onRefreshDiscovery}
              className="inline-flex shrink-0 items-center gap-1 rounded-[4px] border border-notion-blue-border bg-notion-elevated px-2 py-0.5 text-[0.625rem] font-medium text-notion-blue hover:opacity-90"
            >
              <RefreshCw className="h-3 w-3" />
              Обновить
            </button>
          )}
        </div>
      ) : (
        !isStatic &&
        hasProject &&
        onRefreshDiscovery && (
          <div className="flex items-center justify-between gap-2 border-b border-notion-border bg-notion-subtle px-4 py-1.5 text-[0.6875rem] text-notion-secondary">
            <span>WP Discovery не получен</span>
            <button
              type="button"
              onClick={onRefreshDiscovery}
              className="inline-flex shrink-0 items-center gap-1 rounded-[4px] border border-notion-border bg-notion-elevated px-2 py-0.5 text-[0.625rem] font-medium text-notion-text hover:bg-notion-hover"
            >
              <RefreshCw className="h-3 w-3" />
              Проверить Discovery
            </button>
          </div>
        )
      )}

      {(variablesParseError || model.parseError) && (
        <div className="border-b border-notion-red-border bg-notion-red-bg px-4 py-1.5 text-xs text-notion-red">
          Ошибка JSON переменных: {variablesParseError ?? model.parseError}
        </div>
      )}

      {viewMode === 'form' ? (
        <OverlayScrollArea className="flex-1 min-h-0" contentClassName="px-4 py-4">
          <div className="mx-auto max-w-3xl space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-notion-text">
                  {isStatic ? 'Переменные сайта' : 'Переменные проекта'}
                </h2>
                <p className="text-[0.6875rem] text-notion-secondary">
                  Используйте в полях разметки как{' '}
                  <code className="rounded bg-notion-subtle px-1 py-px font-mono text-notion-purple">
                    {'{{ключ}}'}
                  </code>
                  . Пустые значения подсвечены слева.
                </p>
              </div>
              <span className="shrink-0 rounded bg-notion-gray-bg px-2 py-0.5 font-mono text-[0.6875rem] text-notion-secondary">
                {model.scalars.length} шт.
              </span>
            </div>

            {model.parseError ? (
              <div className="rounded-lg border border-notion-red-border bg-notion-red-bg p-3 text-xs text-notion-red">
                Не удалось отобразить поля из-за ошибки синтаксиса. Переключитесь на вкладку{' '}
                <button
                  type="button"
                  onClick={() => setViewMode('json')}
                  className="font-semibold underline"
                >
                  JSON
                </button>{' '}
                и исправьте синтаксис.
              </div>
            ) : (
              <div className="divide-y divide-notion-border rounded-lg border border-notion-border bg-notion-elevated">
                {model.scalars.length === 0 ? (
                  <p className="px-3 py-4 text-center text-xs text-notion-muted">
                    Переменных пока нет — добавьте первую ниже.
                  </p>
                ) : (
                  model.scalars.map((entry) => {
                    const isEmpty = entry.value.trim() === '';
                    return (
                      <div
                        key={entry.key}
                        className="group relative flex flex-col gap-1.5 px-3 py-2 sm:flex-row sm:items-center sm:gap-3"
                      >
                        {isEmpty && (
                          <span
                            aria-hidden="true"
                            className="absolute bottom-1.5 top-1.5 left-0 w-[3px] rounded-r-full bg-notion-amber"
                          />
                        )}
                        <div className="min-w-0 sm:w-52 sm:shrink-0">
                          <div className="truncate text-xs font-medium text-notion-text">
                            {entry.label}
                          </div>
                          <div className="truncate font-mono text-[0.625rem] text-notion-muted">
                            {entry.key}
                          </div>
                        </div>

                        <input
                          type="text"
                          value={entry.value}
                          placeholder="Не заполнено"
                          aria-label={entry.label}
                          onChange={(e) =>
                            onChangeVariablesText(
                              setVariableValue(variablesText, entry.key, e.target.value),
                            )
                          }
                          className="h-7 min-w-0 flex-1 rounded-[5px] border border-notion-border bg-notion-bg px-2.5 py-0 text-xs text-notion-text placeholder:text-notion-muted focus:border-notion-accent focus:outline-none"
                        />

                        <button
                          type="button"
                          title={`Удалить ${entry.key}`}
                          aria-label={`Удалить ${entry.key}`}
                          onClick={() =>
                            onChangeVariablesText(deleteVariableKey(variablesText, entry.key))
                          }
                          className="inline-flex h-7 w-7 shrink-0 items-center justify-center self-end rounded-[4px] text-notion-muted opacity-0 transition hover:bg-notion-red-bg hover:text-notion-red focus:opacity-100 group-hover:opacity-100 sm:self-auto"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    );
                  })
                )}
              </div>
            )}

            {/* Inline Add Variable */}
            {!model.parseError && (
              <div className="flex flex-wrap items-center gap-2 rounded-lg border border-dashed border-notion-border-strong bg-notion-sidebar/50 p-2.5">
                <input
                  type="text"
                  value={newKey}
                  onChange={(e) => setNewKey(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleAddVariable();
                    }
                  }}
                  placeholder="Ключ (напр. global.address)"
                  className="h-7 min-w-[170px] flex-1 rounded-[5px] border border-notion-border bg-notion-bg px-2.5 py-0 font-mono text-xs text-notion-text placeholder:text-notion-muted focus:border-notion-accent focus:outline-none"
                />
                <input
                  type="text"
                  value={newValue}
                  onChange={(e) => setNewValue(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleAddVariable();
                    }
                  }}
                  placeholder="Значение"
                  className="h-7 min-w-[170px] flex-1 rounded-[5px] border border-notion-border bg-notion-bg px-2.5 py-0 text-xs text-notion-text placeholder:text-notion-muted focus:border-notion-accent focus:outline-none"
                />
                <button
                  type="button"
                  disabled={!newKey.trim()}
                  onClick={handleAddVariable}
                  className="inline-flex h-7 shrink-0 items-center gap-1 rounded-[5px] bg-notion-accent px-3 text-xs font-medium text-white transition hover:bg-notion-accent-hover disabled:cursor-not-allowed disabled:opacity-45"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Добавить
                </button>
              </div>
            )}

            {/* Array variables summary */}
            {model.arrays.length > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-notion-border bg-notion-subtle/60 px-3 py-2 text-xs">
                <div className="flex flex-wrap items-center gap-1.5 text-notion-secondary">
                  <span className="font-medium text-notion-text">Списки (массивы):</span>
                  {model.arrays.map((arr) => (
                    <span
                      key={arr.key}
                      className="rounded bg-notion-elevated px-1.5 py-0.5 font-mono text-[0.65625rem] text-notion-amber border border-notion-amber-border"
                    >
                      {arr.key} · {arr.count} эл.
                    </span>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() => setViewMode('json')}
                  className="shrink-0 rounded-[4px] border border-notion-border-strong bg-notion-elevated px-2 py-1 text-[0.6875rem] font-medium text-notion-text hover:bg-notion-hover"
                >
                  Редактировать в JSON
                </button>
              </div>
            )}
          </div>
        </OverlayScrollArea>
      ) : (
        <div className="flex-1 min-h-0">
          <Editor
            height="100%"
            language="json"
            theme={monacoTheme}
            value={variablesText}
            onChange={(v) => onChangeVariablesText(v ?? '{}')}
            options={{
              minimap: { enabled: false },
              fontSize: codeFontSize,
              lineNumbers: 'on',
              scrollBeyondLastLine: false,
              automaticLayout: true,
              tabSize: 2,
            }}
          />
        </div>
      )}
    </div>
  );
}
