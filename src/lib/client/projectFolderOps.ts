/**
 * プロジェクト一覧のフォルダ操作（ダイアログでの確認と、プロジェクトの付け替え）。
 * 一覧の再読み込みは呼び出し側で行う（変更があれば true を返す）。
 */
import { t } from '#lib/ui/i18n.svelte.ts';
import { projectRepo, type ProjectSummary } from '#lib/storage/index.ts';
import { dialogs } from '#lib/ui/dialogs.svelte.ts';
import { liftOut, normalizeFolderPath } from '#lib/client/folderPaths.ts';
import { projectFolders } from '#lib/client/projectFolders.svelte.ts';
import { basename, isInside, reparent } from '#lib/paths.ts';

function validateFolder({ parent = '', current }: { parent?: string; current?: string } = {}) {
	return (raw: string) => {
		const name = normalizeFolderPath(raw);
		if (!name) return t('名前を入力してください。');
		if (name.split('/').some((part) => part.length > 100)) return t('100 文字以内で入力してください。');
		const path = parent ? `${parent}/${name}` : name;
		if (path === current) return null;
		if (current && isInside(path, current)) return t('フォルダを自分自身の中には移動できません。');
		if (projectFolders.list.includes(path)) return t('同じ名前のフォルダがすでにあります。');
		return null;
	};
}

/** dir 以下（サブフォルダも含む）にあるプロジェクトのフォルダを付け替える */
async function relocateProjects(projects: ProjectSummary[], dir: string, to: (folder: string) => string) {
	for (const folder of projectFolders.list.filter((f) => isInside(f, dir))) {
		const ids = projects.filter((p) => p.projectFolder === folder).map((p) => p.id);
		if (ids.length > 0) await projectRepo.setProjectFolder(ids, to(folder) || undefined);
	}
}

/** フォルダ名を尋ねて追加する */
export async function promptNewFolder(parent = ''): Promise<boolean> {
	const name = await dialogs.prompt({
		title: t('新しいフォルダ'),
		message: parent ? t`「${parent}」の中に作成します。` : t('プロジェクトを整理するためのフォルダです。'),
		label: t('フォルダ名'),
		confirmLabel: t('作成'),
		validate: validateFolder({ parent })
	});
	const path = normalizeFolderPath(`${parent}/${name ?? ''}`);
	if (name === null || !path) return false;
	projectFolders.add(path);
	return true;
}

export async function promptRenameFolder(from: string, projects: ProjectSummary[]): Promise<boolean> {
	const raw = await dialogs.prompt({
		title: t('フォルダの名前を変更'),
		label: t('フォルダ名（「/」で場所も変更できます）'),
		defaultValue: from,
		selectRange: [from.length - basename(from).length, from.length],
		confirmLabel: t('変更'),
		validate: validateFolder({ current: from })
	});
	const to = normalizeFolderPath(raw ?? '');
	if (!to || to === from) return false;
	await relocateProjects(projects, from, (folder) => reparent(folder, from, to));
	projectFolders.rename(from, to);
	return true;
}

/** フォルダを削除する。中身は削除せず、ひとつ上の階層へ移す */
export async function confirmRemoveFolder(path: string, projects: ProjectSummary[]): Promise<boolean> {
	const count = projects.filter((p) => p.projectFolder && isInside(p.projectFolder, path)).length;
	const hasChildren = projectFolders.list.some((f) => f !== path && isInside(f, path));
	const parent = liftOut(path, path);
	const contents = [count > 0 && t`${count} 件のプロジェクト`, hasChildren && t('サブフォルダ')].filter(Boolean).join(t('と'));
	const ok = await dialogs.confirm({
		title: t`フォルダ「${basename(path)}」を削除しますか？`,
		message: contents ? t`中の${contents}は削除されず、${parent ? t`「${parent}」` : t('フォルダの外')}に移ります。` : t('空のフォルダです。'),
		confirmLabel: t('削除'),
		danger: true
	});
	if (!ok) return false;
	await relocateProjects(projects, path, (folder) => liftOut(folder, path));
	projectFolders.remove(path);
	return true;
}

/** プロジェクトを別のフォルダへ移す（'' はフォルダの外） */
export async function moveProjectToFolder(id: string, folder: string, projects: ProjectSummary[]): Promise<boolean> {
	const target = projects.find((p) => p.id === id);
	if (!target || (target.projectFolder ?? '') === folder) return false;
	await projectRepo.setProjectFolder([id], folder || undefined);
	if (folder) projectFolders.expand(folder);
	return true;
}
