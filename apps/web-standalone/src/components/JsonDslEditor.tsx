import Editor from '@monaco-editor/react';
import { useEffect, useState } from 'react';
import type { GraphDocument } from '../domain/types';

interface JsonDslEditorProps {
  doc: GraphDocument;
  monacoTheme?: 'vs' | 'vs-dark';
  codeFontSize?: number;
  onReplaceDoc: (next: GraphDocument) => void;
}

export function JsonDslEditor({
  doc,
  monacoTheme = 'vs-dark',
  codeFontSize = 12,
  onReplaceDoc,
}: JsonDslEditorProps) {
  const [draft, setDraft] = useState(() => JSON.stringify(doc, null, 2));
  const [parseError, setParseError] = useState<string | null>(null);

  useEffect(() => {
    const serialized = JSON.stringify(doc, null, 2);
    setDraft((prev) => {
      try {
        if (JSON.stringify(JSON.parse(prev)) === JSON.stringify(doc)) {
          return prev;
        }
      } catch {
        // Keep current invalid draft untouched if user is mid-edit
      }
      return serialized;
    });
    setParseError(null);
  }, [doc]);

  const handleChange = (value: string | undefined) => {
    const text = value ?? '';
    setDraft(text);
    try {
      const parsed = JSON.parse(text) as GraphDocument;
      if (!parsed || !Array.isArray(parsed.nodes)) {
        setParseError('JSON-DSL должен содержать массив "nodes".');
        return;
      }
      setParseError(null);
      onReplaceDoc({
        ir_version: typeof parsed.ir_version === 'number' ? parsed.ir_version : 1,
        nodes: parsed.nodes,
      });
    } catch (err) {
      setParseError(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div className="flex h-full flex-col bg-notion-bg">
      {parseError && (
        <div className="border-b border-notion-red-border bg-notion-red-bg px-4 py-1.5 text-xs text-notion-red">
          Ошибка синтаксиса JSON-DSL: {parseError}
        </div>
      )}
      <div className="flex-1 min-h-0">
        <Editor
          height="100%"
          language="json"
          theme={monacoTheme}
          value={draft}
          onChange={handleChange}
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
    </div>
  );
}
