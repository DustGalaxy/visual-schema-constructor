import { useCallback, useEffect, useRef, useState } from 'react';
import {
  checkHealth,
  createProject,
  createTemplate,
  diffSnapshots,
  getGlobal,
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
import type { BlueprintPreset, GraphDocument, TemplateEntry } from '../domain/types';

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
    if (!prev || rec.priority >= prev.priority) {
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

        const [globalRec, templateRecs, entityList] = await Promise.all([
          getGlobal(target.id, target.default_locale),
          listTemplates(target.id),
          listEntities(target.id),
        ]);

        setProject(target);
        setCredentials(loadSessionCredentials(target.id));
        setLastPublish(null);
        setEntities(entityList);

        const firstEntity = entityList[0] ?? null;
        setEntity(firstEntity);

        if (firstEntity) {
          await refreshSnapshotsAndDiff(target.id, firstEntity.id);
        } else {
          setSnapshots([]);
          setActiveLkgSnapshotId(null);
          setDiff(null);
        }

        return {
          project: target,
          globalDoc: globalRec?.graph_ir ?? { ir_version: 1, nodes: [] },
          templates: dedupeTemplates(templateRecs),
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
        const globalDoc: GraphDocument = bp ? bp.global : { ir_version: 1, nodes: [] };
        const templates: TemplateEntry[] = bp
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
        const overrideDoc: GraphDocument = bp ? bp.overrideDoc : { ir_version: 1, nodes: [] };
        const variables: Record<string, unknown> = bp
          ? { ...bp.variables, 'site.url': `https://${created.project.allowed_host}` }
          : {
              'site.url': `https://${created.project.allowed_host}`,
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
            match_rules: { entity_type: 'page', rule: tpl.matchRule },
            priority: 100 + i,
            graph_ir: tpl.doc,
          });
        }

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
          entity_type: 'page',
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

        templatePriorityRef.current += 1;
        const resolvedEntityType = entity?.entity_type ?? extractEntityType(params.matchRule);
        await createTemplate(targetProject.id, {
          name: params.presetName,
          match_rules: {
            entity_type: resolvedEntityType,
            ...(params.matchRule ? { rule: params.matchRule } : {}),
          },
          priority: templatePriorityRef.current,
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
    async (entityId: string): Promise<UrlEntity | null> => {
      if (!project) return null;
      const target = entities.find((e) => e.id === entityId) ?? null;
      if (!target) return null;
      setEntity(target);
      setLastPublish(null);
      await refreshSnapshotsAndDiff(project.id, target.id);
      return target;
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
    refreshHealth,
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
