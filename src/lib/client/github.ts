import { t } from '#lib/ui/i18n.svelte.ts';
import type { Project, ProjectFile } from '#lib/storage/index.ts';

export type AutoPushMode = 'inherit' | 'enabled' | 'disabled';
export type SyncStatus = 'synced' | 'dirty' | 'syncing' | 'conflict' | 'error';

export interface GitHubLinkInfo {
	id: string;
	resourceId: string;
	resourceType: 'project' | 'folder';
	githubRepoId: string;
	owner: string;
	repoName: string;
	branch: string;
	targetPath: string;
	autoPushMode: AutoPushMode;
	syncStatus: SyncStatus;
	lastCommitSha: string | null;
	lastSyncedAt: string | null;
	lastErrorMessage: string | null;
	createdAt: string;
	updatedAt: string;
}

export interface PushConflictInfo {
	reason: 'remote_ahead' | 'existing_files';
	message: string;
	remoteHeadSha: string;
	lastCommitSha: string | null;
	conflictingFiles: string[];
}

export type PushOutcome =
	| { kind: 'pushed' | 'no_changes'; link: GitHubLinkInfo | null; commitSha: string | null; commitUrl: string | null }
	| { kind: 'conflict'; conflict: PushConflictInfo; link: GitHubLinkInfo | null }
	| { kind: 'error'; message: string; busy: boolean };

export function effectiveAutoPush(link: GitHubLinkInfo | null, defaultAutoPush: boolean): boolean {
	if (!link) return false;
	if (link.autoPushMode === 'enabled') return true;
	if (link.autoPushMode === 'disabled') return false;
	return defaultAutoPush;
}

export function repoLabel(link: GitHubLinkInfo): string {
	return `${link.owner}/${link.repoName}`;
}

export function repoUrl(link: GitHubLinkInfo): string {
	const tree = link.targetPath ? `/tree/${encodeURIComponent(link.branch)}/${link.targetPath}` : '';
	return `https://github.com/${link.owner}/${link.repoName}${tree}`;
}

export const syncStatusLabel: Record<SyncStatus, string> = {
	synced: '同期済み',
	dirty: '未 Push の変更あり',
	syncing: 'Push 中',
	conflict: '競合あり',
	error: '同期エラー'
};

export const syncStatusTone: Record<SyncStatus, 'success' | 'warning' | 'accent' | 'danger'> = {
	synced: 'success',
	dirty: 'warning',
	syncing: 'accent',
	conflict: 'danger',
	error: 'danger'
};

/* ------------------------------------------------------------------ */
/* API                                                                 */
/* ------------------------------------------------------------------ */

async function readJson<T>(res: Response): Promise<T> {
	return (await res.json().catch(() => ({}))) as T;
}

export async function fetchLinks(): Promise<GitHubLinkInfo[]> {
	const res = await fetch('/api/github/links');
	if (!res.ok) return [];
	const data = await readJson<{ links?: GitHubLinkInfo[] }>(res);
	return data.links ?? [];
}

export async function fetchLink(resourceId: string): Promise<GitHubLinkInfo | null> {
	const res = await fetch(`/api/github/links?resourceId=${encodeURIComponent(resourceId)}`);
	if (!res.ok) return null;
	const data = await readJson<{ link?: GitHubLinkInfo | null }>(res);
	return data.link ?? null;
}

export async function patchLink(
	resourceId: string,
	patch: { autoPushMode?: AutoPushMode; markDirty?: boolean }
): Promise<GitHubLinkInfo> {
	const res = await fetch('/api/github/links', {
		method: 'PATCH',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ resourceId, ...patch })
	});
	const data = await readJson<{ link?: GitHubLinkInfo; error?: string }>(res);
	if (!res.ok || !data.link) throw new Error(data.error || `HTTP ${res.status}`);
	return data.link;
}

export async function deleteLink(resourceId: string): Promise<void> {
	const res = await fetch(`/api/github/links?resourceId=${encodeURIComponent(resourceId)}`, {
		method: 'DELETE'
	});
	if (!res.ok) {
		const data = await readJson<{ error?: string }>(res);
		throw new Error(data.error || `HTTP ${res.status}`);
	}
}

/* ------------------------------------------------------------------ */
/* Push                                                                */
/* ------------------------------------------------------------------ */

function bytesToBase64(bytes: Uint8Array): string {
	let binary = '';
	const chunk = 0x8000;
	for (let i = 0; i < bytes.length; i += chunk) {
		binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
	}
	return btoa(binary);
}

/** git の blob オブジェクト ID（sha1("blob <size>\0" + 内容)） */
export async function gitBlobSha(bytes: Uint8Array): Promise<string> {
	const header = new TextEncoder().encode(`blob ${bytes.byteLength}\0`);
	const buf = new Uint8Array(header.byteLength + bytes.byteLength);
	buf.set(header, 0);
	buf.set(bytes, header.byteLength);
	const digest = new Uint8Array(await crypto.subtle.digest('SHA-1', buf));
	return Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('');
}

async function toPushFile(f: ProjectFile) {
	if (f.kind === 'text') return { path: f.path, kind: 'text' as const, content: f.content };
	return {
		path: f.path,
		kind: 'binary' as const,
		content: bytesToBase64(f.content),
		sha: await gitBlobSha(f.content)
	};
}

/**
 * プロジェクトのファイル（プリロードは含めない）を紐づけ先リポジトリへ Push する。
 */
export async function pushProject(
	project: Pick<Project, 'id' | 'name' | 'files'>,
	options: { force?: boolean; commitMessage?: string } = {}
): Promise<PushOutcome> {
	try {
		const files = await Promise.all(project.files.map(toPushFile));
		const res = await fetch('/api/github/push', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({
				resourceId: project.id,
				projectName: project.name,
				commitMessage: options.commitMessage?.trim() || undefined,
				files,
				force: Boolean(options.force)
			})
		});

		const body = await readJson<{
			status?: 'pushed' | 'no_changes';
			syncing?: boolean;
			commitSha?: string;
			commitUrl?: string;
			link?: GitHubLinkInfo;
			conflict?: boolean;
			reason?: PushConflictInfo['reason'];
			message?: string;
			remoteHeadSha?: string;
			lastCommitSha?: string | null;
			conflictingFiles?: string[];
			error?: string;
		}>(res);

		if (res.status === 409 && body.conflict) {
			return {
				kind: 'conflict',
				link: body.link ?? null,
				conflict: {
					reason: body.reason ?? 'remote_ahead',
					message:
						body.message ?? t('リモートリポジトリに競合する変更があります。上書きして Push するか選択してください。'),
					remoteHeadSha: body.remoteHeadSha ?? '',
					lastCommitSha: body.lastCommitSha ?? null,
					conflictingFiles: body.conflictingFiles ?? []
				}
			};
		}

		if (!res.ok) {
			return {
				kind: 'error',
				message: body.error || body.message || t`Push に失敗しました (HTTP ${res.status})`,
				busy: Boolean(body.syncing)
			};
		}

		return {
			kind: body.status === 'no_changes' ? 'no_changes' : 'pushed',
			link: body.link ?? null,
			commitSha: body.commitSha ?? null,
			commitUrl: body.commitUrl ?? null
		};
	} catch (err) {
		return { kind: 'error', message: t`通信エラーが発生しました: ${String(err)}`, busy: false };
	}
}
