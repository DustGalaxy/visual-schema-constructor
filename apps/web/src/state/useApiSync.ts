import { useCallback, useEffect, useRef, useState } from 'react';
import {
  checkHealth,
  createProject,
  createTemplate,
  diffSnapshots,
  getDiscovery,
  getGlobal,
  getOverride,
  listEntities,
  listProjects,
  listSnapshots,
  listTemplates,
  publishEntity,
  rollbackEntity,
  rotateProjectCredentials,
  upsertEntity,
  upsertGlobal,
  upsertOverride,
  type Project,
  type PublishResponse,
  type SnapshotDiff,
  type SnapshotRecord,
  type TemplateRecord,
  type UrlEntity,
} from '../api/apiClient';
import { replaceHostDeep } from '../domain/presets';
import type {
  BlueprintPreset,
  ConnectorDiscovery,
  GraphDocument,
  TemplateEntry,
} from '../domain/types';

export interface PublishWorkspaceParams {
  presetName: string;
  matchRule?: string;
  baseHost: string;
  isPaginated: boolean;
  globalDoc: GraphDocument;
  templateDoc: GraphDocument;
  overrideDoc: GraphDocument;
  variables: Record<string, unknown>;
}

export interface LoadedProjectState {
  project: Project;
  globalDoc: GraphDocument;
  templates: TemplateEntry[];
  overrideDoc?: GraphDocument;
  variables: Record<string, unknown> | null;
}

function saveSessionCredentials(
  projectId: string,
  creds: { apiKey: string; hmacSecret: string },
): void {
  try {
    sessionStorage.setItem(`aso_creds_${projectId}`, JSON.stringify(creds));
  } catch {
    // ignore storage errors
  }
}

function loadSessionCredentials(
  projectId: string,
): { apiKey: string; hmacSecret: string } | null {
  try {
    const raw = sessionStorage.getItem(`aso_creds_${projectId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { apiKey?: unknown; hmacSecret?: unknown };
    if (typeof parsed.apiKey === 'string' && typeof parsed.hmacSecret === 'string') {
      return { apiKey: parsed.apiKey, hmacSecret: parsed.hmacSecret };
    }
    return null;
  } catch {
    return null;
  }
}

function extractEntityType(matchRule?: string): string {
  if (!matchRule) return 'page';
  const m = matchRule.match(/post_type\s*=\s*([a-zA-Z0-9_-]+)/);
  return m?.[1] || 'page';
}

function dedupeTemplates(records: TemplateRecord[]): TemplateEntry[] {
  const byName = new Map<string, TemplateRecord>();
  for (const rec of records) {
    const prev = byName.get(rec.name);
    if (
      !prev ||
      rec.priority > prev.priority ||
      (rec.priority === prev.priority && rec.updated_at > prev.updated_at)
    ) {
      byName.set(rec.name, rec);
    }
  }
  return Array.from(byName.values()).map((rec) => {
    const rule =
      typeof rec.match_rules?.rule === 'string' && rec.match_rules.rule.trim()
        ? rec.match_rules.rule
        : typeof rec.match_rules?.entity_type === 'string'
          ? `post_type = ${rec.match_rules.entity_type}`
          : 'post_type = page';
    return {
      id: rec.id,
      name: rec.name,
      matchRule: rule,
      doc: rec.graph_ir,
    };
  });
}

export function useApiSync() {
  const [apiOnline, setApiOnline] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [projects, setProjects] = useState<Project[]>([]);
  const [project, setProject] = useState<Project | null>(null);
  const [credentials, setCredentials] = useState<{ apiKey: string; hmacSecret: string } | null>(
    null,
  );
  const [entities, setEntities] = useState<UrlEntity[]>([]);
  const [entity, setEntity] = useState<UrlEntity | null>(null);
  const [snapshots, setSnapshots] = useState<SnapshotRecord[]>([]);
  const [activeLkgSnapshotId, setActiveLkgSnapshotId] = useState<string | null>(null);
  const [lastPublish, setLastPublish] = useState<PublishResponse | null>(null);
  const [diff, setDiff] = useState<SnapshotDiff | null>(null);
  const [discovery, setDiscovery] = useState<ConnectorDiscovery | null>(null);

  const templatePriorityRef = useRef(100);

  const refreshHealth = useCallback(async () => {
    const ok = await checkHealth();
    setApiOnline(ok);
    if (ok) {
      try {
        const list = await listProjects();
        setProjects(list);
        if (list.length > 0) {
          setProject((prev) => prev ?? list[0]);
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

  const loadProject = useCallback(
    async (projectId: string): Promise<LoadedProjectState | null> => {
      setBusy(true);
      setError(null);
      try {
        let target = projects.find((p) => p.id === projectId);
        if (!target) {
          const all = await listProjects();
          setProjects(all);
          target = all.find((p) => p.id === projectId);
        }
        if (!target) {
          throw new Error(`Проект ${projectId} не найден`);
        }

        const [globalRec, templateRecs, entityList, discoveryRec] = await Promise.all([
          getGlobal(target.id, target.default_locale),
          listTemplates(target.id),
          listEntities(target.id),
          getDiscovery(target.id).catch(() => null),
        ]);

        setProject(target);
        setCredentials(loadSessionCredentials(target.id));
        setLastPublish(null);
        setEntities(entityList);
        setDiscovery(discoveryRec);

        const firstEntity = entityList[0] ?? null;
        setEntity(firstEntity);
        templatePriorityRef.current = templateRecs.reduce(
          (max, t) => Math.max(max, t.priority),
          100,
        );

        let overrideRec: Awaited<ReturnType<typeof getOverride>> = null;
        if (firstEntity) {
          const [, fetchedOverride] = await Promise.all([
            refreshSnapshotsAndDiff(target.id, firstEntity.id),
            getOverride(target.id, firstEntity.id),
          ]);
          overrideRec = fetchedOverride;
        } else {
          setSnapshots([]);
          setActiveLkgSnapshotId(null);
          setDiff(null);
        }

        return {
          project: target,
          globalDoc: globalRec?.graph_ir ?? { ir_version: 1, nodes: [] },
          templates: dedupeTemplates(templateRecs),
          overrideDoc: overrideRec?.override_ir ?? { ir_version: 1, nodes: [] },
          variables:
            firstEntity?.variables_mirror && Object.keys(firstEntity.variables_mirror).length > 0
              ? firstEntity.variables_mirror
              : null,
        };
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
        return null;
      } finally {
        setBusy(false);
      }
    },
    [projects, refreshSnapshotsAndDiff],
  );

  const createProjectFromBlueprint = useCallback(
    async (input: {
      name: string;
      allowedHost: string;
      blueprint: BlueprintPreset | null;
    }): Promise<LoadedProjectState | null> => {
      setBusy(true);
      setError(null);
      try {
        const created = await createProject({
          name: input.name.trim(),
          allowed_host: input.allowedHost.trim(),
          default_locale: 'ru',
          locales: ['ru', 'en'],
          connector_type: 'manual',
        });

        const bp = input.blueprint;
        const targetHost = created.project.allowed_host;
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
                  matchRule: 'post_type = page',
                  doc: bp.template,
                },
              ]
          : [
              {
                id: `tpl_blank_${Date.now().toString(36)}`,
                name: 'Основной шаблон',
                matchRule: 'post_type = page',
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
          : {
              'site.url': `https://${targetHost}`,
              'page.url': '/',
            };

        await upsertGlobal(created.project.id, created.project.default_locale, {
          graph_ir: globalDoc,
          variables: {},
        });

        for (let i = 0; i < templates.length; i += 1) {
          const tpl = templates[i];
          await createTemplate(created.project.id, {
            name: tpl.name,
            match_rules: { entity_type: extractEntityType(tpl.matchRule), rule: tpl.matchRule },
            priority: 100 + i,
            graph_ir: tpl.doc,
          });
        }
        templatePriorityRef.current = 100 + templates.length;

        const rawPageUrl =
          typeof variables['page.url'] === 'string' && variables['page.url'].trim()
            ? variables['page.url'].trim()
            : '/';
        const canonicalUrl =
          rawPageUrl.startsWith('http://') || rawPageUrl.startsWith('https://')
            ? rawPageUrl
            : `https://${created.project.allowed_host}${rawPageUrl.startsWith('/') ? '' : '/'}${rawPageUrl}`;

        const savedEntity = await upsertEntity(created.project.id, {
          source_id: 'wp:post:101',
          canonical_url: canonicalUrl,
          entity_type: extractEntityType(templates[0]?.matchRule),
          locale: created.project.default_locale,
          is_paginated: bp?.isPaginated ?? false,
          variables_mirror: variables,
        });

        await upsertOverride(created.project.id, savedEntity.id, {
          override_ir: overrideDoc,
        });

        const creds = { apiKey: created.api_key, hmacSecret: created.hmac_secret };
        saveSessionCredentials(created.project.id, creds);
        setProjects((prev) => [created.project, ...prev]);
        setProject(created.project);
        setCredentials(creds);
        setEntities([savedEntity]);
        setEntity(savedEntity);
        setSnapshots([]);
        setActiveLkgSnapshotId(null);
        setLastPublish(null);
        setDiff(null);
        setDiscovery(null);
        setApiOnline(true);

        return {
          project: created.project,
          globalDoc,
          templates,
          overrideDoc,
          variables,
        };
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
        return null;
      } finally {
        setBusy(false);
      }
    },
    [],
  );

  const createNewProject = useCallback(
    async (name: string, allowedHost: string) => {
      await createProjectFromBlueprint({ name, allowedHost, blueprint: null });
    },
    [createProjectFromBlueprint],
  );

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
          const creds = { apiKey: created.api_key, hmacSecret: created.hmac_secret };
          saveSessionCredentials(created.project.id, creds);
          setProjects((prev) => [created.project, ...prev]);
          setProject(created.project);
          setCredentials(creds);
        }

        await upsertGlobal(targetProject.id, targetProject.default_locale, {
          graph_ir: params.globalDoc,
          variables: {},
        });

        const existingTemplates = await listTemplates(targetProject.id);
        const maxPriority = existingTemplates.reduce(
          (max, t) => Math.max(max, t.priority),
          templatePriorityRef.current,
        );
        const nextPriority = maxPriority + 1;
        templatePriorityRef.current = nextPriority;
        const resolvedEntityType = entity?.entity_type ?? extractEntityType(params.matchRule);
        await createTemplate(targetProject.id, {
          name: params.presetName,
          match_rules: {
            entity_type: resolvedEntityType,
            ...(params.matchRule ? { rule: params.matchRule } : {}),
          },
          priority: nextPriority,
          graph_ir: params.templateDoc,
        });

        const rawPageUrl =
          entity?.canonical_url ||
          (typeof params.variables['page.url'] === 'string' && params.variables['page.url'].trim()
            ? params.variables['page.url'].trim()
            : '/');
        const canonicalUrl =
          rawPageUrl.startsWith('http://') || rawPageUrl.startsWith('https://')
            ? rawPageUrl
            : `https://${targetProject.allowed_host}${rawPageUrl.startsWith('/') ? '' : '/'}${rawPageUrl}`;

        const savedEntity = await upsertEntity(targetProject.id, {
          source_id: entity?.source_id ?? 'wp:post:101',
          canonical_url: canonicalUrl,
          entity_type: resolvedEntityType,
          locale: targetProject.default_locale,
          is_paginated: params.isPaginated,
          variables_mirror: params.variables,
        });
        setEntity(savedEntity);
        const updatedEntities = await listEntities(targetProject.id);
        setEntities(updatedEntities);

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
    [entity, project, refreshSnapshotsAndDiff],
  );

  const selectEntity = useCallback(
    async (
      entityId: string,
    ): Promise<{ entity: UrlEntity; overrideDoc: GraphDocument } | null> => {
      if (!project) return null;
      const target = entities.find((e) => e.id === entityId) ?? null;
      if (!target) return null;
      setEntity(target);
      setLastPublish(null);
      const [, overrideRec] = await Promise.all([
        refreshSnapshotsAndDiff(project.id, target.id),
        getOverride(project.id, target.id),
      ]);
      return {
        entity: target,
        overrideDoc: overrideRec?.override_ir ?? { ir_version: 1, nodes: [] },
      };
    },
    [entities, project, refreshSnapshotsAndDiff],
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

  const rotateCredentials = useCallback(async () => {
    if (!project) return;
    setBusy(true);
    setError(null);
    try {
      const rotated = await rotateProjectCredentials(project.id);
      const creds = { apiKey: rotated.api_key, hmacSecret: rotated.hmac_secret };
      saveSessionCredentials(rotated.project.id, creds);
      setProject(rotated.project);
      setCredentials(creds);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }, [project]);

  const refreshDiscovery = useCallback(async () => {
    if (!project) return null;
    try {
      const res = await getDiscovery(project.id);
      setDiscovery(res);
      return res;
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      return null;
    }
  }, [project]);

  const activeLkgVersion =
    snapshots.find((s) => s.id === activeLkgSnapshotId)?.version ?? null;

  return {
    apiOnline,
    busy,
    error,
    projects,
    project,
    credentials,
    entities,
    entity,
    snapshots,
    activeLkgSnapshotId,
    activeLkgVersion,
    lastPublish,
    diff,
    discovery,
    refreshHealth,
    refreshDiscovery,
    loadProject,
    selectEntity,
    createProjectFromBlueprint,
    createNewProject,
    publishWorkspace,
    loadDiff,
    rollbackTo,
    rotateCredentials,
  };
}
