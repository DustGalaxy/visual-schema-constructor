import { useEffect, useRef, useState } from 'react';
import { importJsonLdToNodes } from '../domain/importJsonLd';
import type { NodeIr } from '../domain/types';

interface ImportJsonLdDialogProps {
  open: boolean;
  onClose: () => void;
  onImport: (nodes: NodeIr[]) => void;
}

export function ImportJsonLdDialog({ open, onClose, onImport }: ImportJsonLdDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [rawText, setRawText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pendingPartial, setPendingPartial] = useState<{
    nodes: NodeIr[];
    warnings: string[];
  } | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open && !dialog.open) {
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  // Light-dismiss fallback for browsers without <dialog closedby="any">
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || 'closedBy' in HTMLDialogElement.prototype) return;

    const isOutside = (e: PointerEvent) => {
      const r = dialog.getBoundingClientRect();
      return (
        e.clientX < r.left ||
        e.clientX > r.right ||
        e.clientY < r.top ||
        e.clientY > r.bottom
      );
    };

    let pressedOutside = false;
    const onDown = (e: PointerEvent) => {
      pressedOutside = isOutside(e);
    };
    const onUp = (e: PointerEvent) => {
      if (pressedOutside && isOutside(e)) {
        dialog.close();
      }
    };

    dialog.addEventListener('pointerdown', onDown);
    dialog.addEventListener('pointerup', onUp);
    return () => {
      dialog.removeEventListener('pointerdown', onDown);
      dialog.removeEventListener('pointerup', onUp);
    };
  }, []);

  const handleCloseEvent = () => {
    if (dialogRef.current) {
      dialogRef.current.returnValue = '';
    }
    setError(null);
    setPendingPartial(null);
    onClose();
  };

  const handleImport = () => {
    const res = importJsonLdToNodes(rawText);
    if (res.error) {
      setError(res.error);
      setPendingPartial(null);
      return;
    }
    if (res.warnings && res.warnings.length > 0) {
      setError(null);
      setPendingPartial({ nodes: res.nodes, warnings: res.warnings });
      return;
    }
    onImport(res.nodes);
    setRawText('');
    setError(null);
    setPendingPartial(null);
    onClose();
  };

  const handleImportValidPartial = () => {
    if (!pendingPartial) return;
    onImport(pendingPartial.nodes);
    setRawText('');
    setError(null);
    setPendingPartial(null);
    onClose();
  };

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="import-dialog-title"
      {...({ closedby: 'any' } as Record<string, unknown>)}
      onClose={handleCloseEvent}
      className="m-auto w-full max-w-xl rounded-xl border border-notion-border-strong bg-notion-elevated p-5 text-notion-text shadow-2xl"
    >
      <h1 id="import-dialog-title" className="text-base font-semibold text-notion-text">
        Импорт JSON-LD в текущий слой
      </h1>
      <p className="mt-1 text-xs text-notion-secondary">
        Вставьте сырой JSON-LD (объект или <code className="text-notion-purple">@graph</code>) или
        готовый тег <code className="text-notion-purple">&lt;script type="application/ld+json"&gt;</code>.
      </p>

      <textarea
        autoFocus
        rows={10}
        value={rawText}
        onChange={(e) => {
          setRawText(e.target.value);
          setError(null);
          setPendingPartial(null);
        }}
        placeholder='{"@context":"https://schema.org","@type":"Organization","name":"Example","url":"https://example.com"}'
        className="mt-3 w-full rounded-lg border border-notion-border-strong bg-notion-bg p-3 font-mono text-xs text-notion-text focus:border-notion-accent focus:outline-none"
      />

      {error && (
        <p className="mt-2 whitespace-pre-line rounded bg-notion-red-bg px-2.5 py-1.5 text-xs text-notion-red">
          {error}
        </p>
      )}

      {pendingPartial && (
        <div className="mt-2 space-y-1 rounded border border-notion-amber-border bg-notion-amber-bg px-2.5 py-2 text-xs text-notion-amber">
          <p className="font-medium">
            Обнаружены ошибки в части тегов (валидных блоков: {pendingPartial.nodes.length}):
          </p>
          <ul className="list-disc space-y-0.5 pl-4">
            {pendingPartial.warnings.map((w, i) => (
              <li key={i}>{w}</li>
            ))}
          </ul>
        </div>
      )}

      <div className="mt-4 flex justify-end gap-2">
        <button
          type="button"
          onClick={() => dialogRef.current?.close()}
          className="rounded-md border border-notion-border-strong bg-notion-subtle px-3 py-1.5 text-xs font-medium text-notion-text hover:bg-notion-active"
        >
          Отмена
        </button>
        {pendingPartial ? (
          <button
            type="button"
            onClick={handleImportValidPartial}
            className="rounded-md bg-notion-accent px-3 py-1.5 text-xs font-medium text-white hover:bg-notion-accent-hover"
          >
            Импортировать валидные ({pendingPartial.nodes.length})
          </button>
        ) : (
          <button
            type="button"
            onClick={handleImport}
            className="rounded-md bg-notion-accent px-3 py-1.5 text-xs font-medium text-white hover:bg-notion-accent-hover"
          >
            Импортировать блоки
          </button>
        )}
      </div>
    </dialog>
  );
}
