/**
 * プロジェクトの作成・読み込み・書き出し（UI の状態に依存しない処理）。
 * 画面遷移や通知は呼び出し側で行う。
 */
import { t } from '#lib/ui/i18n.svelte.ts';
import { projectRepo, type EditorMode, type ProjectFile } from '#lib/storage/index.ts';
import { buildFontPreamble } from '#lib/fontCatalog.ts';
import { preferences } from '#lib/client/preferences.svelte.ts';
import { browserFileToProjectFile } from '#lib/preloadFiles.ts';
import { normalizeProjectPath } from '#lib/paths.ts';
import { buildProjectZip, buildProjectsZip, parseProjectZip, safeFileName } from '#lib/client/projectZip.ts';
import { downloadBytes } from '#lib/client/download.ts';

/** ブラウザのストレージが勝手に消されないよう、永続化を（まだなら）お願いする */
export async function requestPersistence(): Promise<void> {
	try {
		if (navigator.storage?.persist && !(await navigator.storage.persisted())) {
			await navigator.storage.persist();
		}
	} catch {}
}

/** 空のプロジェクトを作り、その id を返す */
export async function createBlankProject(params: { name: string; mode: EditorMode; folder?: string }): Promise<string> {
	// main.typ には既定フォントの指定を書く（すべて「指定しない」なら省く）
	const preamble = buildFontPreamble(preferences.defaultFonts);
	// スライドは本文がないと指定が 1 枚目に入ってしまうので、見出しも書いておく
	const body = params.mode === 'slide' ? `= ${t('スライド {n}', { n: 1 })}` : '';
	const content = [preamble, body].filter(Boolean).join('\n\n');
	const created = await projectRepo.createProject(
		params.name.trim() || t('無題のプロジェクト'),
		[{ path: 'main.typ', kind: 'text', content: content ? `${content}\n` : '', updatedAt: Date.now() }],
		{
			mode: params.mode,
			slideAspect: params.mode === 'slide' ? '16:9' : undefined,
			entryFile: 'main.typ',
			projectFolder: params.folder || undefined
		}
	);
	requestPersistence();
	return created.id;
}

/** 単一の .typ ファイルからプロジェクトを作る */
export async function createProjectFromTypFile(file: File): Promise<string> {
	const path = normalizeProjectPath(file.name) ?? 'main.typ';
	const created = await projectRepo.createProject(file.name.replace(/\.typ$/i, '') || t('読み込んだドキュメント'), [
		{ path, kind: 'text', content: await file.text(), updatedAt: Date.now() }
	]);
	requestPersistence();
	return created.id;
}

/** フォルダ選択（webkitdirectory）で得たファイル群からプロジェクトを作る。読み込めるファイルがなければ null */
export async function createProjectFromFolder(list: File[]): Promise<string | null> {
	let folderName = t('読み込んだフォルダ');
	const files: ProjectFile[] = [];
	for (const file of list) {
		const rel = file.webkitRelativePath || file.name;
		const parts = rel.split('/');
		if (parts.length > 1) folderName = parts[0];
		const inner = parts.length > 1 ? parts.slice(1).join('/') : file.name;
		// .git などの隠しファイル・フォルダは読み込まない
		if (inner.split('/').some((seg) => seg.startsWith('.'))) continue;
		const path = normalizeProjectPath(inner);
		if (!path) continue;
		files.push(await browserFileToProjectFile(file, path));
	}
	if (files.length === 0) return null;
	const created = await projectRepo.createProject(folderName, files);
	requestPersistence();
	return created.id;
}

/** バックアップ zip（単一プロジェクト／すべて）からプロジェクトを復元し、作った id を返す */
export async function createProjectsFromZip(file: File): Promise<string[]> {
	const imported = parseProjectZip(new Uint8Array(await file.arrayBuffer()), file.name.replace(/\.zip$/i, ''));
	const ids: string[] = [];
	for (const p of imported) {
		const created = await projectRepo.createProject(p.name, p.files, {
			mode: p.mode,
			slideAspect: p.slideAspect,
			entryFile: p.entryFile,
			preloadFiles: p.preloadFiles,
			folders: p.folders,
			preloadFolders: p.preloadFolders,
			projectFolder: p.projectFolder
		});
		ids.push(created.id);
	}
	requestPersistence();
	return ids;
}

export async function exportProjectZip(id: string): Promise<void> {
	const full = await projectRepo.getProject(id);
	if (!full) return;
	downloadBytes(buildProjectZip(full), `${safeFileName(full.name)}.zip`, 'application/zip');
}

/** すべてのプロジェクトを 1 つの zip にして保存する。書き出した件数を返す */
export async function exportAllProjectsZip(ids: string[]): Promise<number> {
	const all = (await Promise.all(ids.map((id) => projectRepo.getProject(id)))).filter((p) => p !== null);
	if (all.length === 0) return 0;
	const date = new Date().toLocaleDateString('sv-SE'); // YYYY-MM-DD
	downloadBytes(buildProjectsZip(all), `typlanets-backup-${date}.zip`, 'application/zip');
	return all.length;
}
