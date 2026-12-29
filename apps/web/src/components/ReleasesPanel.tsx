import {
  Check,
  CheckCircle2,
  Copy,
  GitCompare,
  History,
  KeyRound,
  RefreshCw,
  Rocket,
  RotateCcw,
  ShieldAlert,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import type {
  Project,
  PublishResponse,
  SnapshotDiff,
  SnapshotRecord,
  UrlEntity,
} from '../api/apiClient';

interface ReleasesPanelProps {
  apiOnline: boolean | null;
  busy: boolean;
  blocked?: boolean;
  error: string | null;
  project: Project | null;
  credentials: { apiKey: string; hmacSecret: string } | null;
  entities: UrlEntity[];
  activeEntityId: string | null;
  snapshots: SnapshotRecord[];
  activeLkgSnapshotId: string | null;
  lastPublish: PublishResponse | null;
  diff: SnapshotDiff | null;
  defaultHost: string;
  onRefreshHealth: () => void;
  onSelectEntity: (entityId: string) => void;
  onPublish: () => void;
  onRotateCredentials: () => void;
  onLoadDiff: (fromVersion: number, toVersion: number) => void;
  onRollback: (snapshotId: string) => void;
}

export function ReleasesPanel({
  apiOnline,
  busy,
  blocked,
  error,
  project,
  credentials,
  entities,
  activeEntityId,
  snapshots,
  activeLkgSnapshotId,
  lastPublish,
  diff,
  onRefreshHealth,
  onSelectEntity,
  onPublish,
  onRotateCredentials,
  onLoadDiff,
  onRollback,
}: ReleasesPanelProps) {
  const [fromVer, setFromVer] = useState<number>(1);
  const [toVer, setToVer] = useState<number>(1);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const apiBaseUrl =
    (import.meta as ImportMeta & { env?: Record<string, string | undefined> }).env
      ?.VITE_API_URL || 'http://127.0.0.1:8080';

  const handleCopy = (key: string, value: string) => {
    navigator.clipboard.writeText(value);
    setCopiedKey(key);
    window.setTimeout(() => {
      setCopiedKey((prev) => (prev === key ? null : prev));
    }, 1500);
  };

  useEffect(() => {
    if (diff) {
      setFromVer(diff.from_version);
      setToVer(diff.to_version);
    } else if (snapshots.length >= 2) {
      setFromVer(snapshots[1].version);
      setToVer(snapshots[0].version);
    }
  }, [diff, snapshots]);

  const changedLines = diff ? diff.lines.filter((l) => l.kind !== 'same') : [];

  return (
    <div className="flex h-full flex-col overflow-y-auto p-3 space-y-3 text-xs">
      {/* API Status + Primary Publish */}
      <div className="flex items-center justify-between gap-2 rounded-md border border-notion-border bg-notion-elevated px-2.5 py-2">
        <div className="flex items-center gap-2">
          <span
            className={`h-2 w-2 rounded-full ${
              apiOnline ? 'bg-notion-green' : 'bg-notion-red'
            }`}
          />
          <span className="font-medium text-notion-text">
            {apiOnline ? 'API Server Online' : 'API Server Offline'}
          </span>
          <button
            type="button"
            onClick={onRefreshHealth}
            title="Проверить соединение с api-server"
            className="rounded p-1 text-notion-secondary hover:bg-notion-hover hover:text-notion-text"
          >
            <RefreshCw className="h-3 w-3" />
          </button>
        </div>

        <button
          type="button"
          disabled={!apiOnline || busy || Boolean(blocked)}
          onClick={onPublish}
          title={
            blocked
              ? 'Публикация заблокирована Pre-publish Gate — исправьте ошибки валидации'
              : undefined
          }
          className="inline-flex items-center gap-1.5 rounded bg-notion-accent px-2.5 py-1 text-xs font-medium text-white hover:bg-notion-accent-hover disabled:cursor-not-allowed disabled:border disabled:border-notion-border-strong disabled:bg-notion-subtle disabled:text-notion-secondary disabled:opacity-100"
        >
          <Rocket className="h-3.5 w-3.5" />
          {busy ? 'Публикация...' : 'Опубликовать'}
        </button>
      </div>

      {!apiOnline && (
        <div className="rounded-md border border-notion-amber-border bg-notion-amber-bg p-2.5 text-[11px] text-notion-amber">
          Сервер <code className="font-mono">api-server</code> не отвечает на{' '}
          <code className="font-mono">127.0.0.1:8080</code>. Запустите{' '}
          <code className="font-mono">cargo run -p api-server</code>.
        </div>
      )}

      {/* Entity / Page selector */}
      {entities.length > 0 && (
        <label className="block space-y-1">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-notion-secondary">
            Страница (WP / URL)
          </span>
          <select
            value={activeEntityId ?? ''}
            onChange={(e) => {
              if (e.target.value) {
                onSelectEntity(e.target.value);
              }
            }}
            className="w-full rounded border border-notion-border-strong bg-notion-elevated px-2 py-1.5 font-mono text-[11px] text-notion-text focus:border-notion-accent focus:outline-none"
          >
            {entities.map((ent) => (
              <option key={ent.id} value={ent.id}>
                {ent.source_id} · {ent.canonical_url} [{ent.entity_type}]
              </option>
            ))}
          </select>
        </label>
      )}

      {error && (
        <div className="rounded-md border border-notion-red-border bg-notion-red-bg p-2.5 text-[11px] text-notion-red">
          Ошибка API: {error}
        </div>
      )}

      {/* Last Publish Outcome */}
      {lastPublish?.outcome === 'published' && (
        <div className="space-y-1 rounded-md border border-notion-green-border bg-notion-green-bg px-2.5 py-2 text-notion-green">
          <div className="flex items-center justify-between gap-2">
            <span className="flex items-center gap-1.5 font-medium">
              <CheckCircle2 className="h-3.5 w-3.5 text-notion-green" />
              Опубликовано v{lastPublish.snapshot.version} (LKG)
            </span>
            <span className="font-mono text-[10px] text-notion-green">
              sha256:{lastPublish.snapshot.sha256.slice(0, 8)}
            </span>
          </div>
          {lastPublish.webhook_delivery?.attempted && (
            <div
              className={`font-mono text-[10px] ${
                lastPublish.webhook_delivery.ok ? 'text-notion-green' : 'text-notion-amber'
              }`}
            >
              {lastPublish.webhook_delivery.ok
                ? `Webhook → WP OK (${lastPublish.webhook_delivery.status ?? 200})`
                : `Webhook ошибка: ${lastPublish.webhook_delivery.error ?? 'unknown'}`}
            </div>
          )}
        </div>
      )}

      {lastPublish?.outcome === 'blocked_keep_lkg' && (
        <div className="space-y-1.5 rounded-md border border-notion-red-border bg-notion-red-bg p-2.5 text-notion-red">
          <div className="flex items-center gap-1.5 font-semibold">
            <ShieldAlert className="h-4 w-4 text-notion-red" />
            Заблокировано Pre-publish Gate — сайт отдаёт LKG{' '}
            {lastPublish.active_lkg_version !== null
              ? `v${lastPublish.active_lkg_version}`
              : '—'}
          </div>
          <ul className="space-y-1 text-[11px]">
            {lastPublish.diagnostics.map((d, idx) => (
              <li key={`${d.code}-${idx}`} className="font-mono">
                [{d.code}] {d.message}
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Snapshots & LKG */}
      <section className="space-y-1.5">
        <div className="flex items-center justify-between">
          <h3 className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-notion-secondary">
            <History className="h-3.5 w-3.5" />
            Снапшоты и LKG ({snapshots.length})
          </h3>
        </div>

        {snapshots.length === 0 ? (
          <p className="rounded-md border border-dashed border-notion-border px-3 py-3 text-center text-[11px] text-notion-muted">
            Нажмите «Опубликовать», чтобы сохранить первый иммутабельный снапшот и LKG.
          </p>
        ) : (
          <ul className="divide-y divide-notion-border rounded-md border border-notion-border bg-notion-elevated">
            {snapshots.map((snap) => {
              const isLkg = snap.id === activeLkgSnapshotId;
              return (
                <li
                  key={snap.id}
                  className="flex items-center justify-between gap-2 px-2.5 py-1.5"
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="font-mono text-xs font-semibold text-notion-text">
                      v{snap.version}
                    </span>
                    {isLkg && (
                      <span className="rounded bg-notion-green-bg px-1.5 py-px text-[9px] font-semibold text-notion-green ring-1 ring-notion-green-border">
                        ACTIVE LKG
                      </span>
                    )}
                    <span
                      className={`rounded px-1 py-px font-mono text-[9px] uppercase ${
                        snap.gate_status === 'pass'
                          ? 'bg-notion-green-bg text-notion-green'
                          : 'bg-notion-amber-bg text-notion-amber'
                      }`}
                    >
                      {snap.gate_status}
                    </span>
                    <span className="truncate font-mono text-[10px] text-notion-muted">
                      {snap.sha256.slice(0, 8)}
                    </span>
                  </div>

                  {!isLkg && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => onRollback(snap.id)}
                      className="inline-flex shrink-0 items-center gap-1 rounded border border-notion-border-strong bg-notion-subtle px-2 py-0.5 text-[11px] text-notion-text hover:border-notion-purple-border hover:bg-notion-purple-bg disabled:opacity-40"
                    >
                      <RotateCcw className="h-3 w-3" />
                      Откатить
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* Diff Viewer */}
      {snapshots.length >= 2 && (
        <section className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <h3 className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-notion-secondary">
              <GitCompare className="h-3.5 w-3.5" />
              Diff версий
            </h3>
            <div className="flex items-center gap-1">
              <select
                value={fromVer}
                onChange={(e) => {
                  const nextFrom = Number(e.target.value);
                  setFromVer(nextFrom);
                  onLoadDiff(nextFrom, toVer);
                }}
                className="rounded border border-notion-border-strong bg-notion-subtle px-1.5 py-0.5 font-mono text-[11px] text-notion-text"
              >
                {snapshots.map((s) => (
                  <option key={`from-${s.id}`} value={s.version}>
                    v{s.version}
                  </option>
                ))}
              </select>
              <span className="text-notion-muted">→</span>
              <select
                value={toVer}
                onChange={(e) => {
                  const nextTo = Number(e.target.value);
                  setToVer(nextTo);
                  onLoadDiff(fromVer, nextTo);
                }}
                className="rounded border border-notion-border-strong bg-notion-subtle px-1.5 py-0.5 font-mono text-[11px] text-notion-text"
              >
                {snapshots.map((s) => (
                  <option key={`to-${s.id}`} value={s.version}>
                    v{s.version}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="max-h-52 overflow-y-auto rounded-md border border-notion-border bg-notion-bg p-2 font-mono text-[11px]">
            {changedLines.length === 0 ? (
              <span className="text-notion-muted">Нет отличий между версиями.</span>
            ) : (
              changedLines.map((line, idx) => (
                <div
                  key={idx}
                  className={`whitespace-pre-wrap break-all px-1 ${
                    line.kind === 'added'
                      ? 'bg-notion-green-bg text-notion-green'
                      : 'bg-notion-red-bg text-notion-red'
                  }`}
                >
                  {line.kind === 'added' ? '+ ' : '- '}
                  {line.text}
                </div>
              ))
            )}
          </div>
        </section>
      )}

      {/* Project & Connector Keys */}
      <details className="rounded-md border border-notion-border bg-notion-elevated px-2.5 py-2">
        <summary className="flex cursor-pointer items-center gap-1.5 text-[11px] font-medium text-notion-secondary select-none">
          <KeyRound className="h-3.5 w-3.5 text-notion-purple" />
          Проект и ключи коннектора
        </summary>

        <div className="mt-2.5 space-y-2.5 border-t border-notion-border pt-2.5 text-[11px]">
          <p className="text-[10px] text-notion-secondary">
            Для WordPress установите плагин из{' '}
            <code className="font-mono text-notion-secondary">connectors/wordpress/agency-schema-ops/</code>{' '}
            и вставьте ключи ниже.
          </p>
          {project ? (
            <div className="space-y-1.5 font-mono text-[10px] text-notion-secondary">
              {[
                { key: 'apiUrl', label: 'API URL', value: apiBaseUrl },
                { key: 'projectId', label: 'Project ID', value: project.id },
                { key: 'allowedHost', label: 'allowed_host', value: project.allowed_host },
              ].map((row) => (
                <div
                  key={row.key}
                  className="flex items-center justify-between gap-2 rounded border border-notion-border bg-notion-bg px-2 py-1"
                >
                  <div className="min-w-0 truncate">
                    <span className="text-notion-muted">{row.label}: </span>
                    <span className="text-notion-text">{row.value}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleCopy(row.key, row.value)}
                    title={`Скопировать ${row.label}`}
                    className="inline-flex shrink-0 items-center gap-1 rounded border border-notion-border-strong bg-notion-subtle px-1.5 py-0.5 text-[10px] text-notion-secondary hover:border-notion-purple-border hover:text-notion-text"
                  >
                    {copiedKey === row.key ? (
                      <>
                        <Check className="h-2.5 w-2.5 text-notion-green" />
                        <span className="text-notion-green">OK</span>
                      </>
                    ) : (
                      <Copy className="h-2.5 w-2.5" />
                    )}
                  </button>
                </div>
              ))}

              {credentials ? (
                <>
                  {[
                    { key: 'apiKey', label: 'API Key', value: credentials.apiKey },
                    { key: 'hmacSecret', label: 'HMAC Secret', value: credentials.hmacSecret },
                  ].map((row) => (
                    <div
                      key={row.key}
                      className="flex items-center justify-between gap-2 rounded border border-notion-green-border bg-notion-bg px-2 py-1"
                    >
                      <div className="min-w-0 truncate">
                        <span className="text-notion-muted">{row.label}: </span>
                        <span className="text-notion-green">{row.value}</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleCopy(row.key, row.value)}
                        title={`Скопировать ${row.label}`}
                        className="inline-flex shrink-0 items-center gap-1 rounded border border-notion-border-strong bg-notion-subtle px-1.5 py-0.5 text-[10px] text-notion-secondary hover:border-notion-purple-border hover:text-notion-text"
                      >
                        {copiedKey === row.key ? (
                          <>
                            <Check className="h-2.5 w-2.5 text-notion-green" />
                            <span className="text-notion-green">OK</span>
                          </>
                        ) : (
                          <Copy className="h-2.5 w-2.5" />
                        )}
                      </button>
                    </div>
                  ))}
                  <div className="pt-1">
                    <button
                      type="button"
                      disabled={!apiOnline || busy}
                      onClick={onRotateCredentials}
                      className="inline-flex items-center gap-1.5 rounded border border-notion-border-strong bg-notion-subtle px-2 py-1 font-sans text-[10px] text-notion-secondary hover:border-notion-amber-border hover:text-notion-amber disabled:opacity-40"
                    >
                      <RefreshCw className="h-3 w-3" />
                      Перевыпустить ключи
                    </button>
                  </div>
                </>
              ) : (
                <div className="space-y-1.5 rounded border border-notion-amber-border bg-notion-amber-bg p-2 font-sans text-[11px] text-notion-amber">
                  <div className="font-mono text-[10px] text-notion-amber">
                    API Key: sk_ops_•••••••••••••••• · HMAC Secret: whsec_••••••••••••••••
                  </div>
                  <p className="text-[10px] text-notion-amber">
                    Секретные ключи не хранятся в открытом виде после перезагрузки. Нажмите ниже,
                    чтобы выпустить новую пару ключей для подключения сайта.
                  </p>
                  <button
                    type="button"
                    disabled={!apiOnline || busy}
                    onClick={onRotateCredentials}
                    className="inline-flex items-center gap-1.5 rounded border border-notion-amber-border bg-notion-amber-bg px-2.5 py-1 text-[11px] font-medium text-notion-amber hover:opacity-85 disabled:opacity-40"
                  >
                    <RefreshCw className="h-3 w-3" />
                    Показать / перевыпустить ключи
                  </button>
                </div>
              )}
            </div>
          ) : (
            <p className="text-notion-muted">Проект создастся автоматически при первой публикации.</p>
          )}
        </div>
      </details>
    </div>
  );
}
