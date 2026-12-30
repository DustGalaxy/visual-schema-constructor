import { useCallback, useMemo, useState } from 'react';
import {
  computeLineDiff,
  createLocalProjectFromBlueprint,
  generateLocalId,
  parseProjectFile,
  serializeProjectFile,
  type LocalProjectRecord,
  type LocalSnapshotRecord,
  type SiteMode,
  type SnapshotDiff,
  type SnapshotWorkspaceState,
} from '../domain/localProject';
import { BLUEPRINT_PRESETS } from '../domain/presets';
import type { BlueprintPreset, CompileOutcome, GraphDocument, TemplateEntry } from '../domain/types';

const STORAGE_KEY = 'aso_standalone_projects_v1';

interface StoredState {
  activeProjectId: string | null;
  projects: LocalProjectRecord[];
}

function createInitialState(): StoredState {
  const initialProject = createLocalProjectFromBlueprint({
    name: BLUEPRINT_PRESETS[0].name,
    allowedHost: BLUEPRINT_PRESETS[0].baseHost,
    blueprint: BLUEPRINT_PRESETS[0],
  });
  return {
    activeProjectId: initialProject.id,
    projects: [initialProject],
  };
}

function loadStoredState(): StoredState {
  if (typeof localStorage === 'undefined') return createInitialState();
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return createInitialState();
    const parsed = JSON.parse(raw) as Partial<StoredState>;
    if (!Array.isArray(parsed.projects) || parsed.projects.length === 0) {
      return createInitialState();
    }
    const activeProjectId =
      typeof parsed.activeProjectId === 'string' &&
      parsed.projects.some((p) => p.id === parsed.activeProjectId)
        ? parsed.activeProjectId
        : parsed.projects[0].id;
    return {
      activeProjectId,
      projects: parsed.projects.map((p) => ({
        ...p,
        siteMode: p.siteMode === 'static' || p.siteMode === 'cms' ? p.siteMode : 'cms',
      })),
    };
  } catch {
    return createInitialState();
  }
}

function persistState(state: StoredState): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // ignore quota/private-mode storage errors
  }
}

export function useLocalProjects() {
  const [store, setStore] = useState<StoredState>(() => loadStoredState());
  const [lastError, setLastError] = useState<string | null>(null);
  const [lastNotice, setLastNotice] = useState<string | null>(null);

  const updateStore = useCallback((updater: (prev: StoredState) => StoredState) => {
    setStore((prev) => {
      const next = updater(prev);
      persistState(next);
      return next;
    });
  }, []);

  const activeProject = useMemo(
    () => store.projects.find((p) => p.id === store.activeProjectId) ?? store.projects[0] ?? null,
    [store.projects, store.activeProjectId],
  );

  const createProject = useCallback(
    (input: {
      name: string;
      allowedHost: string;
      siteMode?: SiteMode;
      blueprint: BlueprintPreset | null;
    }) => {
      setLastError(null);
      const created = createLocalProjectFromBlueprint(input);
      updateStore((prev) => ({
        activeProjectId: created.id,
        projects: [created, ...prev.projects],
      }));
      setLastNotice(`Создан локальный проект «${created.name}»`);
      return created;
    },
    [updateStore],
  );

  const selectProject = useCallback(
    (projectId: string): LocalProjectRecord | null => {
      const target = store.projects.find((p) => p.id === projectId) ?? null;
      if (!target) return null;
      setLastError(null);
      updateStore((prev) => ({
        ...prev,
        activeProjectId: target.id,
      }));
      return target;
    },
    [store.projects, updateStore],
  );

  const setActiveProjectSiteMode = useCallback(
    (siteMode: SiteMode) => {
      if (!activeProject) return;
      updateStore((prev) => ({
        ...prev,
        projects: prev.projects.map((p) =>
          p.id === activeProject.id
            ? {
                ...p,
                siteMode,
                updated_at: new Date().toISOString(),
              }
            : p,
        ),
      }));
      setLastNotice(
        siteMode === 'static'
          ? 'Режим проекта: Обычный сайт (без переменных и WP)'
          : 'Режим проекта: CMS / WordPress',
      );
    },
    [activeProject, updateStore],
  );

  const deleteProject = useCallback(
    (projectId: string): LocalProjectRecord | null => {
      if (store.projects.length <= 1) return null;
      const remaining = store.projects.filter((p) => p.id !== projectId);
      const nextActive =
        store.activeProjectId === projectId
          ? (remaining[0] ?? null)
          : (remaining.find((p) => p.id === store.activeProjectId) ?? remaining[0] ?? null);
      updateStore(() => ({
        activeProjectId: nextActive?.id ?? null,
        projects: remaining,
      }));
      setLastNotice('Проект удалён');
      return nextActive;
    },
    [store.projects, store.activeProjectId, updateStore],
  );

  const syncActiveWorkspace = useCallback(
    (patch: {
      allowed_host: string;
      page_url: string;
      globalDoc: GraphDocument;
      templates: TemplateEntry[];
      activeTemplateId: string;
      overrideDoc: GraphDocument;
      variables: Record<string, unknown>;
      isPaginated: boolean;
      previousPrice: number | null;
    }) => {
      if (!activeProject) return;
      updateStore((prev) => ({
        ...prev,
        projects: prev.projects.map((p) =>
          p.id === activeProject.id
            ? {
                ...p,
                ...patch,
                updated_at: new Date().toISOString(),
              }
            : p,
        ),
      }));
    },
    [activeProject, updateStore],
  );

  const publishLocalSnapshot = useCallback(
    (
      compileOutcome: CompileOutcome | null,
      workspaceOverride?: SnapshotWorkspaceState,
    ): LocalSnapshotRecord | null => {
      setLastError(null);
      if (!activeProject) {
        setLastError('Нет активного проекта.');
        return null;
      }
      if (!compileOutcome || compileOutcome.status !== 'emitted') {
        setLastError('Релиз заблокирован Pre-publish Gate. Исправьте ошибки валидации.');
        return null;
      }

      const workspace: SnapshotWorkspaceState = structuredClone(
        workspaceOverride ?? {
          allowed_host: activeProject.allowed_host,
          page_url: activeProject.page_url,
          globalDoc: activeProject.globalDoc,
          templates: activeProject.templates,
          activeTemplateId: activeProject.activeTemplateId,
          overrideDoc: activeProject.overrideDoc,
          variables: activeProject.variables,
          isPaginated: activeProject.isPaginated,
          previousPrice: activeProject.previousPrice,
        },
      );

      const maxVer = activeProject.snapshots.reduce((max, s) => Math.max(max, s.version), 0);
      const snapshot: LocalSnapshotRecord = {
        id: generateLocalId('snap'),
        version: maxVer + 1,
        compiled_jsonld: compileOutcome.compiled_jsonld,
        rendered_script: compileOutcome.script,
        sha256: compileOutcome.sha256,
        gate_status: compileOutcome.gate_status,
        gate_report: compileOutcome.diagnostics,
        created_at: new Date().toISOString(),
        workspace,
      };

      updateStore((prev) => ({
        ...prev,
        projects: prev.projects.map((p) =>
          p.id === activeProject.id
            ? {
                ...p,
                snapshots: [snapshot, ...p.snapshots],
                activeLkgSnapshotId: snapshot.id,
                updated_at: snapshot.created_at,
              }
            : p,
        ),
      }));
      setLastNotice(`Сохранён локальный релиз v${snapshot.version} (LKG)`);
      return snapshot;
    },
    [activeProject, updateStore],
  );

  const rollbackLocalSnapshot = useCallback(
    (
      snapshotId: string,
    ): { snapshot: LocalSnapshotRecord; restoredProject: LocalProjectRecord | null } | null => {
      setLastError(null);
      if (!activeProject) return null;
      const target = activeProject.snapshots.find((s) => s.id === snapshotId) ?? null;
      if (!target) {
        setLastError('Снапшот не найден.');
        return null;
      }

      const now = new Date().toISOString();
      let restoredProject: LocalProjectRecord | null = null;
      if (target.workspace) {
        const ws = structuredClone(target.workspace);
        restoredProject = {
          ...activeProject,
          ...ws,
          activeLkgSnapshotId: target.id,
          updated_at: now,
        };
      }

      updateStore((prev) => ({
        ...prev,
        projects: prev.projects.map((p) => {
          if (p.id !== activeProject.id) return p;
          if (target.workspace) {
            const ws = structuredClone(target.workspace);
            return {
              ...p,
              ...ws,
              activeLkgSnapshotId: target.id,
              updated_at: now,
            };
          }
          return {
            ...p,
            activeLkgSnapshotId: target.id,
            updated_at: now,
          };
        }),
      }));

      setLastNotice(
        restoredProject
          ? `Откат выполнен: восстановлена версия v${target.version}`
          : `Активный LKG переключён на v${target.version} (снимок создан до поддержки полного отката редактора)`,
      );
      return { snapshot: target, restoredProject };
    },
    [activeProject, updateStore],
  );

  const computeDiff = useCallback(
    (fromVersion: number, toVersion: number): SnapshotDiff | null => {
      if (!activeProject) return null;
      const fromSnap = activeProject.snapshots.find((s) => s.version === fromVersion);
      const toSnap = activeProject.snapshots.find((s) => s.version === toVersion);
      if (!fromSnap || !toSnap) return null;
      const fromText = JSON.stringify(fromSnap.compiled_jsonld, null, 2);
      const toText = JSON.stringify(toSnap.compiled_jsonld, null, 2);
      return {
        from_version: fromVersion,
        to_version: toVersion,
        lines: computeLineDiff(fromText, toText),
      };
    },
    [activeProject],
  );

  const exportProjectFile = useCallback((): { filename: string; content: string } | null => {
    if (!activeProject) return null;
    const safeHost = activeProject.allowed_host.replace(/[^a-zA-Z0-9.-]/g, '_') || 'project';
    return {
      filename: `${safeHost}.schemaops.json`,
      content: serializeProjectFile(activeProject),
    };
  }, [activeProject]);

  const importProjectFile = useCallback(
    (rawJson: string): LocalProjectRecord | null => {
      setLastError(null);
      const parsed = parseProjectFile(rawJson);
      if (parsed.error || !parsed.project) {
        setLastError(parsed.error ?? 'Не удалось прочитать файл проекта.');
        return null;
      }
      const imported = parsed.project;
      updateStore((prev) => {
        const exists = prev.projects.some((p) => p.id === imported.id);
        const projects = exists
          ? prev.projects.map((p) => (p.id === imported.id ? imported : p))
          : [imported, ...prev.projects];
        return {
          activeProjectId: imported.id,
          projects,
        };
      });
      setLastNotice(`Импортирован проект «${imported.name}»`);
      return imported;
    },
    [updateStore],
  );

  const activeLkgVersion = useMemo(() => {
    if (!activeProject || !activeProject.activeLkgSnapshotId) return null;
    return (
      activeProject.snapshots.find((s) => s.id === activeProject.activeLkgSnapshotId)?.version ??
      null
    );
  }, [activeProject]);

  return {
    projects: store.projects,
    activeProject,
    activeLkgVersion,
    lastError,
    lastNotice,
    clearMessages: useCallback(() => {
      setLastError(null);
      setLastNotice(null);
    }, []),
    createProject,
    selectProject,
    setActiveProjectSiteMode,
    deleteProject,
    syncActiveWorkspace,
    publishLocalSnapshot,
    rollbackLocalSnapshot,
    computeDiff,
    exportProjectFile,
    importProjectFile,
  };
}
