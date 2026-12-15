import {
  Activity,
  Container,
  Database,
  ExternalLink,
  Pause,
  Play,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import {
  clearDevTraces,
  getDevDb,
  getDevTraces,
  type DevDbOverview,
  type HttpTraceEntry,
} from '../api/apiClient';

interface DevModeDrawerProps {
  open: boolean;
  apiOnline: boolean | null;
  onClose: () => void;
}

type DrawerTab = 'traces' | 'db' | 'env';
type DbTableTab = 'projects' | 'templates' | 'entities' | 'snapshots' | 'discoveries';

export function DevModeDrawer({ open, apiOnline, onClose }: DevModeDrawerProps) {
  const [tab, setTab] = useState<DrawerTab>('traces');
  const [dbTable, setDbTable] = useState<DbTableTab>('snapshots');
  const [traces, setTraces] = useState<HttpTraceEntry[]>([]);
  const [db, setDb] = useState<DevDbOverview | null>(null);
  const [selectedTraceId, setSelectedTraceId] = useState<number | null>(null);
  const [paused, setPaused] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fetchTraces = useCallback(async () => {
    try {
      const res = await getDevTraces();
      setTraces(res.traces);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, []);

  const fetchDb = useCallback(async () => {
    try {
      const res = await getDevDb();
      setDb(res);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, []);

  useEffect(() => {
    if (!open || !apiOnline) return;
    if (tab === 'traces') {
      void fetchTraces();
      if (paused) return;
      const timer = window.setInterval(() => {
        void fetchTraces();
      }, 2000);
      return () => window.clearInterval(timer);
    }
    if (tab === 'db') {
      void fetchDb();
    }
  }, [open, apiOnline, tab, paused, fetchTraces, fetchDb]);

  if (!open) return null;

  const selectedTrace = traces.find((t) => t.id === selectedTraceId) ?? null;

  return (
    <section className="flex h-80 shrink-0 flex-col border-t border-slate-700 bg-slate-950 text-xs text-slate-200">
      {/* Top Toolbar */}
      <div className="flex items-center justify-between gap-3 border-b border-slate-800 bg-slate-900/90 px-3 py-1.5">
        <div className="flex items-center gap-2">
          <span className="rounded bg-amber-500/20 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-amber-300 ring-1 ring-amber-500/40">
            DEV MODE
          </span>

          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setTab('traces')}
              className={`inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] font-medium ${
                tab === 'traces'
                  ? 'bg-indigo-600/25 text-indigo-200 ring-1 ring-indigo-500/40'
                  : 'text-slate-400 hover:bg-slate-800 hover:text-slate-200'
              }`}
            >
              <Activity className="h-3.5 w-3.5" />
              Вызовы API ({traces.length})
            </button>
            <button
              type="button"
              onClick={() => setTab('db')}
              className={`inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] font-medium ${
                tab === 'db'
                  ? 'bg-indigo-600/25 text-indigo-200 ring-1 ring-indigo-500/40'
                  : 'text-slate-400 hover:bg-slate-800 hover:text-slate-200'
              }`}
            >
              <Database className="h-3.5 w-3.5" />
              База данных
              {db && (
                <span className="ml-1 rounded bg-emerald-500/15 px-1 font-mono text-[9px] text-emerald-300">
                  {db.storage_engine}
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={() => setTab('env')}
              className={`inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] font-medium ${
                tab === 'env'
                  ? 'bg-indigo-600/25 text-indigo-200 ring-1 ring-indigo-500/40'
                  : 'text-slate-400 hover:bg-slate-800 hover:text-slate-200'
              }`}
            >
              <Container className="h-3.5 w-3.5" />
              Docker &amp; Среда
            </button>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          {tab === 'traces' && (
            <>
              <button
                type="button"
                onClick={() => setPaused((p) => !p)}
                className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-800 px-2 py-0.5 text-[11px] text-slate-300 hover:bg-slate-700"
              >
                {paused ? <Play className="h-3 w-3" /> : <Pause className="h-3 w-3" />}
                {paused ? 'Пуск' : 'Пауза'}
              </button>
              <button
                type="button"
                onClick={() => void fetchTraces()}
                className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-800 px-2 py-0.5 text-[11px] text-slate-300 hover:bg-slate-700"
              >
                <RefreshCw className="h-3 w-3" />
                Обновить
              </button>
              <button
                type="button"
                onClick={async () => {
                  await clearDevTraces();
                  setTraces([]);
                  setSelectedTraceId(null);
                }}
                className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-800 px-2 py-0.5 text-[11px] text-rose-300 hover:bg-slate-700"
              >
                <Trash2 className="h-3 w-3" />
                Очистить
              </button>
            </>
          )}

          {tab === 'db' && (
            <button
              type="button"
              onClick={() => void fetchDb()}
              className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-800 px-2 py-0.5 text-[11px] text-slate-300 hover:bg-slate-700"
            >
              <RefreshCw className="h-3 w-3" />
              Обновить БД
            </button>
          )}

          <button
            type="button"
            onClick={onClose}
            title="Закрыть Dev Mode"
            className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-100"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {error && (
        <div className="border-b border-rose-500/30 bg-rose-500/10 px-3 py-1 font-mono text-[11px] text-rose-300">
          {error}
        </div>
      )}

      {/* Body */}
      <div className="min-h-0 flex-1 overflow-hidden">
        {tab === 'traces' && (
          <div className="grid h-full grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:divide-x divide-slate-800">
            <div className="overflow-y-auto">
              {traces.length === 0 ? (
                <div className="p-4 text-center text-slate-500">
                  Пока нет HTTP-вызовов. Опубликуйте схему или отправьте запрос из WordPress.
                </div>
              ) : (
                <table className="w-full text-left font-mono text-[11px]">
                  <thead className="sticky top-0 bg-slate-900 text-[10px] uppercase text-slate-400">
                    <tr>
                      <th className="px-2.5 py-1">Источник</th>
                      <th className="px-2 py-1">Запрос</th>
                      <th className="px-2 py-1">Статус</th>
                      <th className="px-2 py-1 text-right">Время</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70">
                    {traces.map((t) => {
                      const active = t.id === selectedTraceId;
                      const isWp = t.source === 'WP Connector';
                      const statusCls =
                        t.status >= 500
                          ? 'text-rose-300 bg-rose-500/15'
                          : t.status >= 400
                            ? 'text-amber-300 bg-amber-500/15'
                            : 'text-emerald-300 bg-emerald-500/15';
                      return (
                        <tr
                          key={t.id}
                          onClick={() => setSelectedTraceId(t.id)}
                          className={`cursor-pointer hover:bg-slate-900/70 ${
                            active ? 'bg-indigo-600/15' : ''
                          }`}
                        >
                          <td className="px-2.5 py-1.5 whitespace-nowrap">
                            <span
                              className={`rounded px-1.5 py-0.5 text-[9px] font-semibold ${
                                isWp
                                  ? 'bg-amber-500/20 text-amber-300'
                                  : 'bg-indigo-500/20 text-indigo-300'
                              }`}
                            >
                              {t.source}
                            </span>
                          </td>
                          <td className="px-2 py-1.5 max-w-[260px] truncate text-slate-200">
                            <span className="mr-1.5 text-slate-400">{t.method}</span>
                            {t.path}
                          </td>
                          <td className="px-2 py-1.5 whitespace-nowrap">
                            <span className={`rounded px-1.5 py-0.5 text-[10px] ${statusCls}`}>
                              {t.status}
                            </span>
                          </td>
                          <td className="px-2 py-1.5 text-right text-slate-400 whitespace-nowrap">
                            {t.duration_ms} ms
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </div>

            <div className="overflow-y-auto bg-slate-950 p-2.5 font-mono text-[11px]">
              {selectedTrace ? (
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center gap-2 text-[10px] text-slate-400">
                    <span>
                      #{selectedTrace.id} · {selectedTrace.timestamp}
                    </span>
                    {selectedTrace.host_header && (
                      <span className="rounded bg-slate-800 px-1.5 py-0.5 text-slate-300">
                        X-SchemaOps-Host: {selectedTrace.host_header}
                      </span>
                    )}
                  </div>
                  <div>
                    <div className="mb-0.5 text-[10px] uppercase text-slate-500">Request</div>
                    <pre className="max-h-24 overflow-auto rounded border border-slate-800 bg-slate-900/70 p-2 text-[10px] text-slate-200 whitespace-pre-wrap break-all">
                      {selectedTrace.request_preview || '(empty body)'}
                    </pre>
                  </div>
                  <div>
                    <div className="mb-0.5 text-[10px] uppercase text-slate-500">Response</div>
                    <pre className="max-h-28 overflow-auto rounded border border-slate-800 bg-slate-900/70 p-2 text-[10px] text-emerald-200 whitespace-pre-wrap break-all">
                      {selectedTrace.response_preview || '(empty body)'}
                    </pre>
                  </div>
                </div>
              ) : (
                <div className="flex h-full items-center justify-center text-slate-500">
                  Выберите вызов слева, чтобы увидеть Request / Response payload.
                </div>
              )}
            </div>
          </div>
        )}

        {tab === 'db' && (
          <div className="flex h-full flex-col">
            <div className="flex items-center gap-1 border-b border-slate-800 bg-slate-900/50 px-3 py-1">
              {(
                [
                  ['snapshots', `Snapshots (${db?.counts.snapshots ?? 0})`],
                  ['entities', `Entities (${db?.counts.entities ?? 0})`],
                  ['projects', `Projects (${db?.counts.projects ?? 0})`],
                  ['templates', `Templates (${db?.counts.templates ?? 0})`],
                  ['discoveries', `Discovery (${db?.counts.discoveries ?? 0})`],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setDbTable(key)}
                  className={`rounded px-2 py-0.5 text-[11px] font-mono ${
                    dbTable === key
                      ? 'bg-slate-800 text-slate-100 ring-1 ring-slate-700'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto p-2.5 font-mono text-[11px]">
              {!db ? (
                <div className="text-slate-500">Загрузка состояния БД...</div>
              ) : dbTable === 'projects' ? (
                <table className="w-full text-left">
                  <thead className="text-[10px] uppercase text-slate-500">
                    <tr>
                      <th className="py-1 pr-3">ID</th>
                      <th className="py-1 pr-3">Название</th>
                      <th className="py-1 pr-3">allowed_host</th>
                      <th className="py-1 pr-3">Connector</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/60">
                    {db.projects.map((p) => (
                      <tr key={p.id}>
                        <td className="py-1 pr-3 text-slate-400">{p.id}</td>
                        <td className="py-1 pr-3 text-slate-100">{p.name}</td>
                        <td className="py-1 pr-3 text-indigo-300">{p.allowed_host}</td>
                        <td className="py-1 pr-3 text-amber-300">{p.connector_type}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : dbTable === 'templates' ? (
                <table className="w-full text-left">
                  <thead className="text-[10px] uppercase text-slate-500">
                    <tr>
                      <th className="py-1 pr-3">Название</th>
                      <th className="py-1 pr-3">match_rules</th>
                      <th className="py-1 pr-3">Узлов</th>
                      <th className="py-1 pr-3">Версия</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/60">
                    {db.templates.map((t) => (
                      <tr key={t.id}>
                        <td className="py-1 pr-3 text-slate-100">{t.name}</td>
                        <td className="py-1 pr-3 text-indigo-300">
                          {JSON.stringify(t.match_rules)}
                        </td>
                        <td className="py-1 pr-3 text-slate-300">{t.graph_ir.nodes.length}</td>
                        <td className="py-1 pr-3 text-slate-400">v{t.version}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : dbTable === 'entities' ? (
                <table className="w-full text-left">
                  <thead className="text-[10px] uppercase text-slate-500">
                    <tr>
                      <th className="py-1 pr-3">source_id</th>
                      <th className="py-1 pr-3">type</th>
                      <th className="py-1 pr-3">canonical_url</th>
                      <th className="py-1 pr-3">locale</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/60">
                    {db.entities.map((e) => (
                      <tr key={e.id}>
                        <td className="py-1 pr-3 text-amber-300">{e.source_id}</td>
                        <td className="py-1 pr-3 text-indigo-300">{e.entity_type}</td>
                        <td className="py-1 pr-3 text-slate-200">{e.canonical_url}</td>
                        <td className="py-1 pr-3 text-slate-400">{e.locale}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : dbTable === 'snapshots' ? (
                <table className="w-full text-left">
                  <thead className="text-[10px] uppercase text-slate-500">
                    <tr>
                      <th className="py-1 pr-3">source_id</th>
                      <th className="py-1 pr-3">Версия</th>
                      <th className="py-1 pr-3">LKG</th>
                      <th className="py-1 pr-3">Gate</th>
                      <th className="py-1 pr-3">SHA-256</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/60">
                    {db.snapshots.map((s) => (
                      <tr key={s.id}>
                        <td className="py-1 pr-3 text-slate-100">{s.source_id}</td>
                        <td className="py-1 pr-3 text-slate-200">v{s.version}</td>
                        <td className="py-1 pr-3">
                          {s.is_lkg ? (
                            <span className="rounded bg-emerald-500/20 px-1.5 py-0.5 text-[9px] text-emerald-300">
                              ACTIVE LKG
                            </span>
                          ) : (
                            <span className="text-slate-600">—</span>
                          )}
                        </td>
                        <td className="py-1 pr-3 text-emerald-300">{s.gate_status}</td>
                        <td className="py-1 pr-3 text-slate-400">{s.sha256.slice(0, 12)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <div className="space-y-2">
                  {db.discoveries.length === 0 ? (
                    <div className="text-slate-500">
                      Discovery от WordPress ещё не поступал.
                    </div>
                  ) : (
                    db.discoveries.map((d) => (
                      <div
                        key={d.project_id}
                        className="rounded border border-slate-800 bg-slate-900/60 p-2"
                      >
                        <div className="mb-1 text-slate-200">
                          {d.discovery.site_url} · WP {d.discovery.wp_version} ({d.discovery.env_type})
                        </div>
                        <div className="text-[10px] text-slate-400">
                          Post Types: {d.discovery.post_types.map((pt) => pt.slug).join(', ')}
                        </div>
                        <div className="text-[10px] text-slate-400">
                          Fields ({d.discovery.fields.length}):{' '}
                          {d.discovery.fields.map((f) => f.key).join(', ')}
                        </div>
                      </div>
                    ))
                  )}
                </div>
              )}
            </div>
          </div>
        )}

        {tab === 'env' && (
          <div className="grid h-full grid-cols-1 gap-3 overflow-y-auto p-3 md:grid-cols-3">
            <div className="rounded-md border border-slate-800 bg-slate-900/60 p-3 space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-slate-100">WordPress Sandbox</span>
                <a
                  href="http://127.0.0.1:8090"
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-indigo-400 hover:underline"
                >
                  Открыть <ExternalLink className="h-3 w-3" />
                </a>
              </div>
              <p className="font-mono text-[10px] text-slate-400">
                Сайт: http://127.0.0.1:8090
                <br />
                Админка: http://127.0.0.1:8090/wp-admin
                <br />
                Логин / Пароль: admin / admin123
              </p>
            </div>

            <div className="rounded-md border border-slate-800 bg-slate-900/60 p-3 space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-slate-100">Adminer (UI для БД)</span>
                <a
                  href="http://127.0.0.1:8082"
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-indigo-400 hover:underline"
                >
                  Открыть <ExternalLink className="h-3 w-3" />
                </a>
              </div>
              <p className="font-mono text-[10px] text-slate-400">
                PostgreSQL: server=postgres, user=schemaops, pass=schemaops, db=schemaops (порт
                хоста 5433)
                <br />
                WP MariaDB: server=wp-db, user=wordpress, pass=wordpress, db=wordpress
              </p>
            </div>

            <div className="rounded-md border border-slate-800 bg-slate-900/60 p-3 space-y-1.5">
              <div className="font-semibold text-slate-100">API Server</div>
              <p className="font-mono text-[10px] text-slate-400">
                Host URL: http://127.0.0.1:8080
                <br />
                Из контейнера WP: http://host.docker.internal:8080
                <br />
                Traces: /api/v1/dev/traces · DB: /api/v1/dev/db
              </p>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
