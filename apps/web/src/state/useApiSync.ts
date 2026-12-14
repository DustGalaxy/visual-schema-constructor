import { useCallback, useEffect, useRef, useState } from 'react';
import {
  checkHealth,
  createProject,
  createTemplate,
  diffSnapshots,
  listProjects,
  listSnapshots,
  publishEntity,
  rollbackEntity,
  upsertEntity,
  upsertGlobal,
  upsertOverride,
  type Project,
  type PublishResponse,
  type SnapshotDiff,
  type SnapshotRecord,
  type UrlEntity,
} from '../api/apiClient';
import type { GraphDocument } from '../domain/types';

export interface PublishWorkspaceParams {
  presetName: string;
  baseHost: string;
  isPaginated: boolean;
  globalDoc: GraphDocument;
  templateDoc: GraphDocument;
  overrideDoc: GraphDocument;
  variables: Record<string, unknown>;
}

export function useApiSync() {
  const [apiOnline, setApiOnline] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [project, setProject] = useState<Project | null>(null);
  const [credentials, setCredentials] = useState<{ apiKey: string; hmacSecret: string } | null>(
    null,
  );
  const [entity, setEntity] = useState<UrlEntity | null>(null);
  const [snapshots, setSnapshots] = useState<SnapshotRecord[]>([]);
  const [activeLkgSnapshotId, setActiveLkgSnapshotId] = useState<string | null>(null);
  const [lastPublish, setLastPublish] = useState<PublishResponse | null>(null);
  const [diff, setDiff] = useState<SnapshotDiff | null>(null);

  const templatePriorityRef = useRef(100);

  const refreshHealth = useCallback(async () => {
    const ok = await checkHealth();
    setApiOnline(ok);
    if (ok) {
      try {
        const projects = await listProjects();
        if (projects.length > 0) {
          setProject((prev) => prev ?? projects[0]);
        }
      } catch {
        // ignore list failure during health probe
      }
    }
    return ok;
  }, []);

  useEffect(() => {
    void refreshHealth();
  }, [refreshHealth]);

  const createNewProject = useCallback(async (name: string, allowedHost: string) => {
    setBusy(true);
    setError(null);
    try {
      const created = await createProject({
        name: name.trim(),
        allowed_host: allowedHost.trim(),
        default_locale: 'ru',
        locales: ['ru', 'en'],
        connector_type: 'manual',
      });
      setProject(created.project);
      setCredentials({ apiKey: created.api_key, hmacSecret: created.hmac_secret });
      setEntity(null);
      setSnapshots([]);
      setActiveLkgSnapshotId(null);
      setLastPublish(null);
      setDiff(null);
      setApiOnline(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }, []);

  const refreshSnapshotsAndDiff = useCallback(async (projectId: string, entityId: string) => {
    const list = await listSnapshots(projectId, entityId);
    const ordered = [...list.snapshots].sort((a, b) => b.version - a.version);
    setSnapshots(ordered);
    setActiveLkgSnapshotId(list.active_lkg_snapshot_id);
    if (ordered.length >= 2) {
      const d = await diffSnapshots(projectId, entityId, ordered[1].version, ordered[0].version);
      setDiff(d);
    } else {
      setDiff(null);
    }
  }, []);

  const publishWorkspace = useCallback(
    async (params: PublishWorkspaceParams) => {
      setBusy(true);
      setError(null);
      try {
        let targetProject = project;
        if (!targetProject) {
          const created = await createProject({
            name: params.presetName,
            allowed_host: params.baseHost.trim() || 'shop.example.com',
            default_locale: 'ru',
            locales: ['ru', 'en'],
            connector_type: 'manual',
          });
          targetProject = created.project;
          setProject(created.project);
          setCredentials({ apiKey: created.api_key, hmacSecret: created.hmac_secret });
        }

        await upsertGlobal(targetProject.id, targetProject.default_locale, {
          graph_ir: params.globalDoc,
          variables: {},
        });

        templatePriorityRef.current += 1;
        await createTemplate(targetProject.id, {
          name: params.presetName,
          match_rules: { entity_type: 'page' },
          priority: templatePriorityRef.current,
          graph_ir: params.templateDoc,
        });

        const rawPageUrl =
          typeof params.variables['page.url'] === 'string' && params.variables['page.url'].trim()
            ? params.variables['page.url'].trim()
            : '/';
        const canonicalUrl =
          rawPageUrl.startsWith('http://') || rawPageUrl.startsWith('https://')
            ? rawPageUrl
            : `https://${targetProject.allowed_host}${rawPageUrl.startsWith('/') ? '' : '/'}${rawPageUrl}`;

        const savedEntity = await upsertEntity(targetProject.id, {
          source_id: 'wp:post:101',
          canonical_url: canonicalUrl,
          entity_type: 'page',
          locale: targetProject.default_locale,
          is_paginated: params.isPaginated,
          variables_mirror: params.variables,
        });
        setEntity(savedEntity);

        await upsertOverride(targetProject.id, savedEntity.id, {
          override_ir: params.overrideDoc,
        });

        const result = await publishEntity(targetProject.id, savedEntity.id);
        setLastPublish(result);
        setApiOnline(true);

        await refreshSnapshotsAndDiff(targetProject.id, savedEntity.id);
        return result;
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
        return null;
      } finally {
        setBusy(false);
      }
    },
    [project, refreshSnapshotsAndDiff],
  );

  const loadDiff = useCallback(
    async (fromVersion: number, toVersion: number) => {
      if (!project || !entity) return;
      setError(null);
      try {
        const d = await diffSnapshots(project.id, entity.id, fromVersion, toVersion);
        setDiff(d);
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      }
    },
    [project, entity],
  );

  const rollbackTo = useCallback(
    async (snapshotId: string) => {
      if (!project || !entity) return;
      setBusy(true);
      setError(null);
      try {
        const restored = await rollbackEntity(project.id, entity.id, snapshotId);
        setLastPublish({ outcome: 'published', snapshot: restored });
        await refreshSnapshotsAndDiff(project.id, entity.id);
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setBusy(false);
      }
    },
    [project, entity, refreshSnapshotsAndDiff],
  );

  const activeLkgVersion =
    snapshots.find((s) => s.id === activeLkgSnapshotId)?.version ?? null;

  return {
    apiOnline,
    busy,
    error,
    project,
    credentials,
    entity,
    snapshots,
    activeLkgSnapshotId,
    activeLkgVersion,
    lastPublish,
    diff,
    refreshHealth,
    createNewProject,
    publishWorkspace,
    loadDiff,
    rollbackTo,
  };
}
