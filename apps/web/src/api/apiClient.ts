import type { ConnectorDiscovery, Diagnostic, GraphDocument } from '../domain/types';

export const API_BASE_URL =
  (import.meta as ImportMeta & { env?: Record<string, string | undefined> }).env?.VITE_API_URL ??
  'http://127.0.0.1:8080';

export interface Project {
  id: string;
  name: string;
  allowed_host: string;
  locales: string[];
  default_locale: string;
  connector_type: 'wordpress' | 'cloudflare' | 'manual';
  created_at: string;
}

export interface ProjectWithCredentials {
  project: Project;
  api_key: string;
  hmac_secret: string;
}

export interface ProjectGlobal {
  project_id: string;
  locale: string;
  graph_ir: GraphDocument;
  variables: Record<string, unknown>;
  version: number;
  updated_at: string;
}

export interface TemplateRecord {
  id: string;
  project_id: string;
  name: string;
  match_rules: Record<string, unknown>;
  priority: number;
  graph_ir: GraphDocument;
  version: number;
  updated_at: string;
}

export interface UrlEntity {
  id: string;
  project_id: string;
  source_id: string;
  canonical_url: string;
  entity_type: string;
  locale: string;
  is_paginated: boolean;
  variables_mirror: Record<string, unknown>;
  updated_at: string;
}

export interface UrlOverride {
  entity_id: string;
  override_ir: GraphDocument;
  version: number;
  updated_at: string;
}

export interface SnapshotRecord {
  id: string;
  project_id: string;
  entity_id: string;
  version: number;
  compiled_jsonld: Record<string, unknown>;
  rendered_script: string;
  sha256: string;
  gate_status: 'pass' | 'warning' | 'error';
  gate_report: Diagnostic[];
  created_at: string;
}

export interface SnapshotListResponse {
  active_lkg_snapshot_id: string | null;
  snapshots: SnapshotRecord[];
}

export interface WebhookDeliveryResult {
  attempted: boolean;
  ok: boolean;
  status: number | null;
  target_url: string | null;
  error: string | null;
}

export type PublishResponse =
  | {
      outcome: 'published';
      snapshot: SnapshotRecord;
      webhook_delivery?: WebhookDeliveryResult | null;
    }
  | {
      outcome: 'blocked_keep_lkg';
      active_lkg_version: number | null;
      compiled_jsonld: Record<string, unknown>;
      diagnostics: Diagnostic[];
    };

export interface DiffLine {
  kind: 'same' | 'added' | 'removed';
  text: string;
}

export interface SnapshotDiff {
  from_version: number;
  to_version: number;
  lines: DiffLine[];
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_BASE_URL}${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
  });

  if (!res.ok) {
    let message = `HTTP ${res.status}`;
    try {
      const payload = (await res.json()) as { error?: string };
      if (payload?.error) message = payload.error;
    } catch {
      // ignore non-JSON error body
    }
    throw new Error(message);
  }

  return (await res.json()) as T;
}

export async function checkHealth(): Promise<boolean> {
  try {
    const res = await request<{ status: string }>('/health');
    return res.status === 'ok';
  } catch {
    return false;
  }
}

export function listProjects(): Promise<Project[]> {
  return request<Project[]>('/api/v1/projects');
}

export function rotateProjectCredentials(projectId: string): Promise<ProjectWithCredentials> {
  return request<ProjectWithCredentials>(`/api/v1/projects/${projectId}/rotate-credentials`, {
    method: 'POST',
  });
}

export function createProject(input: {
  name: string;
  allowed_host: string;
  locales?: string[];
  default_locale?: string;
  connector_type?: 'wordpress' | 'cloudflare' | 'manual';
}): Promise<ProjectWithCredentials> {
  return request<ProjectWithCredentials>('/api/v1/projects', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export function upsertGlobal(
  projectId: string,
  locale: string,
  input: { graph_ir: GraphDocument; variables: Record<string, unknown> },
): Promise<unknown> {
  return request(`/api/v1/projects/${projectId}/globals/${encodeURIComponent(locale)}`, {
    method: 'PUT',
    body: JSON.stringify(input),
  });
}

export function createTemplate(
  projectId: string,
  input: {
    name: string;
    match_rules: Record<string, unknown>;
    priority: number;
    graph_ir: GraphDocument;
  },
): Promise<TemplateRecord> {
  return request<TemplateRecord>(`/api/v1/projects/${projectId}/templates`, {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function getGlobal(
  projectId: string,
  locale: string,
): Promise<ProjectGlobal | null> {
  const res = await fetch(
    `${API_BASE_URL}/api/v1/projects/${projectId}/globals/${encodeURIComponent(locale)}`,
    { headers: { 'Content-Type': 'application/json' } },
  );
  if (res.status === 404) return null;
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }
  return (await res.json()) as ProjectGlobal;
}

export function listTemplates(projectId: string): Promise<TemplateRecord[]> {
  return request<TemplateRecord[]>(`/api/v1/projects/${projectId}/templates`);
}

export function listEntities(projectId: string): Promise<UrlEntity[]> {
  return request<UrlEntity[]>(`/api/v1/projects/${projectId}/entities`);
}

export function upsertEntity(
  projectId: string,
  input: {
    source_id: string;
    canonical_url: string;
    entity_type: string;
    locale: string;
    is_paginated: boolean;
    variables_mirror: Record<string, unknown>;
  },
): Promise<UrlEntity> {
  return request<UrlEntity>(`/api/v1/projects/${projectId}/entities`, {
    method: 'PUT',
    body: JSON.stringify(input),
  });
}

export function upsertOverride(
  projectId: string,
  entityId: string,
  input: { override_ir: GraphDocument },
): Promise<unknown> {
  return request(`/api/v1/projects/${projectId}/entities/${entityId}/override`, {
    method: 'PUT',
    body: JSON.stringify(input),
  });
}

export async function getOverride(
  projectId: string,
  entityId: string,
): Promise<UrlOverride | null> {
  const res = await fetch(
    `${API_BASE_URL}/api/v1/projects/${projectId}/entities/${entityId}/override`,
    { headers: { 'Content-Type': 'application/json' } },
  );
  if (res.status === 404) return null;
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }
  return (await res.json()) as UrlOverride;
}

export function publishEntity(projectId: string, entityId: string): Promise<PublishResponse> {
  return request<PublishResponse>(`/api/v1/projects/${projectId}/entities/${entityId}/publish`, {
    method: 'POST',
  });
}

export function listSnapshots(projectId: string, entityId: string): Promise<SnapshotListResponse> {
  return request<SnapshotListResponse>(
    `/api/v1/projects/${projectId}/entities/${entityId}/snapshots`,
  );
}

export function diffSnapshots(
  projectId: string,
  entityId: string,
  fromVersion: number,
  toVersion: number,
): Promise<SnapshotDiff> {
  return request<SnapshotDiff>(
    `/api/v1/projects/${projectId}/entities/${entityId}/diff?from_version=${fromVersion}&to_version=${toVersion}`,
  );
}

export function rollbackEntity(
  projectId: string,
  entityId: string,
  snapshotId: string,
): Promise<SnapshotRecord> {
  return request<SnapshotRecord>(`/api/v1/projects/${projectId}/entities/${entityId}/rollback`, {
    method: 'POST',
    body: JSON.stringify({ snapshot_id: snapshotId }),
  });
}

export async function getDiscovery(projectId: string): Promise<ConnectorDiscovery | null> {
  const res = await fetch(`${API_BASE_URL}/api/v1/projects/${projectId}/discovery`, {
    headers: { 'Content-Type': 'application/json' },
  });
  if (res.status === 404) return null;
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }
  const data = (await res.json()) as ConnectorDiscovery | null;
  return data ?? null;
}

export interface HttpTraceEntry {
  id: number;
  timestamp: string;
  method: string;
  path: string;
  status: number;
  duration_ms: number;
  source: string;
  host_header: string | null;
  request_preview: string;
  response_preview: string;
}

export interface DevSnapshotSummary {
  id: string;
  project_id: string;
  entity_id: string;
  source_id: string;
  version: number;
  sha256: string;
  gate_status: string;
  is_lkg: boolean;
  created_at: string;
}

export interface DevDiscoveryRow {
  project_id: string;
  discovery: ConnectorDiscovery;
}

export interface DevDbOverview {
  storage_engine: string;
  counts: {
    projects: number;
    templates: number;
    entities: number;
    snapshots: number;
    discoveries: number;
  };
  projects: Project[];
  templates: TemplateRecord[];
  entities: UrlEntity[];
  snapshots: DevSnapshotSummary[];
  discoveries: DevDiscoveryRow[];
}

export function getDevTraces(): Promise<{ traces: HttpTraceEntry[] }> {
  return request<{ traces: HttpTraceEntry[] }>('/api/v1/dev/traces');
}

export function clearDevTraces(): Promise<{ cleared: boolean }> {
  return request<{ cleared: boolean }>('/api/v1/dev/traces', { method: 'DELETE' });
}

export function getDevDb(): Promise<DevDbOverview> {
  return request<DevDbOverview>('/api/v1/dev/db');
}
