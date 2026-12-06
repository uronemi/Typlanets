import type { PublishArtifactResult } from '#lib/client/publishArtifact.ts';

export type EditorMode = 'pdf' | 'slide';
export type ArtifactMode = 'slide' | 'pdf';

export interface ProjectPublishedArtifact {
  slug: string;
  title: string;
  mode: ArtifactMode;
  allowPdfDownload: boolean;
  updatedAt: string;
}

export type ProjectFile =
  | {
      path: string; // 例: "main.typ", "chapters/chap1.typ"
      kind: 'text';
      content: string;
      updatedAt: number;
    }
  | {
      path: string; // 例: "images/fig1.png"
      kind: 'binary';
      content: Uint8Array;
      mimeType: string;
      updatedAt: number;
    };

export interface Project {
  id: string;
  name: string;
  entryFile: string; // コンパイルの起点ファイル（通常は "main.typ"）
  mode?: EditorMode; // 表示・編集モード（未設定時は 'pdf' 扱い）
  slideAspect?: '16:9' | '4:3' | 'custom'; // スライドモードの用紙比率
  files: ProjectFile[];
  preloadFiles?: ProjectFile[]; // このフォルダ/プロジェクト内でのみプリロードするファイル（GitHub Push 対象外）
  /** 明示的に作ったフォルダ（空のフォルダを残すため。ファイルのあるフォルダはパスから分かる） */
  folders?: string[];
  preloadFolders?: string[];
  /** プロジェクト一覧での整理用フォルダ（未設定ならフォルダなし） */
  projectFolder?: string;
  publishedArtifact?: PublishArtifactResult;
  createdAt: number;
  updatedAt: number;
  /** 一覧のフォルダを移した時刻（updatedAt を変えない操作を同期するため） */
  movedAt?: number;
}

export interface CreateProjectOptions {
  mode?: EditorMode;
  slideAspect?: Project['slideAspect'];
  /** 省略時は main.typ → 最初の .typ → 先頭ファイルの順に決める */
  entryFile?: string;
  preloadFiles?: ProjectFile[];
  folders?: string[];
  preloadFolders?: string[];
  projectFolder?: string;
}

export interface ProjectSummary {
  id: string;
  name: string;
  fileCount: number;
  mode: EditorMode;
  projectFolder?: string;
  updatedAt: number;
}

/**
 * 保存先の共通インターフェース。
 * 将来クラウド（アカウント保存）に対応するときは、この型を満たす実装に差し替える。
 */
export interface ProjectRepository {
  listProjects(): Promise<ProjectSummary[]>;
  getProject(id: string): Promise<Project | null>;
  createProject(
    name: string,
    initialFiles?: ProjectFile[],
    options?: CreateProjectOptions
  ): Promise<Project>;
  saveProject(project: Project): Promise<void>;
  renameProject(id: string, name: string): Promise<void>;
  /** 一覧での整理用フォルダを変える（更新日時は変えない）。undefined ならフォルダから出す */
  setProjectFolder(ids: string[], folder: string | undefined): Promise<void>;
  deleteProject(id: string): Promise<void>;
}