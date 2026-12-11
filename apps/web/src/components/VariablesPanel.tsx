import Editor from '@monaco-editor/react';

interface VariablesPanelProps {
  baseHost: string;
  isPaginated: boolean;
  previousPrice: string;
  variablesText: string;
  variablesParseError: string | null;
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
  onChangeBaseHost,
  onChangePaginated,
  onChangePreviousPrice,
  onChangeVariablesText,
}: VariablesPanelProps) {
  return (
    <div className="flex h-full flex-col">
      <div className="grid grid-cols-1 gap-3 border-b border-slate-800 bg-slate-900/60 p-3 sm:grid-cols-3">
        <label className="block text-xs">
          <span className="mb-1 block text-slate-400">Allowed Host (base_host)</span>
          <input
            type="text"
            value={baseHost}
            onChange={(e) => onChangeBaseHost(e.target.value)}
            placeholder="example.com"
            className="w-full rounded border border-slate-700 bg-slate-800 px-2 py-1.5 font-mono text-xs text-slate-100"
          />
        </label>

        <label className="block text-xs">
          <span className="mb-1 block text-slate-400">Previous LKG Price</span>
          <input
            type="number"
            step="any"
            value={previousPrice}
            onChange={(e) => onChangePreviousPrice(e.target.value)}
            placeholder="480"
            className="w-full rounded border border-slate-700 bg-slate-800 px-2 py-1.5 font-mono text-xs text-slate-100"
          />
        </label>

        <div className="flex items-end pb-1">
          <label className="flex items-center gap-2 text-xs text-slate-200 cursor-pointer">
            <input
              type="checkbox"
              checked={isPaginated}
              onChange={(e) => onChangePaginated(e.target.checked)}
              className="rounded border-slate-600 bg-slate-800 text-indigo-500"
            />
            <span>Страница пагинации (/page/2/)</span>
          </label>
        </div>
      </div>

      {variablesParseError && (
        <div className="border-b border-rose-500/30 bg-rose-500/10 px-3 py-1.5 text-xs text-rose-300">
          Ошибка JSON переменных: {variablesParseError}
        </div>
      )}

      <div className="flex-1 min-h-0">
        <Editor
          height="100%"
          language="json"
          theme="vs-dark"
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
