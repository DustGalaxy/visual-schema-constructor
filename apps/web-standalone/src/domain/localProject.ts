import { replaceHostDeep } from './presets';
import type {
  BlueprintPreset,
  Diagnostic,
  GateStatus,
  GraphDocument,
  TemplateEntry,
} from './types';

export interface DiffLine {
  kind: 'same' | 'added' | 'removed';
  text: string;
}

export interface SnapshotDiff {
  from_version: number;
  to_version: number;
  lines: DiffLine[];
}

export interface SnapshotWorkspaceState {
  allowed_host: string;
  page_url: string;
  globalDoc: GraphDocument;
  templates: TemplateEntry[];
  activeTemplateId: string;
  overrideDoc: GraphDocument;
  variables: Record<string, unknown>;
  isPaginated: boolean;
  previousPrice: number | null;
}

export interface LocalSnapshotRecord {
  id: string;
  version: number;
  compiled_jsonld: Record<string, unknown>;
  rendered_script: string;
  sha256: string;
  gate_status: GateStatus;
  gate_report: Diagnostic[];
  created_at: string;
  workspace?: SnapshotWorkspaceState;
}

export type SiteMode = 'static' | 'cms';

export interface LocalProjectRecord {
  id: string;
  name: string;
  allowed_host: string;
  siteMode: SiteMode;
  page_url: string;
  globalDoc: GraphDocument;
  templates: TemplateEntry[];
  activeTemplateId: string;
  overrideDoc: GraphDocument;
  variables: Record<string, unknown>;
  isPaginated: boolean;
  previousPrice: number | null;
  snapshots: LocalSnapshotRecord[];
  activeLkgSnapshotId: string | null;
  created_at: string;
  updated_at: string;
}

export interface PortableProjectFile {
  format: 'agency-schema-ops-project';
  format_version: 1;
  exported_at: string;
  project: LocalProjectRecord;
}

export function generateLocalId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 10);
  return `${prefix}_${Date.now().toString(36)}_${rand}`;
}

export function createLocalProjectFromBlueprint(input: {
  name: string;
  allowedHost: string;
  siteMode?: SiteMode;
  blueprint: BlueprintPreset | null;
}): LocalProjectRecord {
  const now = new Date().toISOString();
  const targetHost = input.allowedHost.trim() || 'example.com';
  const bp = input.blueprint;
  const siteMode: SiteMode = input.siteMode ?? (bp ? 'cms' : 'static');

  const globalDoc: GraphDocument = bp
    ? replaceHostDeep(bp.global, bp.baseHost, targetHost)
    : { ir_version: 1, nodes: [] };

  const rawTemplates: TemplateEntry[] = bp
    ? bp.templates && bp.templates.length > 0
      ? bp.templates
      : [
          {
            id: `tpl_${bp.id}`,
            name: bp.name,
            matchRule: siteMode === 'static' ? '/' : 'post_type = page',
            doc: bp.template,
          },
        ]
    : [
        {
          id: generateLocalId('tpl'),
          name: siteMode === 'static' ? 'Главная страница' : 'Основной шаблон',
          matchRule: siteMode === 'static' ? '/' : 'post_type = page',
          doc: { ir_version: 1, nodes: [] },
        },
      ];

  const templates: TemplateEntry[] = bp
    ? replaceHostDeep(rawTemplates, bp.baseHost, targetHost)
    : rawTemplates;

  const overrideDoc: GraphDocument = bp
    ? replaceHostDeep(bp.overrideDoc, bp.baseHost, targetHost)
    : { ir_version: 1, nodes: [] };

  const variables: Record<string, unknown> = bp
    ? {
        ...replaceHostDeep(bp.variables, bp.baseHost, targetHost),
        'site.url': `https://${targetHost}`,
      }
    : siteMode === 'static'
      ? {
          'site.url': '',
          'page.url': '',
          'global.brand_name': '',
          'global.phone': '',
          'global.email': '',
        }
      : {
          'site.url': '',
          'page.url': '',
          'global.brand_name': '',
          'global.phone': '',
          'global.email': '',
          'wp.post_title': '',
          'wp.post_excerpt': '',
          'wp.featured_image': '',
        };

  const pageUrl =
    typeof variables['page.url'] === 'string' && variables['page.url'].trim()
      ? variables['page.url'].trim()
      : '/';

  return {
    id: generateLocalId('proj'),
    name: input.name.trim() || (bp ? bp.name : 'Новый проект'),
    allowed_host: targetHost,
    siteMode,
    page_url: pageUrl,
    globalDoc,
    templates,
    activeTemplateId: templates[0].id,
    overrideDoc,
    variables,
    isPaginated: bp?.isPaginated ?? false,
    previousPrice: bp?.previousPrice ?? null,
    snapshots: [],
    activeLkgSnapshotId: null,
    created_at: now,
    updated_at: now,
  };
}

export function serializeProjectFile(project: LocalProjectRecord): string {
  const payload: PortableProjectFile = {
    format: 'agency-schema-ops-project',
    format_version: 1,
    exported_at: new Date().toISOString(),
    project: {
      id: project.id,
      name: project.name,
      allowed_host: project.allowed_host,
      siteMode: project.siteMode ?? 'cms',
      page_url: project.page_url,
      globalDoc: project.globalDoc,
      templates: project.templates,
      activeTemplateId: project.activeTemplateId,
      overrideDoc: project.overrideDoc,
      variables: project.variables,
      isPaginated: project.isPaginated,
      previousPrice: project.previousPrice,
      snapshots: project.snapshots,
      activeLkgSnapshotId: project.activeLkgSnapshotId,
      created_at: project.created_at,
      updated_at: project.updated_at,
    },
  };
  return JSON.stringify(payload, null, 2);
}

function isGraphDoc(value: unknown): value is GraphDocument {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    Array.isArray((value as GraphDocument).nodes)
  );
}

export function parseProjectFile(rawJson: string): {
  project?: LocalProjectRecord;
  error?: string;
} {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch (err) {
    return { error: `Некорректный JSON: ${err instanceof Error ? err.message : String(err)}` };
  }

  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return { error: 'Файл проекта должен быть JSON-объектом.' };
  }

  const envelope = parsed as Partial<PortableProjectFile>;
  if (envelope.format !== 'agency-schema-ops-project' || envelope.format_version !== 1) {
    return { error: 'Неподдерживаемый формат файла (ожидается agency-schema-ops-project v1).' };
  }

  const p = envelope.project as Partial<LocalProjectRecord> | undefined;
  if (!p || typeof p !== 'object') {
    return { error: 'Отсутствует поле project в файле.' };
  }
  if (!isGraphDoc(p.globalDoc) || !isGraphDoc(p.overrideDoc)) {
    return { error: 'Поля globalDoc и overrideDoc должны быть валидными GraphDocument.' };
  }
  if (!Array.isArray(p.templates) || p.templates.length === 0) {
    return { error: 'Проект должен содержать хотя бы один шаблон в templates.' };
  }
  for (const tpl of p.templates) {
    if (!tpl || typeof tpl.id !== 'string' || typeof tpl.name !== 'string' || !isGraphDoc(tpl.doc)) {
      return { error: 'Один из шаблонов в templates имеет некорректную структуру.' };
    }
  }
  if (typeof p.variables !== 'object' || p.variables === null || Array.isArray(p.variables)) {
    return { error: 'Поле variables должно быть JSON-объектом.' };
  }

  const now = new Date().toISOString();
  const activeTemplateId =
    typeof p.activeTemplateId === 'string' &&
    p.templates.some((t) => t.id === p.activeTemplateId)
      ? p.activeTemplateId
      : p.templates[0].id;

  return {
    project: {
      id: typeof p.id === 'string' && p.id.trim() ? p.id : generateLocalId('proj'),
      name: typeof p.name === 'string' && p.name.trim() ? p.name.trim() : 'Импортированный проект',
      allowed_host:
        typeof p.allowed_host === 'string' && p.allowed_host.trim()
          ? p.allowed_host.trim()
          : 'example.com',
      siteMode: p.siteMode === 'static' || p.siteMode === 'cms' ? p.siteMode : 'cms',
      page_url: typeof p.page_url === 'string' && p.page_url.trim() ? p.page_url.trim() : '/',
      globalDoc: p.globalDoc,
      templates: p.templates,
      activeTemplateId,
      overrideDoc: p.overrideDoc,
      variables: p.variables,
      isPaginated: Boolean(p.isPaginated),
      previousPrice: typeof p.previousPrice === 'number' ? p.previousPrice : null,
      snapshots: Array.isArray(p.snapshots) ? p.snapshots : [],
      activeLkgSnapshotId:
        typeof p.activeLkgSnapshotId === 'string' ? p.activeLkgSnapshotId : null,
      created_at: typeof p.created_at === 'string' ? p.created_at : now,
      updated_at: typeof p.updated_at === 'string' ? p.updated_at : now,
    },
  };
}

export type WpPushMode = 'plugin' | 'rest';

export type EphemeralWpCredentials =
  | {
      mode: 'plugin';
      webhookUrl: string;
      hmacSecret: string;
      sourceId: string;
    }
  | {
      mode: 'rest';
      siteUrl: string;
      username: string;
      appPassword: string;
      postType: string;
      postId: string;
    };

export function computeLineDiff(fromText: string, toText: string): DiffLine[] {
  const a = fromText.split('\n');
  const b = toText.split('\n');
  const m = a.length;
  const n = b.length;

  // Guard against huge quadratic DP on abnormally large documents.
  if (m * n > 250_000) {
    const out: DiffLine[] = [];
    for (const line of a) out.push({ kind: 'removed', text: line });
    for (const line of b) out.push({ kind: 'added', text: line });
    return out;
  }

  const dp: Uint32Array[] = Array.from({ length: m + 1 }, () => new Uint32Array(n + 1));
  for (let i = m - 1; i >= 0; i -= 1) {
    for (let j = n - 1; j >= 0; j -= 1) {
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }

  const lines: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      lines.push({ kind: 'same', text: a[i] });
      i += 1;
      j += 1;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      lines.push({ kind: 'removed', text: a[i] });
      i += 1;
    } else {
      lines.push({ kind: 'added', text: b[j] });
      j += 1;
    }
  }
  while (i < m) {
    lines.push({ kind: 'removed', text: a[i] });
    i += 1;
  }
  while (j < n) {
    lines.push({ kind: 'added', text: b[j] });
    j += 1;
  }
  return lines;
}

export const MARKER_START = '<!-- agency-schema-ops:start -->';
export const MARKER_END = '<!-- agency-schema-ops:end -->';

export function upsertMarkedScriptBlock(rawContent: string, renderedScript: string): string {
  const block = `${MARKER_START}\n${renderedScript.trim()}\n${MARKER_END}`;
  const startIdx = rawContent.indexOf(MARKER_START);
  const endIdx = rawContent.indexOf(MARKER_END);

  if (startIdx !== -1 && endIdx !== -1 && endIdx > startIdx) {
    const before = rawContent.slice(0, startIdx);
    const after = rawContent.slice(endIdx + MARKER_END.length);
    return `${before}${block}${after}`;
  }

  const trimmed = rawContent.trimEnd();
  return trimmed ? `${trimmed}\n\n${block}` : block;
}
