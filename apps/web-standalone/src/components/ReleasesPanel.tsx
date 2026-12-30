import {
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Download,
  GitCompare,
  History,
  KeyRound,
  Lock,
  Rocket,
  RotateCcw,
  Save,
  Send,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  computeLineDiff,
  type EphemeralWpCredentials,
  type LocalSnapshotRecord,
  type SiteMode,
  type SnapshotDiff,
  type WpPushMode,
} from '../domain/localProject';
import { NotionSelect } from './NotionSelect';
import { OverlayScrollArea } from './OverlayScrollArea';

export interface WpPushFeedback {
  ok: boolean;
  message: string;
}

interface ReleasesPanelProps {
  projectId: string | null;
  projectHost: string;
  pageUrl: string;
  siteMode?: SiteMode;
  blocked: boolean;
  error: string | null;
  notice: string | null;
  snapshots: LocalSnapshotRecord[];
  activeLkgSnapshotId: string | null;
  diff: SnapshotDiff | null;
  codeFontSize?: number;
  wpCredentials: EphemeralWpCredentials | null;
  wpRemainingSeconds: number;
  wpPushing: boolean;
  wpFeedback: WpPushFeedback | null;
  onPublishLocal: () => void;
  onSaveProjectFile: () => void;
  onCopyScript: () => void;
  onDownloadHtml: () => void;
  onLoadDiff: (fromVersion: number, toVersion: number) => void;
  onRollback: (snapshotId: string) => void;
  onSaveWpSession: (creds: EphemeralWpCredentials) => void;
  onClearWpSession: () => void;
  onPushToWordPress: (creds: EphemeralWpCredentials) => void;
}

function formatCountdown(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function ReleasesPanel({
  projectId,
  projectHost,
  pageUrl,
  siteMode = 'cms',
  blocked,
  error,
  notice,
  snapshots,
  activeLkgSnapshotId,
  diff,
  codeFontSize = 12,
  wpCredentials,
  wpRemainingSeconds,
  wpPushing,
  wpFeedback,
  onPublishLocal,
  onSaveProjectFile,
  onCopyScript,
  onDownloadHtml,
  onLoadDiff,
  onRollback,
  onSaveWpSession,
  onClearWpSession,
  onPushToWordPress,
}: ReleasesPanelProps) {
  const [fromVer, setFromVer] = useState<number>(1);
  const [toVer, setToVer] = useState<number>(1);
  const latestSnapIdRef = useRef<string | null>(null);
  const [copiedScript, setCopiedScript] = useState(false);

  const [wpOpen, setWpOpen] = useState(false);
  const [wpMode, setWpMode] = useState<WpPushMode>('plugin');
  const [webhookUrl, setWebhookUrl] = useState('');
  const [hmacSecret, setHmacSecret] = useState('');
  const [sourceId, setSourceId] = useState('wp:post:1');

  const [siteUrl, setSiteUrl] = useState('');
  const [username, setUsername] = useState('');
  const [appPassword, setAppPassword] = useState('');
  const [postType, setPostType] = useState('pages');
  const [postId, setPostId] = useState('');

  useEffect(() => {
    if (snapshots.length < 2) {
      latestSnapIdRef.current = snapshots[0]?.id ?? null;
      return;
    }
    const latestId = snapshots[0].id;
    if (latestSnapIdRef.current !== latestId) {
      latestSnapIdRef.current = latestId;
      setFromVer(snapshots[1].version);
      setToVer(snapshots[0].version);
      return;
    }
    const versions = new Set(snapshots.map((s) => s.version));
    setFromVer((prev) => (versions.has(prev) ? prev : snapshots[1].version));
    setToVer((prev) => (versions.has(prev) ? prev : snapshots[0].version));
  }, [snapshots]);

  const liveDiff = useMemo<SnapshotDiff | null>(() => {
    if (snapshots.length < 2) return null;
    const fromSnap = snapshots.find((s) => s.version === fromVer) ?? snapshots[1];
    const toSnap = snapshots.find((s) => s.version === toVer) ?? snapshots[0];
    if (!fromSnap || !toSnap) return null;
    const fromText = JSON.stringify(fromSnap.compiled_jsonld, null, 2);
    const toText = JSON.stringify(toSnap.compiled_jsonld, null, 2);
    return {
      from_version: fromSnap.version,
      to_version: toSnap.version,
      lines: computeLineDiff(fromText, toText),
    };
  }, [snapshots, fromVer, toVer]);

  const effectiveDiff = liveDiff ?? diff;

  // Clear local input buffers whenever the ephemeral 15-min session expires or is wiped.
  useEffect(() => {
    if (!wpCredentials) {
      setHmacSecret('');
      setAppPassword('');
    }
  }, [wpCredentials]);

  const activeLkg =
    snapshots.find((s) => s.id === activeLkgSnapshotId) ?? snapshots[0] ?? null;
  const changedLines = effectiveDiff ? effectiveDiff.lines.filter((l) => l.kind !== 'same') : [];

  const buildCurrentCredentials = (): EphemeralWpCredentials => {
    if (wpMode === 'plugin') {
      return {
        mode: 'plugin',
        webhookUrl: webhookUrl.trim() || `https://${projectHost}/wp-json/schema-ops/v1/webhook`,
        hmacSecret: hmacSecret.trim(),
        sourceId: sourceId.trim() || 'wp:post:1',
      };
    }
    return {
      mode: 'rest',
      siteUrl: siteUrl.trim() || `https://${projectHost}`,
      username: username.trim(),
      appPassword: appPassword.trim(),
      postType: postType.trim() || 'pages',
      postId: postId.trim(),
    };
  };

  const handleWpPushClick = () => {
    const creds = buildCurrentCredentials();
    onSaveWpSession(creds);
    onPushToWordPress(creds);
  };

  const handleCopy = () => {
    onCopyScript();
    setCopiedScript(true);
    window.setTimeout(() => setCopiedScript(false), 1500);
  };

  return (
    <OverlayScrollArea
      className="h-full"
      contentClassName="flex flex-col space-y-3 p-3 text-xs"
    >
      {/* Local Release & Manual Export */}
      <div className="space-y-2 rounded-md border border-notion-border bg-notion-bg p-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-1.5">
            <span className="h-2 w-2 shrink-0 rounded-full bg-notion-green" />
            <span className="truncate font-medium text-notion-text">Локальные релизы</span>
          </div>
          {activeLkg && (
            <span className="shrink-0 whitespace-nowrap rounded bg-notion-purple-bg px-1.5 py-0.5 font-mono text-[0.625rem] font-medium text-notion-purple">
              LKG v{activeLkg.version}
            </span>
          )}
        </div>

        <button
          type="button"
          disabled={blocked}
          onClick={onPublishLocal}
          title={
            blocked
              ? 'Заблокировано Pre-publish Gate — исправьте ошибки валидации'
              : 'Сохранить новый локальный снимок LKG'
          }
          className="inline-flex w-full items-center justify-center gap-1.5 whitespace-nowrap rounded-[5px] bg-notion-accent px-3 py-1.5 text-xs font-medium text-white transition hover:bg-notion-accent-hover disabled:cursor-not-allowed disabled:border disabled:border-notion-border-strong disabled:bg-notion-subtle disabled:text-notion-secondary disabled:opacity-100"
        >
          <Rocket className="h-3.5 w-3.5 shrink-0" />
          Сохранить релиз
        </button>

        <div className="grid grid-cols-3 gap-1.5">
          <button
            type="button"
            onClick={onSaveProjectFile}
            title="Сохранить проект в файл .schemaops.json"
            className="inline-flex items-center justify-center gap-1 whitespace-nowrap rounded-[4px] border border-notion-border bg-notion-subtle px-1.5 py-1 text-[0.6875rem] font-medium text-notion-text transition hover:bg-notion-hover"
          >
            <Save className="h-3 w-3 shrink-0 text-notion-secondary" />
            Файл
          </button>
          <button
            type="button"
            disabled={blocked}
            onClick={handleCopy}
            title="Скопировать <script> в буфер"
            className="inline-flex items-center justify-center gap-1 whitespace-nowrap rounded-[4px] border border-notion-border bg-notion-subtle px-1.5 py-1 text-[0.6875rem] font-medium text-notion-text transition hover:bg-notion-hover disabled:opacity-50"
          >
            {copiedScript ? (
              <Check className="h-3 w-3 shrink-0 text-notion-green" />
            ) : (
              <Copy className="h-3 w-3 shrink-0 text-notion-secondary" />
            )}
            {copiedScript ? 'Готово' : 'Copy'}
          </button>
          <button
            type="button"
            disabled={blocked}
            onClick={onDownloadHtml}
            title="Скачать готовый .html сниппет"
            className="inline-flex items-center justify-center gap-1 whitespace-nowrap rounded-[4px] border border-notion-border bg-notion-subtle px-1.5 py-1 text-[0.6875rem] font-medium text-notion-text transition hover:bg-notion-hover disabled:opacity-50"
          >
            <Download className="h-3 w-3 shrink-0 text-notion-secondary" />
            .html
          </button>
        </div>

        <p className="text-[0.65625rem] leading-snug text-notion-muted">
          Хранится в этом браузере; чтобы не потерять историю, сохраняйте проект в{' '}
          <code className="font-mono text-notion-secondary">.schemaops.json</code>.
        </p>
      </div>

      {error && (
        <div className="flex items-start gap-2 rounded-md border border-notion-red-border bg-notion-red-bg px-2.5 py-2 text-notion-red">
          <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {notice && !error && (
        <div className="flex items-center gap-1.5 rounded-md border border-notion-green-border bg-notion-green-bg px-2.5 py-1.5 text-notion-green">
          <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      {/* Optional Dual WordPress Direct Push (CMS mode only, 15-min ephemeral memory session) */}
      {siteMode !== 'static' && (
      <div className="rounded-md border border-notion-border bg-notion-bg">
        <button
          type="button"
          onClick={() => setWpOpen((v) => !v)}
          className="flex w-full items-center justify-between gap-2 px-2.5 py-2 text-left hover:bg-notion-hover"
        >
          <span className="flex items-center gap-1.5 font-medium text-notion-text">
            <KeyRound className="h-3.5 w-3.5 text-notion-purple" />
            Push в WordPress (опционально)
          </span>
          {wpCredentials ? (
            <span className="inline-flex items-center gap-1 rounded bg-notion-amber-bg px-1.5 py-0.5 font-mono text-[0.625rem] font-medium text-notion-amber">
              <Clock className="h-3 w-3" />
              {formatCountdown(wpRemainingSeconds)}
            </span>
          ) : (
            <span className="text-[0.625rem] text-notion-muted">
              {wpOpen ? 'Скрыть' : 'Открыть'}
            </span>
          )}
        </button>

        {wpOpen && (
          <div className="space-y-2.5 border-t border-notion-border p-2.5">
            <div className="flex items-start gap-1.5 rounded-[5px] border border-notion-amber-border bg-notion-amber-bg px-2 py-1.5 text-[0.65625rem] leading-snug text-notion-amber">
              <Lock className="mt-0.5 h-3 w-3 shrink-0" />
              <span>
                Данные доступа живут <strong>только в памяти вкладки до 15 минут</strong> и не
                сохраняются в браузере или в <code>.schemaops.json</code>.
              </span>
            </div>

            {wpCredentials && (
              <div className="flex items-center justify-between rounded-[4px] border border-notion-border bg-notion-subtle px-2 py-1 text-[0.65625rem]">
                <span className="font-mono text-notion-text">
                  Сессия ({wpCredentials.mode === 'plugin' ? 'Плагин' : 'REST API'}):{' '}
                  {formatCountdown(wpRemainingSeconds)}
                </span>
                <button
                  type="button"
                  onClick={onClearWpSession}
                  className="inline-flex items-center gap-1 text-notion-red hover:underline"
                >
                  <Trash2 className="h-3 w-3" />
                  Очистить
                </button>
              </div>
            )}

            <div className="grid grid-cols-2 gap-1 rounded-[5px] border border-notion-border bg-notion-subtle p-0.5">
              <button
                type="button"
                onClick={() => setWpMode('plugin')}
                className={`rounded-[4px] px-2 py-1 text-[0.6875rem] font-medium transition ${
                  wpMode === 'plugin'
                    ? 'bg-notion-elevated text-notion-text shadow-xs'
                    : 'text-notion-secondary hover:text-notion-text'
                }`}
              >
                Через плагин (HMAC)
              </button>
              <button
                type="button"
                onClick={() => setWpMode('rest')}
                className={`rounded-[4px] px-2 py-1 text-[0.6875rem] font-medium transition ${
                  wpMode === 'rest'
                    ? 'bg-notion-elevated text-notion-text shadow-xs'
                    : 'text-notion-secondary hover:text-notion-text'
                }`}
              >
                Без плагина (REST)
              </button>
            </div>

            {wpMode === 'plugin' ? (
              <div className="space-y-1.5">
                <label className="block">
                  <span className="mb-0.5 block text-[0.625rem] text-notion-secondary">Webhook URL</span>
                  <input
                    type="url"
                    autoComplete="off"
                    value={webhookUrl}
                    onChange={(e) => setWebhookUrl(e.target.value)}
                    placeholder={`https://${projectHost}/wp-json/schema-ops/v1/webhook`}
                    className="w-full rounded-[4px] border border-notion-border bg-notion-bg px-2 py-1 font-mono text-[0.6875rem] text-notion-text placeholder:text-notion-muted focus:border-notion-accent focus:outline-none"
                  />
                </label>
                <label className="block">
                  <span className="mb-0.5 block text-[0.625rem] text-notion-secondary">HMAC Secret</span>
                  <input
                    type="password"
                    autoComplete="new-password"
                    value={hmacSecret}
                    onChange={(e) => setHmacSecret(e.target.value)}
                    placeholder="Введите секрет из настроек плагина"
                    className="w-full rounded-[4px] border border-notion-border bg-notion-bg px-2 py-1 font-mono text-[0.6875rem] text-notion-text placeholder:text-notion-muted focus:border-notion-accent focus:outline-none"
                  />
                </label>
                <label className="block">
                  <span className="mb-0.5 block text-[0.625rem] text-notion-secondary">
                    Source ID (например wp:post:42 или wp:front_page)
                  </span>
                  <input
                    type="text"
                    value={sourceId}
                    onChange={(e) => setSourceId(e.target.value)}
                    placeholder="wp:post:1"
                    className="w-full rounded-[4px] border border-notion-border bg-notion-bg px-2 py-1 font-mono text-[0.6875rem] text-notion-text focus:border-notion-accent focus:outline-none"
                  />
                </label>
              </div>
            ) : (
              <div className="space-y-1.5">
                <p className="text-[0.625rem] leading-snug text-notion-muted">
                  Вставляет/обновляет блок <code>&lt;!-- agency-schema-ops:start/end --&gt;</code> в
                  контенте записи через стандартный WP REST API (нужен CORS и HTTPS для Application
                  Password).
                </p>
                <label className="block">
                  <span className="mb-0.5 block text-[0.625rem] text-notion-secondary">Site URL</span>
                  <input
                    type="url"
                    autoComplete="off"
                    value={siteUrl}
                    onChange={(e) => setSiteUrl(e.target.value)}
                    placeholder={`https://${projectHost}`}
                    className="w-full rounded-[4px] border border-notion-border bg-notion-bg px-2 py-1 font-mono text-[0.6875rem] text-notion-text placeholder:text-notion-muted focus:border-notion-accent focus:outline-none"
                  />
                </label>
                <div className="grid grid-cols-2 gap-1.5">
                  <label className="block">
                    <span className="mb-0.5 block text-[0.625rem] text-notion-secondary">Логин WP</span>
                    <input
                      type="text"
                      autoComplete="off"
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      placeholder="admin"
                      className="w-full rounded-[4px] border border-notion-border bg-notion-bg px-2 py-1 font-mono text-[0.6875rem] text-notion-text focus:border-notion-accent focus:outline-none"
                    />
                  </label>
                  <label className="block">
                    <span className="mb-0.5 block text-[0.625rem] text-notion-secondary">
                      Application Password
                    </span>
                    <input
                      type="password"
                      autoComplete="new-password"
                      value={appPassword}
                      onChange={(e) => setAppPassword(e.target.value)}
                      placeholder="xxxx xxxx ..."
                      className="w-full rounded-[4px] border border-notion-border bg-notion-bg px-2 py-1 font-mono text-[0.6875rem] text-notion-text focus:border-notion-accent focus:outline-none"
                    />
                  </label>
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  <label className="block">
                    <span className="mb-0.5 block text-[0.625rem] text-notion-secondary">Тип (REST)</span>
                    <input
                      type="text"
                      value={postType}
                      onChange={(e) => setPostType(e.target.value)}
                      placeholder="pages / posts"
                      className="w-full rounded-[4px] border border-notion-border bg-notion-bg px-2 py-1 font-mono text-[0.6875rem] text-notion-text focus:border-notion-accent focus:outline-none"
                    />
                  </label>
                  <label className="block">
                    <span className="mb-0.5 block text-[0.625rem] text-notion-secondary">ID записи</span>
                    <input
                      type="text"
                      value={postId}
                      onChange={(e) => setPostId(e.target.value)}
                      placeholder="42"
                      className="w-full rounded-[4px] border border-notion-border bg-notion-bg px-2 py-1 font-mono text-[0.6875rem] text-notion-text focus:border-notion-accent focus:outline-none"
                    />
                  </label>
                </div>
              </div>
            )}

            <button
              type="button"
              disabled={!projectId || !activeLkg || wpPushing}
              onClick={handleWpPushClick}
              title={
                !activeLkg
                  ? 'Сначала нажмите «Сохранить релиз», чтобы зафиксировать LKG-снимок'
                  : `Отправить LKG v${activeLkg.version} для ${pageUrl}`
              }
              className="inline-flex w-full items-center justify-center gap-1.5 rounded-[5px] bg-notion-accent px-3 py-1.5 text-xs font-medium text-white hover:bg-notion-accent-hover disabled:cursor-not-allowed disabled:border disabled:border-notion-border-strong disabled:bg-notion-subtle disabled:text-notion-secondary disabled:opacity-100"
            >
              <Send className="h-3.5 w-3.5" />
              {wpPushing
                ? 'Отправка...'
                : activeLkg
                  ? `Отправить LKG v${activeLkg.version} в WP`
                  : 'Сначала сохраните релиз'}
            </button>

            {wpFeedback && (
              <div
                className={`rounded-[4px] border px-2 py-1.5 text-[0.6875rem] leading-snug ${
                  wpFeedback.ok
                    ? 'border-notion-green-border bg-notion-green-bg text-notion-green'
                    : 'border-notion-red-border bg-notion-red-bg text-notion-red'
                }`}
              >
                {wpFeedback.message}
              </div>
            )}
          </div>
        )}
      </div>
      )}

      {/* Snapshot History & 1-Click Rollback */}
      <div className="space-y-1.5">
        <div className="flex items-center gap-1.5 text-[0.6875rem] font-semibold uppercase tracking-wide text-notion-secondary">
          <History className="h-3.5 w-3.5" />
          История релизов ({snapshots.length})
        </div>

        {snapshots.length === 0 ? (
          <p className="rounded-md border border-dashed border-notion-border px-3 py-3 text-center text-[0.6875rem] text-notion-muted">
            Пока нет сохранённых релизов. Нажмите «Сохранить релиз», чтобы создать первую версию LKG.
          </p>
        ) : (
          <ul className="space-y-1.5">
            {snapshots.map((snap) => {
              const isLkg = snap.id === activeLkgSnapshotId;
              return (
                <li
                  key={snap.id}
                  className={`flex items-center justify-between gap-2 rounded-md border px-2.5 py-2 ${
                    isLkg
                      ? 'border-notion-purple-border bg-notion-purple-bg/60'
                      : 'border-notion-border bg-notion-bg'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="font-mono font-semibold text-notion-text">
                        v{snap.version}
                      </span>
                      {isLkg && (
                        <span className="rounded bg-notion-purple-bg px-1 py-px text-[0.5625rem] font-semibold text-notion-purple">
                          LKG
                        </span>
                      )}
                      <span
                        className={`rounded px-1 py-px font-mono text-[0.5625rem] uppercase ${
                          snap.gate_status === 'pass'
                            ? 'bg-notion-green-bg text-notion-green'
                            : 'bg-notion-amber-bg text-notion-amber'
                        }`}
                      >
                        {snap.gate_status}
                      </span>
                    </div>
                    <div className="truncate font-mono text-[0.625rem] text-notion-muted">
                      {snap.sha256.slice(0, 12)} · {new Date(snap.created_at).toLocaleTimeString()}
                    </div>
                  </div>
                  {!isLkg && (
                    <button
                      type="button"
                      onClick={() => onRollback(snap.id)}
                      className="inline-flex shrink-0 items-center gap-1 rounded-[4px] border border-notion-border bg-notion-subtle px-2 py-1 text-[0.65625rem] font-medium text-notion-text hover:bg-notion-hover"
                    >
                      <RotateCcw className="h-3 w-3" />
                      Откат
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {/* Diff Viewer */}
      {snapshots.length >= 2 && (
        <div className="space-y-1.5 border-t border-notion-border pt-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="flex items-center gap-1.5 text-[0.6875rem] font-semibold uppercase tracking-wide text-notion-secondary">
              <GitCompare className="h-3.5 w-3.5" />
              Сравнение версий
            </span>
            <div className="flex items-center gap-1">
              <NotionSelect
                size="sm"
                align="right"
                menuMinWidth={88}
                value={String(fromVer)}
                buttonClassName="font-mono text-[0.625rem] bg-notion-bg border-notion-border"
                options={snapshots.map((s) => ({
                  value: String(s.version),
                  label: `v${s.version}`,
                }))}
                onChange={(nextVal) => {
                  const v = Number(nextVal);
                  setFromVer(v);
                  onLoadDiff(v, toVer);
                }}
              />
              <span className="text-notion-muted">→</span>
              <NotionSelect
                size="sm"
                align="right"
                menuMinWidth={88}
                value={String(toVer)}
                buttonClassName="font-mono text-[0.625rem] bg-notion-bg border-notion-border"
                options={snapshots.map((s) => ({
                  value: String(s.version),
                  label: `v${s.version}`,
                }))}
                onChange={(nextVal) => {
                  const v = Number(nextVal);
                  setToVer(v);
                  onLoadDiff(fromVer, v);
                }}
              />
            </div>
          </div>

          {effectiveDiff && (
            <div
              style={{ fontSize: `${codeFontSize}px` }}
              className="max-h-48 overflow-auto rounded-md border border-notion-border bg-notion-bg font-mono leading-relaxed"
            >
              {effectiveDiff.from_version === effectiveDiff.to_version ? (
                <div className="px-2.5 py-2 text-notion-muted">
                  Выберите две разные версии для сравнения.
                </div>
              ) : changedLines.length === 0 ? (
                <div className="px-2.5 py-2 text-notion-muted">Изменений в JSON-LD нет.</div>
              ) : (
                changedLines.map((line, idx) => (
                  <div
                    key={idx}
                    className={`whitespace-pre px-2 py-0.5 ${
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
          )}
        </div>
      )}
    </OverlayScrollArea>
  );
}
