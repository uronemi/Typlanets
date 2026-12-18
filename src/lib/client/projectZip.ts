import { t } from '#lib/ui/i18n.svelte.ts';
/**
 * プロジェクトの zip 書き出し・読み込み。
 *
 * 形式（書き出し）:
 *   main.typ, images/... などプロジェクトのファイルをそのままの階層で入れる（展開すれば普通の Typst プロジェクト）
 *   .typlanets.json            … 名前・エントリ・モードなどの設定
 *   .typlanets/preload/<path>  … プロジェクト専用のプリロードファイル
 * 複数プロジェクトの一括書き出しでは、プロジェクトごとにフォルダを作り、それぞれに上記を入れる。
 *
 * 空のフォルダはディレクトリ項目（"path/"）として入れる。
 * 読み込みでは .typlanets.json がないふつうの zip も受け付ける（1 階層だけのラッパーフォルダは外す）。
 */
import { unzipSync, zipSync, type Zippable } from 'fflate';
import type { EditorMode, Project, ProjectFile } from '#lib/storage/types.ts';
import { isTextPath, mimeTypeOf } from '#lib/fileTypes.ts';
import { ancestorDirs, normalizeProjectPath } from '#lib/paths.ts';
import { normalizeFolderPath } from './folderPaths';

export const MANIFEST_NAME = '.typlanets.json';
const PRELOAD_DIR = '.typlanets/preload/';
const MANIFEST_VERSION = 1;

export const ZIP_MAX_FILES = 2000;
export const ZIP_MAX_TOTAL_BYTES = 200 * 1024 * 1024; // 展開後 200 MB

export class ZipLimitError extends Error {}

export interface ImportedProject {
	name: string;
	files: ProjectFile[];
	preloadFiles: ProjectFile[];
	/** 空のフォルダ */
	folders: string[];
	preloadFolders: string[];
	entryFile?: string;
	mode?: EditorMode;
	slideAspect?: Project['slideAspect'];
	/** 一覧での整理用フォルダ（一括書き出しのときだけ入れる） */
	projectFolder?: string;
}

interface Manifest {
	version: number;
	name: string;
	entryFile: string;
	mode: EditorMode;
	slideAspect?: Project['slideAspect'];
	/** 一覧での整理用フォルダ（一括書き出しのときだけ入れる） */
	projectFolder?: string;
}

const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: false });

/** ファイル名・フォルダ名に使えない文字を置き換える */
export function safeFileName(name: string): string {
	const cleaned = name
		.replace(/[\\/:*?"<>|\u0000-\u001f\u007f]/g, '_')
		.replace(/^\.+/, '')
		.trim();
	return cleaned || t('無題のプロジェクト');
}

// zip の日時は 1980 年以降しか表せない
const toZipDate = (ms: number) => new Date(Math.max(ms || 0, Date.UTC(1980, 0, 2)));

function addFile(out: Zippable, path: string, file: ProjectFile) {
	if (file.kind === 'binary' && !file.content) throw new Error(`内容が読み込まれていません: ${file.path}`);
	const data = file.kind === 'text' ? encoder.encode(file.content) : file.content!;
	// 画像などはすでに圧縮されているので、そのまま格納する
	out[path] = [data, { level: file.kind === 'text' ? 6 : 0, mtime: toZipDate(file.updatedAt) }];
}

function addProject(out: Zippable, project: Project, prefix: string, withFolder = false) {
	const manifest: Manifest = {
		version: MANIFEST_VERSION,
		name: project.name,
		entryFile: project.entryFile,
		mode: project.mode === 'slide' ? 'slide' : 'pdf',
		...(project.slideAspect ? { slideAspect: project.slideAspect } : {}),
		...(withFolder && project.projectFolder ? { projectFolder: project.projectFolder } : {})
	};
	out[prefix + MANIFEST_NAME] = [encoder.encode(JSON.stringify(manifest, null, 2) + '\n'), { level: 6 }];
	for (const f of project.files) addFile(out, prefix + f.path, f);
	for (const f of project.preloadFiles ?? []) addFile(out, prefix + PRELOAD_DIR + f.path, f);
	for (const dir of emptyFolders(project.folders, project.files)) out[`${prefix}${dir}/`] = new Uint8Array(0);
	for (const dir of emptyFolders(project.preloadFolders, project.preloadFiles ?? [])) {
		out[`${prefix}${PRELOAD_DIR}${dir}/`] = new Uint8Array(0);
	}
}

/** 中身のない（ファイルもサブフォルダもない）フォルダだけを返す */
function emptyFolders(folders: string[] | undefined, files: ProjectFile[]): string[] {
	const list = folders ?? [];
	const occupied = new Set([...files.flatMap((f) => ancestorDirs(f.path)), ...list.flatMap((d) => ancestorDirs(d))]);
	return [...new Set(list)].filter((d) => !occupied.has(d));
}

/** 1 つのプロジェクトを zip にする */
export function buildProjectZip(project: Project): Uint8Array {
	const out: Zippable = {};
	addProject(out, project, '');
	return zipSync(out);
}

/** 複数のプロジェクトを、プロジェクトごとのフォルダに分けて 1 つの zip にする */
export function buildProjectsZip(projects: Project[]): Uint8Array {
	const out: Zippable = {};
	const used = new Set<string>();
	for (const project of projects) {
		const base = safeFileName(project.name);
		let folder = base;
		for (let i = 2; used.has(folder); i += 1) folder = `${base} (${i})`;
		used.add(folder);
		addProject(out, project, `${folder}/`, true);
	}
	return zipSync(out);
}

function parseManifest(data: Uint8Array): Partial<Manifest> {
	try {
		const raw = JSON.parse(decoder.decode(data)) as Record<string, unknown>;
		const out: Partial<Manifest> = {};
		if (typeof raw.name === 'string') out.name = raw.name.slice(0, 200);
		if (typeof raw.entryFile === 'string') out.entryFile = normalizeProjectPath(raw.entryFile) ?? undefined;
		if (raw.mode === 'slide' || raw.mode === 'pdf') out.mode = raw.mode;
		if (raw.slideAspect === '16:9' || raw.slideAspect === '4:3' || raw.slideAspect === 'custom') {
			out.slideAspect = raw.slideAspect;
		}
		if (typeof raw.projectFolder === 'string') out.projectFolder = normalizeFolderPath(raw.projectFolder.slice(0, 1000));
		return out;
	} catch {
		return {};
	}
}

const isJunk = (path: string) =>
	path.split('/').some((seg) => seg === '__MACOSX' || seg === '.DS_Store' || seg === 'Thumbs.db');

const dirOf = (path: string) => (path.includes('/') ? path.slice(0, path.lastIndexOf('/') + 1) : '');

/**
 * zip を読み、含まれるプロジェクトを返す（.typlanets.json ごとに 1 つ、なければ全体で 1 つ）。
 * fallbackName は設定がない zip のプロジェクト名（通常は zip のファイル名）。
 */
export function parseProjectZip(bytes: Uint8Array, fallbackName: string): ImportedProject[] {
	let count = 0;
	let total = 0;
	let raw: Record<string, Uint8Array>;
	try {
		raw = unzipSync(bytes, {
			filter(file) {
				const name = file.name.replace(/\\/g, '/');
				if (isJunk(name)) return false;
				count += 1;
				total += file.originalSize;
				if (count > ZIP_MAX_FILES) throw new ZipLimitError(t`ファイル数が上限（${ZIP_MAX_FILES} 個）を超えています。`);
				if (total > ZIP_MAX_TOTAL_BYTES) {
					throw new ZipLimitError(t`展開後のサイズが上限（${ZIP_MAX_TOTAL_BYTES / 1024 / 1024} MB）を超えています。`);
				}
				return true;
			}
		});
	} catch (err) {
		if (err instanceof ZipLimitError) throw err;
		throw new Error(t('zip ファイルを読み込めませんでした。壊れているか、対応していない形式です。'));
	}

	const entries = Object.entries(raw).map(([name, data]) => ({ path: name.replace(/\\/g, '/'), data }));
	if (entries.length === 0) throw new Error(t('zip の中にファイルがありません。'));

	// プロジェクトの根（.typlanets.json がある場所）を決める
	let roots = entries.filter((e) => e.path === MANIFEST_NAME || e.path.endsWith('/' + MANIFEST_NAME)).map((e) => dirOf(e.path));
	if (roots.length === 0) {
		// 設定のない zip: 全ファイルが 1 つのフォルダに入っていれば、そのフォルダを根とする
		const first = entries[0].path.split('/')[0];
		const wrapped = entries.every((e) => e.path.startsWith(first + '/'));
		roots = [wrapped ? first + '/' : ''];
	}
	// 長い（深い）根を優先して、各ファイルを 1 つのプロジェクトに割り当てる
	const sortedRoots = [...new Set(roots)].sort((a, b) => b.length - a.length);
	const groups = new Map<string, typeof entries>(sortedRoots.map((r) => [r, []]));
	for (const e of entries) {
		const root = sortedRoots.find((r) => e.path.startsWith(r));
		if (root !== undefined) groups.get(root)!.push(e);
	}

	const now = Date.now();
	const toFile = (path: string, data: Uint8Array): ProjectFile =>
		isTextPath(path)
			? { path, kind: 'text', content: decoder.decode(data), updatedAt: now }
			: { path, kind: 'binary', size: data.byteLength, content: data, mimeType: mimeTypeOf(path), updatedAt: now };

	const projects: ImportedProject[] = [];
	for (const root of [...groups.keys()].sort()) {
		const group = groups.get(root)!;
		let manifest: Partial<Manifest> = {};
		const files: ProjectFile[] = [];
		const preloadFiles: ProjectFile[] = [];
		const folders: string[] = [];
		const preloadFolders: string[] = [];
		for (const e of group) {
			const rel = e.path.slice(root.length);
			if (rel === MANIFEST_NAME) {
				manifest = parseManifest(e.data);
				continue;
			}
			const isDir = rel.endsWith('/');
			const isPreload = rel.startsWith(PRELOAD_DIR);
			const inner = isPreload ? rel.slice(PRELOAD_DIR.length) : rel;
			// 隠しファイル（.git など）と内部用フォルダは取り込まない
			if (inner.split('/').some((seg) => seg.startsWith('.'))) continue;
			const path = normalizeProjectPath(inner);
			if (!path) continue;
			if (isDir) (isPreload ? preloadFolders : folders).push(path);
			else (isPreload ? preloadFiles : files).push(toFile(path, e.data));
		}
		if (files.length === 0) continue;
		const folderName = root.replace(/\/$/, '').split('/').pop();
		projects.push({
			name: manifest.name || folderName || fallbackName,
			files,
			preloadFiles,
			folders,
			preloadFolders,
			entryFile: manifest.entryFile && files.some((f) => f.path === manifest.entryFile) ? manifest.entryFile : undefined,
			mode: manifest.mode,
			slideAspect: manifest.slideAspect,
			projectFolder: manifest.projectFolder
		});
	}
	if (projects.length === 0) throw new Error(t('zip の中に取り込めるファイルがありません。'));
	return projects;
}
