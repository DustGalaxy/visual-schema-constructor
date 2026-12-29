import { Copy, FolderPlus, Layers, X } from 'lucide-react';
import { useState } from 'react';
import type { BlueprintPreset } from '../domain/types';

interface NewProjectModalProps {
  open: boolean;
  presets: BlueprintPreset[];
  busy: boolean;
  error: string | null;
  onClose: () => void;
  onCreate: (input: {
    name: string;
    allowedHost: string;
    blueprint: BlueprintPreset | null;
  }) => Promise<void>;
}

export function NewProjectModal({
  open,
  presets,
  busy,
  error,
  onClose,
  onCreate,
}: NewProjectModalProps) {
  const [name, setName] = useState('');
  const [allowedHost, setAllowedHost] = useState('');
  const [selectedBlueprintId, setSelectedBlueprintId] = useState<string>(presets[0]?.id ?? 'blank');

  if (!open) return null;

  const selectedBlueprint = presets.find((p) => p.id === selectedBlueprintId) ?? null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !allowedHost.trim()) return;
    await onCreate({
      name: name.trim(),
      allowedHost: allowedHost.trim(),
      blueprint: selectedBlueprint,
    });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-notion-bg p-4 backdrop-blur-sm">
      <div className="w-full max-w-lg overflow-hidden rounded-xl border border-notion-border-strong bg-notion-elevated shadow-2xl">
        <div className="flex items-center justify-between border-b border-notion-border px-4 py-3">
          <div className="flex items-center gap-2">
            <FolderPlus className="h-4 w-4 text-notion-purple" />
            <div>
              <h2 className="text-sm font-semibold text-notion-text">Новый клиентский проект</h2>
              <p className="text-[11px] text-notion-secondary">
                Blueprint клонируется в проект изолированно (не затрагивает другие сайты)
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Закрыть"
            className="rounded p-1 text-notion-secondary hover:bg-notion-hover hover:text-notion-text"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3.5 p-4 text-xs">
          {error && (
            <div className="rounded-md border border-notion-red-border bg-notion-red-bg px-3 py-2 text-[11px] text-notion-red">
              {error}
            </div>
          )}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="block space-y-1">
              <span className="font-medium text-notion-secondary">Название проекта</span>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Клиент: Блог"
                className="w-full rounded-md border border-notion-border-strong bg-notion-bg px-2.5 py-1.5 text-xs text-notion-text focus:border-notion-accent focus:outline-none"
              />
            </label>

            <label className="block space-y-1">
              <span className="font-medium text-notion-secondary">Домен (allowed_host)</span>
              <input
                type="text"
                required
                value={allowedHost}
                onChange={(e) => setAllowedHost(e.target.value)}
                placeholder="blog.client.example"
                className="w-full rounded-md border border-notion-border-strong bg-notion-bg px-2.5 py-1.5 font-mono text-xs text-notion-text focus:border-notion-accent focus:outline-none"
              />
            </label>
          </div>
          <p className="text-[10px] text-notion-muted">
            Сервер жёстко привязывает проект к домену: запросы с <code className="text-notion-secondary">localhost</code> или{' '}
            <code className="text-notion-secondary">staging.*</code> отклоняются с 403.
          </p>

          <div className="space-y-1.5">
            <div className="flex items-center gap-1.5 font-medium text-notion-secondary">
              <Copy className="h-3.5 w-3.5 text-notion-purple" />
              Клонировать Blueprint из библиотеки агентства
            </div>

            <div className="grid grid-cols-1 gap-1.5">
              {presets.map((p) => {
                const selected = selectedBlueprintId === p.id;
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => setSelectedBlueprintId(p.id)}
                    className={`flex items-start justify-between gap-2 rounded-lg border px-3 py-2 text-left transition ${
                      selected
                        ? 'border-notion-purple-border bg-notion-purple-bg text-notion-text'
                        : 'border-notion-border bg-notion-bg text-notion-secondary hover:border-notion-border-strong'
                    }`}
                  >
                    <div>
                      <div className="font-medium">{p.name}</div>
                      <div className="text-[11px] text-notion-secondary">{p.description}</div>
                    </div>
                    <span className="shrink-0 rounded bg-notion-subtle px-1.5 py-0.5 font-mono text-[10px] text-notion-purple">
                      {p.templates?.length ?? 1} шабл.
                    </span>
                  </button>
                );
              })}

              <button
                type="button"
                onClick={() => setSelectedBlueprintId('blank')}
                className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-left transition ${
                  selectedBlueprintId === 'blank'
                    ? 'border-notion-purple-border bg-notion-purple-bg text-notion-text'
                    : 'border-notion-border bg-notion-bg text-notion-secondary hover:border-notion-border-strong'
                }`}
              >
                <Layers className="h-3.5 w-3.5 text-notion-secondary" />
                <div>
                  <div className="font-medium">Пустой проект</div>
                  <div className="text-[11px] text-notion-secondary">
                    Чистый старт без готовых узлов и шаблонов
                  </div>
                </div>
              </button>
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 border-t border-notion-border pt-3">
            <button
              type="button"
              onClick={onClose}
              className="rounded-md border border-notion-border-strong px-3 py-1.5 text-xs text-notion-secondary hover:bg-notion-hover"
            >
              Отмена
            </button>
            <button
              type="submit"
              disabled={busy || !name.trim() || !allowedHost.trim()}
              className="inline-flex items-center gap-1.5 rounded-md bg-notion-accent px-3.5 py-1.5 text-xs font-medium text-white hover:bg-notion-accent-hover disabled:cursor-not-allowed disabled:opacity-40"
            >
              <FolderPlus className="h-3.5 w-3.5" />
              {busy ? 'Создание...' : 'Создать проект'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
