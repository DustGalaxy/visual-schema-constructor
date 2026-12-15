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
      <div className="flex items-center justify-between gap-2 rounded-md border border-slate-800 bg-slate-900/70 px-2.5 py-2">
        <div className="flex items-center gap-2">
          <span
            className={`h-2 w-2 rounded-full ${
              apiOnline ? 'bg-emerald-400' : 'bg-rose-400'
            }`}
          />
          <span className="font-medium text-slate-200">
            {apiOnline ? 'API Server Online' : 'API Server Offline'}
          </span>
          <button
            type="button"
            onClick={onRefreshHealth}
            title="Проверить соединение с api-server"
            className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-100"
          >
            <RefreshCw className="h-3 w-3" />
          </button>
        </div>

        <button
          type="button"
          disabled={!apiOnline || busy}
          onClick={onPublish}
          className="inline-flex items-center gap-1.5 rounded bg-emerald-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-emerald-500 disabled:cursor-not-allowed disabled:opacity-40"
        >
          <Rocket className="h-3.5 w-3.5" />
          {busy ? 'Публикация...' : 'Опубликовать'}
        </button>
      </div>

      {!apiOnline && (
        <div className="rounded-md border border-amber-500/30 bg-amber-500/10 p-2.5 text-[11px] text-amber-200">
          Сервер <code className="font-mono">api-server</code> не отвечает на{' '}
          <code className="font-mono">127.0.0.1:8080</code>. Запустите{' '}
          <code className="font-mono">cargo run -p api-server</code>.
        </div>
      )}

      {/* Entity / Page selector */}
      {entities.length > 0 && (
        <label className="block space-y-1">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
            Страница (WP / URL)
          </span>
          <select
            value={activeEntityId ?? ''}
            onChange={(e) => {
              if (e.target.value) {
                onSelectEntity(e.target.value);
              }
            }}
            className="w-full rounded border border-slate-700 bg-slate-900 px-2 py-1.5 font-mono text-[11px] text-slate-100 focus:border-indigo-500 focus:outline-none"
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
        <div className="rounded-md border border-rose-500/30 bg-rose-500/15 p-2.5 text-[11px] text-rose-200">
          Ошибка API: {error}
        </div>
      )}

      {/* Last Publish Outcome */}
      {lastPublish?.outcome === 'published' && (
        <div className="space-y-1 rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-2 text-emerald-200">
          <div className="flex items-center justify-between gap-2">
            <span className="flex items-center gap-1.5 font-medium">
              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
              Опубликовано v{lastPublish.snapshot.version} (LKG)
            </span>
            <span className="font-mono text-[10px] text-emerald-300/80">
              sha256:{lastPublish.snapshot.sha256.slice(0, 8)}
            </span>
          </div>
          {lastPublish.webhook_delivery?.attempted && (
            <div
              className={`font-mono text-[10px] ${
                lastPublish.webhook_delivery.ok ? 'text-emerald-300' : 'text-amber-300'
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
        <div className="space-y-1.5 rounded-md border border-rose-500/40 bg-rose-500/15 p-2.5 text-rose-200">
          <div className="flex items-center gap-1.5 font-semibold">
            <ShieldAlert className="h-4 w-4 text-rose-400" />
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
          <h3 className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            <History className="h-3.5 w-3.5" />
            Снапшоты и LKG ({snapshots.length})
          </h3>
        </div>

        {snapshots.length === 0 ? (
          <p className="rounded-md border border-dashed border-slate-800 px-3 py-3 text-center text-[11px] text-slate-500">
            Нажмите «Опубликовать», чтобы сохранить первый иммутабельный снапшот и LKG.
          </p>
        ) : (
          <ul className="divide-y divide-slate-800/70 rounded-md border border-slate-800 bg-slate-900/50">
            {snapshots.map((snap) => {
              const isLkg = snap.id === activeLkgSnapshotId;
              return (
                <li
                  key={snap.id}
                  className="flex items-center justify-between gap-2 px-2.5 py-1.5"
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="font-mono text-xs font-semibold text-slate-100">
                      v{snap.version}
                    </span>
                    {isLkg && (
                      <span className="rounded bg-emerald-500/20 px-1.5 py-px text-[9px] font-semibold text-emerald-300 ring-1 ring-emerald-500/40">
                        ACTIVE LKG
                      </span>
                    )}
                    <span
                      className={`rounded px-1 py-px font-mono text-[9px] uppercase ${
                        snap.gate_status === 'pass'
                          ? 'bg-emerald-500/15 text-emerald-300'
                          : 'bg-amber-500/15 text-amber-300'
                      }`}
                    >
                      {snap.gate_status}
                    </span>
                    <span className="truncate font-mono text-[10px] text-slate-500">
                      {snap.sha256.slice(0, 8)}
                    </span>
                  </div>

                  {!isLkg && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => onRollback(snap.id)}
                      className="inline-flex shrink-0 items-center gap-1 rounded border border-slate-700 bg-slate-800 px-2 py-0.5 text-[11px] text-slate-200 hover:border-indigo-500/60 hover:bg-indigo-600/20 disabled:opacity-40"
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
            <h3 className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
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
                className="rounded border border-slate-700 bg-slate-800 px-1.5 py-0.5 font-mono text-[11px] text-slate-100"
              >
                {snapshots.map((s) => (
                  <option key={`from-${s.id}`} value={s.version}>
                    v{s.version}
                  </option>
                ))}
              </select>
              <span className="text-slate-500">→</span>
              <select
                value={toVer}
                onChange={(e) => {
                  const nextTo = Number(e.target.value);
                  setToVer(nextTo);
                  onLoadDiff(fromVer, nextTo);
                }}
                className="rounded border border-slate-700 bg-slate-800 px-1.5 py-0.5 font-mono text-[11px] text-slate-100"
              >
                {snapshots.map((s) => (
                  <option key={`to-${s.id}`} value={s.version}>
                    v{s.version}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="max-h-52 overflow-y-auto rounded-md border border-slate-800 bg-slate-950 p-2 font-mono text-[11px]">
            {changedLines.length === 0 ? (
              <span className="text-slate-500">Нет отличий между версиями.</span>
            ) : (
              changedLines.map((line, idx) => (
                <div
                  key={idx}
                  className={`whitespace-pre-wrap break-all px-1 ${
                    line.kind === 'added'
                      ? 'bg-emerald-500/10 text-emerald-300'
                      : 'bg-rose-500/10 text-rose-300'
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
      <details className="rounded-md border border-slate-800 bg-slate-900/40 px-2.5 py-2">
        <summary className="flex cursor-pointer items-center gap-1.5 text-[11px] font-medium text-slate-300 select-none">
          <KeyRound className="h-3.5 w-3.5 text-indigo-400" />
          Проект и ключи коннектора
        </summary>

        <div className="mt-2.5 space-y-2.5 border-t border-slate-800 pt-2.5 text-[11px]">
          <p className="text-[10px] text-slate-400">
            Для WordPress установите плагин из{' '}
            <code className="font-mono text-slate-300">connectors/wordpress/agency-schema-ops/</code>{' '}
            и вставьте ключи ниже.
          </p>
          {project ? (
            <div className="space-y-1.5 font-mono text-[10px] text-slate-300">
              {[
                { key: 'apiUrl', label: 'API URL', value: apiBaseUrl },
                { key: 'projectId', label: 'Project ID', value: project.id },
                { key: 'allowedHost', label: 'allowed_host', value: project.allowed_host },
              ].map((row) => (
                <div
                  key={row.key}
                  className="flex items-center justify-between gap-2 rounded border border-slate-800/80 bg-slate-950/70 px-2 py-1"
                >
                  <div className="min-w-0 truncate">
                    <span className="text-slate-500">{row.label}: </span>
                    <span className="text-slate-200">{row.value}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleCopy(row.key, row.value)}
                    title={`Скопировать ${row.label}`}
                    className="inline-flex shrink-0 items-center gap-1 rounded border border-slate-700 bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-300 hover:border-indigo-500/60 hover:text-white"
                  >
                    {copiedKey === row.key ? (
                      <>
                        <Check className="h-2.5 w-2.5 text-emerald-400" />
                        <span className="text-emerald-300">OK</span>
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
                      className="flex items-center justify-between gap-2 rounded border border-emerald-500/30 bg-slate-950/70 px-2 py-1"
                    >
                      <div className="min-w-0 truncate">
                        <span className="text-slate-500">{row.label}: </span>
                        <span className="text-emerald-300">{row.value}</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleCopy(row.key, row.value)}
                        title={`Скопировать ${row.label}`}
                        className="inline-flex shrink-0 items-center gap-1 rounded border border-slate-700 bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-300 hover:border-indigo-500/60 hover:text-white"
                      >
                        {copiedKey === row.key ? (
                          <>
                            <Check className="h-2.5 w-2.5 text-emerald-400" />
                            <span className="text-emerald-300">OK</span>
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
                      className="inline-flex items-center gap-1.5 rounded border border-slate-700 bg-slate-800 px-2 py-1 font-sans text-[10px] text-slate-300 hover:border-amber-500/50 hover:text-amber-200 disabled:opacity-40"
                    >
                      <RefreshCw className="h-3 w-3" />
                      Перевыпустить ключи
                    </button>
                  </div>
                </>
              ) : (
                <div className="space-y-1.5 rounded border border-amber-500/30 bg-amber-500/10 p-2 font-sans text-[11px] text-amber-200">
                  <div className="font-mono text-[10px] text-amber-300/90">
                    API Key: sk_ops_•••••••••••••••• · HMAC Secret: whsec_••••••••••••••••
                  </div>
                  <p className="text-[10px] text-amber-200/80">
                    Секретные ключи не хранятся в открытом виде после перезагрузки. Нажмите ниже,
                    чтобы выпустить новую пару ключей для подключения сайта.
                  </p>
                  <button
                    type="button"
                    disabled={!apiOnline || busy}
                    onClick={onRotateCredentials}
                    className="inline-flex items-center gap-1.5 rounded bg-amber-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-amber-500 disabled:opacity-40"
                  >
                    <RefreshCw className="h-3 w-3" />
                    Показать / перевыпустить ключи
                  </button>
                </div>
              )}
            </div>
          ) : (
            <p className="text-slate-500">Проект создастся автоматически при первой публикации.</p>
          )}
        </div>
      </details>
    </div>
  );
}
