import { invoke } from '@tauri-apps/api/core';
import { t } from '#lib/ui/i18n.svelte.ts';
import { isTextPath, mimeTypeOf } from '#lib/fileTypes.ts';
import type {
	CreateProjectOptions,
	EditorMode,
	Project,
	ProjectFile,
	ProjectRepository,
	ProjectSummary
} from './types';

/**
 * 実フォルダを保存先にするリポジトリ。
 * - プロジェクトの実体はディスク上のフォルダ（Finder・VS Code・git でそのまま扱える）。
 * - id は安定した UUID で、フォルダの場所と表示名・モード等のメタデータはアプリ設定ストアに持つ。
 *   （`.typlanets.json` をフォルダに作らず、他人と共有しているリポジトリを汚さない）
 */

export const DEFAULT_MAIN_TYP =
	'#set text(font: ("Libertinus Serif", "IPAexMincho"))\n\n= Hello, World\n\nこんにちは、Typst！\n\n$ E = m c^2 $';

const STORE_KEY = 'projects';
const SETTINGS_KEY = 'settings';

/* ---- 保存先の設定 ---- */

interface Settings {
	/** 新規プロジェクトを作るフォルダ（未設定なら既定の置き場） */
	libraryDir?: string;
}

async function loadSettings(): Promise<Settings> {
	const raw = await invoke<string | null>('store_get', { key: SETTINGS_KEY });
	try {
		return raw ? (JSON.parse(raw) as Settings) : {};
	} catch {
		return {};
	}
}

/** 既定の置き場（`~/Documents/Typlanets`） */
export const defaultLibraryDir = (): Promise<string> => invoke<string>('library_dir');

/** 新規プロジェクトの保存先。設定がなければ既定の置き場 */
export async function getLibraryDir(): Promise<string> {
	return (await loadSettings()).libraryDir || (await defaultLibraryDir());
}

/** 新規プロジェクトの保存先を変える（null で既定に戻す）。既存のプロジェクトは動かさない */
export async function setLibraryDir(dir: string | null): Promise<void> {
	const settings = await loadSettings();
	if (dir) settings.libraryDir = dir;
	else delete settings.libraryDir;
	await invoke('store_set', { key: SETTINGS_KEY, value: JSON.stringify(settings) });
}

type StoredFile =
	| { path: string; kind: 'text'; content: string; updatedAt: number }
	| { path: string; kind: 'binary'; base64: string; mimeType: string; updatedAt: number };

interface Meta {
	id: string;
	root: string;
	name: string;
	entryFile: string;
	mode?: EditorMode;
	slideAspect?: Project['slideAspect'];
	projectFolder?: string;
	preloadFiles?: StoredFile[];
	preloadFolders?: string[];
	fileCount: number;
	/** アプリが作ったフォルダ（削除時にごみ箱へ移してよい）。開いただけのフォルダは false */
	managed?: boolean;
	createdAt: number;
	updatedAt: number;
	movedAt?: number;
}

interface TreeEntry {
	path: string;
	dir: boolean;
	size: number;
	mtimeMs: number;
}

/* ---- メタデータストア ---- */

let cache: Record<string, Meta> | null = null;
let writeChain: Promise<unknown> = Promise.resolve();

async function loadMetas(): Promise<Record<string, Meta>> {
	// 複数ウィンドウが同じ保存先を書き換えるため、キャッシュに頼らず毎回読み直す
	const raw = await invoke<string | null>('store_get', { key: STORE_KEY });
	cache = raw ? ((JSON.parse(raw) as { items?: Record<string, Meta> }).items ?? {}) : {};
	return cache;
}

function persistMetas(): Promise<void> {
	const items = cache ?? {};
	const run = writeChain.then(() => invoke<void>('store_set', { key: STORE_KEY, value: JSON.stringify({ version: 1, items }) }));
	writeChain = run.catch(() => {});
	return run;
}

/* ---- 変換 ---- */

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function toBase64(bytes: Uint8Array): string {
	let bin = '';
	for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
	return btoa(bin);
}

function fromBase64(b64: string): Uint8Array {
	const bin = atob(b64);
	const out = new Uint8Array(bin.length);
	for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
	return out;
}

function toStored(f: ProjectFile): StoredFile {
	return f.kind === 'text'
		? { path: f.path, kind: 'text', content: f.content, updatedAt: f.updatedAt }
		: { path: f.path, kind: 'binary', base64: toBase64(f.content ?? new Uint8Array()), mimeType: f.mimeType, updatedAt: f.updatedAt };
}

function fromStored(f: StoredFile): ProjectFile {
	return f.kind === 'text'
		? { path: f.path, kind: 'text', content: f.content, updatedAt: f.updatedAt }
		: (() => {
				const content = fromBase64(f.base64);
				return { path: f.path, kind: 'binary', size: content.length, content, mimeType: f.mimeType, updatedAt: f.updatedAt } as ProjectFile;
			})();
}

/* ---- ディスク入出力 ---- */

async function writeBytes(root: string, path: string, bytes: Uint8Array): Promise<void> {
	await invoke('fs_write', bytes, { headers: { 'x-root': encodeURIComponent(root), 'x-path': encodeURIComponent(path) } });
}

/** これより大きいテキストはメモリに載せず、バイナリと同じく必要なときに読む */
const MAX_TEXT_BYTES = 8 * 1024 * 1024;

/** バイナリの内容をディスクから読む */
export async function readBinary(root: string, path: string): Promise<Uint8Array> {
	return new Uint8Array(await invoke<ArrayBuffer>('fs_read_bytes', { root, path }));
}

/** 内容を持たないバイナリファイルに、ディスクから内容を読み込んで返す（書き出し・プレビュー用） */
export async function withContent(project: Pick<Project, 'root'>, file: ProjectFile): Promise<ProjectFile> {
	if (file.kind === 'text' || file.content) return file;
	return { ...file, content: await readBinary(project.root, file.path) };
}

/** すべてのバイナリの内容を読み込んだプロジェクト（zip への書き出しなど） */
export async function loadBinaries(project: Project): Promise<Project> {
	return { ...project, files: await Promise.all(project.files.map((f) => withContent(project, f))) };
}

async function readFile(root: string, entry: TreeEntry): Promise<ProjectFile> {
	if (isTextPath(entry.path) && entry.size <= MAX_TEXT_BYTES) {
		try {
			const content = await invoke<string>('fs_read_text', { root, path: entry.path });
			return { path: entry.path, kind: 'text', content, updatedAt: entry.mtimeMs };
		} catch {
			// UTF-8 でないファイルはバイナリとして扱う
		}
	}
	return {
		path: entry.path,
		kind: 'binary',
		size: entry.size,
		mimeType: mimeTypeOf(entry.path),
		updatedAt: entry.mtimeMs
	};
}

/** 最後にディスクと突き合わせた内容（変更したファイルだけを書き込むため） */
type Snapshot = { files: Map<string, ProjectFile>; folders: Set<string> };
const snapshots = new Map<string, Snapshot>();

function sameFile(a: ProjectFile, b: ProjectFile): boolean {
	if (a.kind === 'text' && b.kind === 'text') return a.content === b.content;
	if (a.kind === 'binary' && b.kind === 'binary') {
		// 内容を持たない側（ディスクから読み込んだだけ）は、書き込むものがないので同じとみなす
		if (!b.content) return true;
		return a.content === b.content;
	}
	return false;
}

function snapshotOf(project: Project): Snapshot {
	return { files: new Map(project.files.map((f) => [f.path, f])), folders: new Set(project.folders ?? []) };
}

async function loadFromDisk(meta: Meta): Promise<Project> {
	const tree = await invoke<TreeEntry[]>('fs_list_tree', { root: meta.root });
	const files = await Promise.all(tree.filter((e) => !e.dir).map((e) => readFile(meta.root, e)));
	const folders = tree.filter((e) => e.dir).map((e) => e.path);
	const entryFile = files.some((f) => f.path === meta.entryFile) ? meta.entryFile : pickEntry(files);
	const project: Project = {
		id: meta.id,
		name: meta.name,
		root: meta.root,
		entryFile,
		mode: meta.mode,
		slideAspect: meta.slideAspect,
		files,
		preloadFiles: (meta.preloadFiles ?? []).map(fromStored),
		folders,
		preloadFolders: meta.preloadFolders ?? [],
		projectFolder: meta.projectFolder,
		createdAt: meta.createdAt,
		updatedAt: meta.updatedAt,
		movedAt: meta.movedAt
	};
	snapshots.set(meta.id, snapshotOf(project));
	// 外部での追加・削除を一覧のファイル数に反映する（保存時に永続化される）
	if (cache?.[meta.id]) cache[meta.id].fileCount = files.length;
	return project;
}

function pickEntry(files: ProjectFile[]): string {
	return (
		files.find((f) => f.kind === 'text' && f.path === 'main.typ')?.path ??
		files.find((f) => f.kind === 'text' && f.path.endsWith('.typ'))?.path ??
		files[0]?.path ??
		'main.typ'
	);
}

async function writeToDisk(project: Project): Promise<void> {
	const prev = snapshots.get(project.id) ?? { files: new Map(), folders: new Set() };
	const next = new Map(project.files.map((f) => [f.path, f]));

	for (const path of prev.files.keys()) {
		if (!next.has(path)) await invoke('fs_remove', { root: project.root, path });
	}
	for (const f of project.files) {
		const old = prev.files.get(f.path);
		if (old && sameFile(old, f)) continue;
		if (f.kind === 'binary' && !f.content) continue; // ディスクにあるものをそのまま使う
		await writeBytes(project.root, f.path, f.kind === 'text' ? encoder.encode(f.content) : f.content!);
	}
	const folders = new Set(project.folders ?? []);
	for (const dir of folders) if (!prev.folders.has(dir)) await invoke('fs_mkdir', { root: project.root, path: dir });
	// 消えたフォルダは、空のときだけ消す（深い方から）
	const removed = [...prev.folders].filter((d) => !folders.has(d)).sort((a, b) => b.length - a.length);
	for (const dir of removed) await invoke('fs_rmdir', { root: project.root, path: dir });

	snapshots.set(project.id, snapshotOf(project));
}

function sanitizeFolderName(name: string): string {
	const cleaned = name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').replace(/^\.+/, '').trim();
	return cleaned || 'project';
}

async function exists(root: string): Promise<boolean> {
	try {
		await invoke('fs_list_tree', { root });
		return true;
	} catch {
		return false;
	}
}

async function allocateRoot(name: string): Promise<string> {
	const library = await getLibraryDir();
	const base = sanitizeFolderName(name);
	const sep = library.includes('\\') ? '\\' : '/';
	for (let n = 1; ; n += 1) {
		const root = `${library}${sep}${n === 1 ? base : `${base}-${n}`}`;
		if (!(await exists(root))) return root;
	}
}

function summaryOf(m: Meta): ProjectSummary {
	return {
		id: m.id,
		name: m.name,
		fileCount: m.fileCount,
		mode: m.mode === 'slide' ? 'slide' : 'pdf',
		projectFolder: m.projectFolder,
		updatedAt: m.updatedAt
	};
}

function metaOf(project: Project, prev?: Meta): Meta {
	return {
		id: project.id,
		root: project.root,
		name: project.name,
		entryFile: project.entryFile,
		mode: project.mode,
		slideAspect: project.slideAspect,
		projectFolder: project.projectFolder,
		preloadFiles: (project.preloadFiles ?? []).map(toStored),
		preloadFolders: project.preloadFolders ?? [],
		fileCount: project.files.length,
		createdAt: project.createdAt,
		updatedAt: project.updatedAt,
		managed: prev?.managed,
		movedAt: project.movedAt ?? prev?.movedAt
	};
}

/* ---- 公開 API ---- */

export const fsRepo: ProjectRepository & {
	/** 既存のフォルダをプロジェクトとして登録する（フォルダの中身は変更しない） */
	openFolder(root: string, options?: CreateProjectOptions): Promise<Project>;
	/** 一覧から外す。`trash` なら、ライブラリ内のフォルダを OS のごみ箱へ移す */
	forget(id: string, trash?: boolean): Promise<void>;
} = {
	async listProjects() {
		const metas = await loadMetas();
		return Object.values(metas)
			.map(summaryOf)
			.sort((a, b) => b.updatedAt - a.updatedAt);
	},

	async getProject(id) {
		const meta = (await loadMetas())[id];
		if (!meta) return null;
		if (!(await exists(meta.root))) return null;
		return loadFromDisk(meta);
	},

	async createProject(name, initialFiles, options) {
		const now = Date.now();
		const files: ProjectFile[] =
			initialFiles && initialFiles.length > 0
				? initialFiles
				: [{ path: 'main.typ', kind: 'text', content: DEFAULT_MAIN_TYP, updatedAt: now }];
		const entry =
			(options?.entryFile && files.some((f) => f.path === options.entryFile) ? options.entryFile : undefined) ?? pickEntry(files);
		const displayName = name.trim() || t('無題のプロジェクト');
		const root = await allocateRoot(displayName);

		const project: Project = {
			id: crypto.randomUUID(),
			name: displayName,
			root,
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
		const library = root.slice(0, Math.max(root.lastIndexOf('/'), root.lastIndexOf('\\')));
		await invoke('fs_mkdir', { root: library, path: root.slice(library.length + 1) });
		await this.saveProject(project);
		(await loadMetas())[project.id].managed = true;
		await persistMetas();
		return project;
	},

	async openFolder(root, options) {
		const metas = await loadMetas();
		const known = Object.values(metas).find((m) => m.root === root);
		if (known) return (await this.getProject(known.id))!;
		const now = Date.now();
		const name = root.split(/[\\/]/).filter(Boolean).pop() ?? t('無題のプロジェクト');
		const meta: Meta = {
			id: crypto.randomUUID(),
			root,
			name,
			entryFile: options?.entryFile ?? 'main.typ',
			mode: options?.mode ?? 'pdf',
			slideAspect: options?.slideAspect,
			projectFolder: options?.projectFolder,
			fileCount: 0,
			createdAt: now,
			updatedAt: now
		};
		const project = await loadFromDisk(meta);
		metas[meta.id] = metaOf(project);
		await persistMetas();
		return project;
	},

	async saveProject(project) {
		const metas = await loadMetas();
		const saved: Project = { ...project, updatedAt: Date.now() };
		await writeToDisk(saved);
		metas[saved.id] = metaOf(saved, metas[saved.id]);
		await persistMetas();
	},

	async renameProject(id, name) {
		const metas = await loadMetas();
		const meta = metas[id];
		if (!meta) return;
		meta.name = name.trim() || meta.name;
		meta.updatedAt = Date.now();
		await persistMetas();
	},

	async setProjectFolder(ids, folder) {
		const metas = await loadMetas();
		const now = Date.now();
		for (const id of ids) {
			if (metas[id]) metas[id] = { ...metas[id], projectFolder: folder, movedAt: now };
		}
		await persistMetas();
	},

	async deleteProject(id) {
		await this.forget(id, true);
	},

	async forget(id, trash = false) {
		const metas = await loadMetas();
		const meta = metas[id];
		if (!meta) return;
		if (trash) {
			// アプリが作ったフォルダだけごみ箱へ移す。開いただけのフォルダ（既存のリポジトリなど）には触れない
			const managed = meta.managed ?? meta.root.startsWith(await defaultLibraryDir());
			if (managed) await invoke('fs_trash_dir', { path: meta.root });
		}
		delete metas[id];
		snapshots.delete(id);
		await persistMetas();
	}
};
