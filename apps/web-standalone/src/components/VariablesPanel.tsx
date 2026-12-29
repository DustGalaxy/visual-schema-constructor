import Editor from '@monaco-editor/react';
import { RefreshCw } from 'lucide-react';
import type { ConnectorDiscovery } from '../domain/types';

interface VariablesPanelProps {
  baseHost: string;
  isPaginated: boolean;
  previousPrice: string;
  variablesText: string;
  variablesParseError: string | null;
  discovery?: ConnectorDiscovery | null;
  hasProject?: boolean;
  monacoTheme?: 'vs' | 'vs-dark';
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
  discovery,
  hasProject,
  monacoTheme = 'vs-dark',
  onRefreshDiscovery,
  onChangeBaseHost,
  onChangePaginated,
  onChangePreviousPrice,
  onChangeVariablesText,
}: VariablesPanelProps) {
  return (
    <div className="flex h-full flex-col bg-notion-bg">
      <div className="grid grid-cols-1 gap-3 border-b border-notion-border bg-notion-sidebar/60 px-4 py-3 sm:grid-cols-3">
        <label className="block text-xs">
          <span className="mb-1 block font-medium text-notion-secondary">Allowed Host (base_host)</span>
          <input
            type="text"
            value={baseHost}
            onChange={(e) => onChangeBaseHost(e.target.value)}
            placeholder="example.com"
            className="w-full rounded-[5px] border border-notion-border bg-notion-bg px-2.5 py-1.5 font-mono text-xs text-notion-text placeholder:text-notion-muted focus:border-notion-accent focus:outline-none"
          />
        </label>

        <label className="block text-xs">
          <span className="mb-1 block font-medium text-notion-secondary">Previous LKG Price</span>
          <input
            type="number"
            step="any"
            value={previousPrice}
            onChange={(e) => onChangePreviousPrice(e.target.value)}
            placeholder="480"
            className="w-full rounded-[5px] border border-notion-border bg-notion-bg px-2.5 py-1.5 font-mono text-xs text-notion-text placeholder:text-notion-muted focus:border-notion-accent focus:outline-none"
          />
        </label>

        <div className="flex items-end pb-1.5">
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
      </div>

      {discovery ? (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-notion-blue-border bg-notion-blue-bg px-4 py-1.5 text-[11px] text-notion-blue">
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
              className="inline-flex shrink-0 items-center gap-1 rounded-[4px] border border-notion-blue-border bg-notion-elevated px-2 py-0.5 text-[10px] font-medium text-notion-blue hover:opacity-90"
            >
              <RefreshCw className="h-3 w-3" />
              Обновить
            </button>
          )}
        </div>
      ) : (
        hasProject &&
        onRefreshDiscovery && (
          <div className="flex items-center justify-between gap-2 border-b border-notion-border bg-notion-subtle px-4 py-1.5 text-[11px] text-notion-secondary">
            <span>WP Discovery не получен</span>
            <button
              type="button"
              onClick={onRefreshDiscovery}
              className="inline-flex shrink-0 items-center gap-1 rounded-[4px] border border-notion-border bg-notion-elevated px-2 py-0.5 text-[10px] font-medium text-notion-text hover:bg-notion-hover"
            >
              <RefreshCw className="h-3 w-3" />
              Проверить Discovery
            </button>
          </div>
        )
      )}

      {variablesParseError && (
        <div className="border-b border-notion-red-border bg-notion-red-bg px-4 py-1.5 text-xs text-notion-red">
          Ошибка JSON переменных: {variablesParseError}
        </div>
      )}

      <div className="flex-1 min-h-0">
        <Editor
          height="100%"
          language="json"
          theme={monacoTheme}
          value={variablesText}
          onChange={(v) => onChangeVariablesText(v ?? '{}')}
          options={{
            minimap: { enabled: false },
            fontSize: 12,
            lineNumbers: 'on',
            scrollBeyondLastLine: false,
            automaticLayout: true,
            tabSize: 2,
          }}
        />
      </div>
    </div>
  );
}
