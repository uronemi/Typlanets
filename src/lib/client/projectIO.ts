/**
 * プロジェクトの作成・読み込み・書き出し（UI の状態に依存しない処理）。
 * 画面遷移や通知は呼び出し側で行う。
 */
import { t } from '#lib/ui/i18n.svelte.ts';
import { open } from '@tauri-apps/plugin-dialog';
import { projectRepo, fsRepo, loadBinaries, type EditorMode } from '#lib/storage/index.ts';
import { buildFontPreamble } from '#lib/fontCatalog.ts';
import { preferences } from '#lib/client/preferences.svelte.ts';
import { buildProjectZip, buildProjectsZip, parseProjectZip, safeFileName } from '#lib/client/projectZip.ts';
import { downloadBytes } from '#lib/client/download.ts';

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
	return created.id;
}

/** OS のダイアログでフォルダを選び、プロジェクトとして開く。キャンセルなら null */
export async function openFolderProject(): Promise<string | null> {
	const picked = await open({ directory: true, multiple: false });
	if (typeof picked !== 'string') return null;
	return (await fsRepo.openFolder(picked)).id;
}

/** OS のダイアログで .typ ファイルを選び、そのフォルダをプロジェクトとして開く（選んだファイルが起点） */
export async function openTypFileProject(): Promise<string | null> {
	const picked = await open({ multiple: false, filters: [{ name: 'Typst', extensions: ['typ'] }] });
	if (typeof picked !== 'string') return null;
	const i = Math.max(picked.lastIndexOf('/'), picked.lastIndexOf('\\'));
	const dir = picked.slice(0, i);
	const name = picked.slice(i + 1);
	return (await fsRepo.openFolder(dir, { entryFile: name })).id;
}

/** 「このアプリで開く」で渡されたフォルダ・.typ ファイルをプロジェクトとして開き、id を返す */
export async function openTargetProject(target: { path: string; isDir: boolean }): Promise<string> {
	if (target.isDir) return (await fsRepo.openFolder(target.path)).id;
	const i = Math.max(target.path.lastIndexOf('/'), target.path.lastIndexOf('\\'));
	return (await fsRepo.openFolder(target.path.slice(0, i), { entryFile: target.path.slice(i + 1) })).id;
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
	return ids;
}

export async function exportProjectZip(id: string): Promise<void> {
	const full = await projectRepo.getProject(id);
	if (!full) return;
	downloadBytes(buildProjectZip(await loadBinaries(full)), `${safeFileName(full.name)}.zip`);
}

/** すべてのプロジェクトを 1 つの zip にして保存する。書き出した件数を返す */
export async function exportAllProjectsZip(ids: string[]): Promise<number> {
	const all = (await Promise.all(ids.map((id) => projectRepo.getProject(id)))).filter((p) => p !== null);
	if (all.length === 0) return 0;
	const date = new Date().toLocaleDateString('sv-SE'); // YYYY-MM-DD
	downloadBytes(buildProjectsZip(await Promise.all(all.map(loadBinaries))), `typlanets-backup-${date}.zip`);
	return all.length;
}
