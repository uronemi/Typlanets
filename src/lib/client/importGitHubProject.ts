import { projectRepo, type ProjectFile } from '../../lib/storage';
import type { GitHubImportResult } from '../../lib/server/github';

function base64ToUint8Array(base64: string): Uint8Array {
	const binary = atob(base64);
	const bytes = new Uint8Array(binary.length);
	for (let i = 0; i < binary.length; i++) {
		bytes[i] = binary.charCodeAt(i);
	}
	return bytes;
}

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
	if (!res.ok) {
		const errBody = (await res.json().catch(() => null)) as { message?: string } | null;
		throw new Error(errBody?.message || `インポートに失敗しました (HTTP ${res.status})`);
	}

	const data = (await res.json()) as GitHubImportResult;
	const now = Date.now();

	const initialFiles: ProjectFile[] = data.files.map((f) =>
		f.kind === 'text'
			? {
					path: f.path,
					kind: 'text',
					content: f.content,
					updatedAt: now
				}
			: {
					path: f.path,
					kind: 'binary',
					content: base64ToUint8Array(f.content),
					mimeType: f.mimeType ?? 'application/octet-stream',
					updatedAt: now
				}
	);

	// projectRepo.createProject が main.typ → 最初の .typ の優先順で entryFile を自動設定する
	const project = await projectRepo.createProject(data.suggestedProjectName, initialFiles);

	// URL で ?main=... が明示指定されていた場合のみ entryFile を上書き
	const preferredMain = params.preferredMain?.trim();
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