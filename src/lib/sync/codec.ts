import { t } from '#lib/ui/i18n.svelte.ts';
/**
 * 同期でサーバーに置くデータの形式。zip の中に item.json と、バイナリの本体（b/0, b/1, …）を入れる。
 * バックアップ用の projectZip と違い、隠しファイルや時刻も含めてそのまま戻せる。
 * 別の端末から届いたデータなので、読み込むときは形とパスを検証する。
 */
import { unzipSync, zipSync, type Zippable } from 'fflate';
import type { Project, ProjectFile } from '#lib/storage/types.ts';
import { normalizeProjectPath } from '#lib/paths.ts';

const MAX_UNPACKED_BYTES = 200 * 1024 * 1024;
const MAX_ENTRIES = 5000;
const ITEM = 'item.json';

const encoder = new TextEncoder();
const decoder = new TextDecoder();

const broken = () => new Error(t('同期データの形式が正しくありません。'));

function pack(build: (file: (f: ProjectFile) => unknown) => unknown): Uint8Array {
	const out: Zippable = {};
	let count = 0;
	const file = (f: ProjectFile) => {
		if (f.kind === 'text') return f;
		const name = `b/${count++}`;
		out[name] = [f.content, { level: 0 }];
		return { ...f, content: name };
	};
	out[ITEM] = [encoder.encode(JSON.stringify(build(file))), { level: 6 }];
	return zipSync(out);
}

function unpack(bytes: Uint8Array): { data: unknown; file: (raw: unknown) => ProjectFile } {
	let total = 0;
	let count = 0;
	const entries = unzipSync(bytes, {
		filter(f) {
			total += f.originalSize;
			count += 1;
			if (total > MAX_UNPACKED_BYTES || count > MAX_ENTRIES) throw broken();
			return true;
		}
	});
	if (!entries[ITEM]) throw broken();
	const file = (raw: unknown): ProjectFile => {
		const f = raw as Record<string, unknown> | null;
		if (!f || typeof f.path !== 'string' || normalizeProjectPath(f.path) !== f.path) throw broken();
		const updatedAt = typeof f.updatedAt === 'number' ? f.updatedAt : 0;
		if (f.kind === 'text' && typeof f.content === 'string') {
			return { path: f.path, kind: 'text', content: f.content, updatedAt };
		}
		const content = typeof f.content === 'string' ? entries[f.content] : undefined;
		if (f.kind !== 'binary' || !content) throw broken();
		return { path: f.path, kind: 'binary', content, mimeType: String(f.mimeType ?? ''), updatedAt };
	};
	return { data: JSON.parse(decoder.decode(entries[ITEM])), file };
}

export function encodeProject(project: Project): Uint8Array {
	return pack((file) => ({
		...project,
		files: project.files.map(file),
		preloadFiles: (project.preloadFiles ?? []).map(file)
	}));
}

export function decodeProject(bytes: Uint8Array, id: string): Project {
	const { data, file } = unpack(bytes);
	const p = data as Project | null;
	if (!p || p.id !== id || typeof p.name !== 'string' || typeof p.entryFile !== 'string') throw broken();
	if (!Array.isArray(p.files) || typeof p.updatedAt !== 'number') throw broken();
	const folders = (list: unknown) =>
		Array.isArray(list) ? list.filter((d): d is string => typeof d === 'string' && normalizeProjectPath(d) === d) : [];
	return {
		...p,
		files: p.files.map(file),
		preloadFiles: (p.preloadFiles ?? []).map(file),
		folders: folders(p.folders),
		preloadFolders: folders(p.preloadFolders)
	};
}

export function encodeTemplate(template: ProjectFile): Uint8Array {
	return pack((file) => file(template));
}

export function decodeTemplate(bytes: Uint8Array, path: string): ProjectFile {
	const { data, file } = unpack(bytes);
	const out = file(data);
	if (out.path !== path) throw broken();
	return out;
}

export function encodeFolders(folders: string[]): Uint8Array {
	return pack(() => folders);
}

export function decodeFolders(bytes: Uint8Array): string[] {
	const { data } = unpack(bytes);
	if (!Array.isArray(data)) throw broken();
	return data.filter((f): f is string => typeof f === 'string' && f.length <= 1000);
}
