import { basename, dirname, isInside, reparent } from '#lib/paths.ts';

/** プロジェクト一覧のフォルダのパス（"親/子"）を整える。空なら undefined */
export function normalizeFolderPath(raw: string | undefined): string | undefined {
	const parts = (raw ?? '').split('/').map((s) => s.trim());
	return parts.filter(Boolean).join('/') || undefined;
}

/** 自分自身と祖先（"a/b" → ["a", "a/b"]） */
export function withAncestors(path: string): string[] {
	const parts = path.split('/');
	return parts.map((_, i) => parts.slice(0, i + 1).join('/'));
}

/** dir を取り除いたときの行き先。dir の中身は 1 つ上のフォルダに移る（'' はフォルダの外） */
export function liftOut(path: string, dir: string): string {
	const parent = dirname(dir);
	if (path === dir) return parent;
	if (!isInside(path, dir)) return path;
	return parent ? reparent(path, dir, parent) : path.slice(dir.length + 1);
}

/** 重複を除き、親の直後に子が来る順に並べる（祖先のフォルダも補う） */
export function sortFolders(paths: string[]): string[] {
	const compare = (a: string, b: string): number => {
		const x = a.split('/');
		const y = b.split('/');
		for (let i = 0; i < Math.min(x.length, y.length); i += 1) {
			const order = x[i].localeCompare(y[i], 'ja');
			if (order !== 0) return order;
		}
		return x.length - y.length;
	};
	return [...new Set(paths.filter(Boolean).flatMap(withAncestors))].sort(compare);
}

export interface FolderNode<T> {
	path: string;
	name: string;
	items: T[];
	children: FolderNode<T>[];
	/** サブフォルダも含めた件数 */
	total: number;
}

/** フォルダの一覧（sortFolders 済み）とプロジェクトから木を作る */
export function buildFolderTree<T extends { projectFolder?: string }>(folders: string[], items: T[], parent = ''): FolderNode<T>[] {
	return folders
		.filter((path) => dirname(path) === parent)
		.map((path) => {
			const own = items.filter((p) => p.projectFolder === path);
			const children = buildFolderTree(folders, items, path);
			const total = children.reduce((sum, c) => sum + c.total, own.length);
			return { path, name: basename(path), items: own, children, total };
		});
}
