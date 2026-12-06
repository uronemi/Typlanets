import { t } from '#lib/ui/i18n.svelte.ts';
import { projectRepo, type ProjectFile } from '#lib/storage/index.ts';
import { isTextPath, mimeTypeOf } from '#lib/fileTypes.ts';
import { normalizeProjectPath } from '#lib/paths.ts';
import { extractTarGz } from './tarball';

const IMPORT_MAX_FILES = 500;
const IMPORT_MAX_TOTAL_BYTES = 60 * 1024 * 1024; // 展開後 60 MB

const decoder = new TextDecoder('utf-8', { fatal: false });

export async function fetchAndCreateProjectFromGitHub(params: {
	repo: string;
	branch?: string | null;
	path?: string | null;
	preferredMain?: string | null;
}): Promise<string> {
	const search = new URLSearchParams();
	search.set('repo', params.repo);
	if (params.branch) search.set('branch', params.branch);
	if (params.path) search.set('path', params.path);

	const res = await fetch(`/api/github/import?${search.toString()}`);
	if (!res.ok || !res.body) {
		const errBody = (await res.json().catch(() => null)) as { message?: string } | null;
		throw new Error(errBody?.message || t`インポートに失敗しました (HTTP ${res.status})`);
	}

	const repoName = res.headers.get('X-Import-Repo') ?? 'GitHub project';
	const owner = res.headers.get('X-Import-Owner') ?? '';
	const subpath = decodeURIComponent(res.headers.get('X-Import-Path') ?? '');

	const entries = await extractTarGz(res.body, {
		stripFirstComponent: true,
		subpath,
		maxFiles: IMPORT_MAX_FILES,
		maxTotalBytes: IMPORT_MAX_TOTAL_BYTES
	});

	if (entries.length === 0) {
		throw new Error(
			subpath ? t`指定パス "${subpath}" にファイルが見つかりません。` : t('リポジトリ内にファイルがありません。')
		);
	}

	const now = Date.now();
	const initialFiles: ProjectFile[] = [];
	for (const entry of entries) {
		const path = normalizeProjectPath(entry.path);
		if (!path) continue;
		initialFiles.push(
			isTextPath(path)
				? { path, kind: 'text', content: decoder.decode(entry.data), updatedAt: now }
				: { path, kind: 'binary', content: entry.data, mimeType: mimeTypeOf(path), updatedAt: now }
		);
	}

	const suggestedName = subpath
		? `${repoName} (${subpath.split('/').pop()})`
		: owner
			? `${owner}/${repoName}`
			: repoName;

	// projectRepo.createProject が main.typ → 最初の .typ の優先順で entryFile を自動設定する
	const project = await projectRepo.createProject(suggestedName, initialFiles);

	// URL で ?main=... が明示指定されていた場合のみ entryFile を上書き
	const preferredMain = params.preferredMain ? normalizeProjectPath(params.preferredMain) : null;
	if (
		preferredMain &&
		preferredMain !== project.entryFile &&
		project.files.some((f) => f.kind === 'text' && f.path === preferredMain)
	) {
		project.entryFile = preferredMain;
		await projectRepo.saveProject(project);
	}

	return project.id;
}
