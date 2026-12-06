import { t } from '#lib/ui/i18n.svelte.ts';
import { openCachedDb } from './idb';
import { notifyDeleted, notifyLocalChange, notifySaved } from '#lib/sync/changes.ts';
import { projectKey } from '#lib/sync/keys.ts';
import type { CreateProjectOptions, EditorMode, Project, ProjectFile, ProjectRepository, ProjectSummary } from './types';

const DB_NAME = 'typst-editor-projects';
const DB_VERSION = 1;
const STORE_NAME = 'projects';

export const DEFAULT_MAIN_TYP =
  '#set text(font: ("Libertinus Serif", "IPAexMincho"))\n\n= Hello, World\n\nこんにちは、Typst！\n\n$ E = m c^2 $';

function openDb(): Promise<IDBDatabase> {
  return openCachedDb(DB_NAME, DB_VERSION, { [STORE_NAME]: 'id' });
}

function cloneProjectFile(f: ProjectFile): ProjectFile {
  return f.kind === 'text'
    ? { path: f.path, kind: 'text', content: f.content, updatedAt: f.updatedAt }
    : {
        path: f.path,
        kind: 'binary',
        content: new Uint8Array(f.content),
        mimeType: f.mimeType,
        updatedAt: f.updatedAt
      };
}

function toPlainProject(project: Project): Project {
  return {
    id: project.id,
    name: project.name,
    entryFile: project.entryFile,
    createdAt: project.createdAt,
    updatedAt: project.updatedAt,
    movedAt: project.movedAt,
    files: project.files.map(cloneProjectFile),
    preloadFiles: (project.preloadFiles ?? []).map(cloneProjectFile),
    folders: [...(project.folders ?? [])],
    preloadFolders: [...(project.preloadFolders ?? [])],
    mode: project.mode,
    slideAspect: project.slideAspect,
    projectFolder: project.projectFolder,
    publishedArtifact: project.publishedArtifact
      ? { ...project.publishedArtifact }
      : undefined
  };
}

async function put(project: Project): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(project);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function remove(id: string): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

/** 同期で比べる編集時刻 */
export const projectStamp = (p: Project): number => Math.max(p.updatedAt, p.movedAt ?? 0);

export const indexedDbRepo = {
  async listProjects(): Promise<ProjectSummary[]> {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).getAll();
      req.onsuccess = () => {
        const list = (req.result as Project[])
          .map((p) => ({
            id: p.id,
            name: p.name,
            fileCount: p.files.length,
            mode: (p.mode === 'slide' ? 'slide' : 'pdf') as EditorMode,
            projectFolder: p.projectFolder,
            updatedAt: p.updatedAt
          }))
          .sort((a, b) => b.updatedAt - a.updatedAt);
        resolve(list);
      };
      req.onerror = () => reject(req.error);
    });
  },

  async getProject(id: string): Promise<Project | null> {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(id);
      req.onsuccess = () => resolve((req.result as Project | undefined) ?? null);
      req.onerror = () => reject(req.error);
    });
  },

  async createProject(
    name: string,
    initialFiles?: ProjectFile[],
    options?: CreateProjectOptions
  ): Promise<Project> {
    const now = Date.now();
    const files: ProjectFile[] =
      initialFiles && initialFiles.length > 0
        ? initialFiles
        : [{ path: 'main.typ', kind: 'text', content: DEFAULT_MAIN_TYP, updatedAt: now }];

    const entry =
      (options?.entryFile && files.some((f) => f.path === options.entryFile) ? options.entryFile : undefined) ??
      files.find((f) => f.kind === 'text' && f.path === 'main.typ')?.path ??
      files.find((f) => f.kind === 'text' && f.path.endsWith('.typ'))?.path ??
      files[0].path;

    const project: Project = {
      id: crypto.randomUUID(),
      name: name.trim() || t('無題のプロジェクト'),
      entryFile: entry,
      files,
      mode: options?.mode ?? 'pdf',
      slideAspect: options?.slideAspect,
      preloadFiles: options?.preloadFiles ?? [],
      folders: options?.folders ?? [],
      preloadFolders: options?.preloadFolders ?? [],
      projectFolder: options?.projectFolder,
      createdAt: now,
      updatedAt: now
    };

    await this.saveProject(project);
    return project;
  },

  async saveProject(project: Project): Promise<void> {
    await put(toPlainProject({ ...project, updatedAt: Date.now() }));
    notifySaved(projectKey(project.id));
  },

  async renameProject(id: string, name: string): Promise<void> {
    const project = await this.getProject(id);
    if (!project) return;
    project.name = name.trim() || project.name;
    await this.saveProject(project);
  },

  async setProjectFolder(ids: string[], folder: string | undefined): Promise<void> {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      for (const id of ids) {
        const req = store.get(id);
        req.onsuccess = () => {
          const project = req.result as Project | undefined;
          if (project) store.put({ ...project, projectFolder: folder, movedAt: Date.now() });
        };
      }
      tx.oncomplete = () => {
        notifyLocalChange();
        resolve();
      };
      tx.onerror = () => reject(tx.error);
    });
  },

  async deleteProject(id: string): Promise<void> {
    await remove(id);
    notifyDeleted(projectKey(id));
  },

  /* ---- 同期用（時刻を変えず、変更の通知もしない） ---- */

  async listStamps(): Promise<{ id: string; stamp: number }[]> {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const req = db.transaction(STORE_NAME, 'readonly').objectStore(STORE_NAME).getAll();
      req.onsuccess = () => resolve((req.result as Project[]).map((p) => ({ id: p.id, stamp: projectStamp(p) })));
      req.onerror = () => reject(req.error);
    });
  },

  putSyncedProject: (project: Project): Promise<void> => put(toPlainProject(project)),

  removeSyncedProject: (id: string): Promise<void> => remove(id)
} satisfies ProjectRepository & Record<string, unknown>;