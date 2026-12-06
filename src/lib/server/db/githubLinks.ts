import { env } from 'cloudflare:workers';

export type GitHubResourceType = 'project' | 'folder';
export type AutoPushMode = 'inherit' | 'enabled' | 'disabled';
export type SyncStatus = 'synced' | 'dirty' | 'syncing' | 'conflict' | 'error';

export interface GitHubLinkInfo {
	id: string;
	resourceId: string;
	resourceType: GitHubResourceType;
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

interface GitHubLinkRow {
	id: string;
	user_id: string;
	resource_id: string;
	resource_type: string;
	github_repo_id: string;
	owner: string;
	repo_name: string;
	branch: string;
	target_path: string;
	auto_push_mode: string;
	sync_status: string;
	last_commit_sha: string | null;
	last_synced_at: string | null;
	last_error_message: string | null;
	created_at: string;
	updated_at: string;
}

function mapGitHubLinkRow(row: GitHubLinkRow): GitHubLinkInfo {
	return {
		id: row.id,
		resourceId: row.resource_id,
		resourceType: (row.resource_type === 'folder' ? 'folder' : 'project') as GitHubResourceType,
		githubRepoId: row.github_repo_id,
		owner: row.owner,
		repoName: row.repo_name,
		branch: row.branch,
		targetPath: row.target_path,
		autoPushMode: (row.auto_push_mode === 'enabled' || row.auto_push_mode === 'disabled'
			? row.auto_push_mode
			: 'inherit') as AutoPushMode,
		syncStatus: (['synced', 'dirty', 'syncing', 'conflict', 'error'].includes(row.sync_status)
			? row.sync_status
			: 'dirty') as SyncStatus,
		lastCommitSha: row.last_commit_sha,
		lastSyncedAt: row.last_synced_at,
		lastErrorMessage: row.last_error_message,
		createdAt: row.created_at,
		updatedAt: row.updated_at
	};
}

export async function listGitHubLinks(userId: string): Promise<GitHubLinkInfo[]> {
	const result = await env.DB.prepare(
		`SELECT * FROM github_links WHERE user_id = ? ORDER BY updated_at DESC`
	)
		.bind(userId)
		.all<GitHubLinkRow>();

	return (result.results ?? []).map(mapGitHubLinkRow);
}

export async function getGitHubLinkByResource(
	userId: string,
	resourceId: string
): Promise<GitHubLinkInfo | null> {
	const row = await env.DB.prepare(
		`SELECT * FROM github_links WHERE user_id = ? AND resource_id = ?`
	)
		.bind(userId, resourceId)
		.first<GitHubLinkRow>();

	return row ? mapGitHubLinkRow(row) : null;
}

export async function upsertGitHubLink(params: {
	userId: string;
	resourceId: string;
	resourceType: GitHubResourceType;
	parentResourceId?: string | null;
	githubRepoId: string;
	owner: string;
	repoName: string;
	branch: string;
	targetPath: string;
}): Promise<GitHubLinkInfo> {
	// 親フォルダがすでにリポジトリ紐づけ済みの場合はネスト禁止
	if (params.parentResourceId) {
		const parentLink = await getGitHubLinkByResource(params.userId, params.parentResourceId);
		if (parentLink) {
			throw new Error(
				'親フォルダがすでに GitHub リポジトリと紐づけられているため、子リソースに別の紐づけは設定できません。'
			);
		}
	}

	const now = new Date().toISOString();
	const existing = await getGitHubLinkByResource(params.userId, params.resourceId);

	if (existing) {
		await env.DB.prepare(
			`UPDATE github_links
       SET resource_type = ?,
           github_repo_id = ?,
           owner = ?,
           repo_name = ?,
           branch = ?,
           target_path = ?,
           sync_status = 'dirty',
           last_commit_sha = NULL,
           last_error_message = NULL,
           updated_at = ?
       WHERE id = ? AND user_id = ?`
		)
			.bind(
				params.resourceType,
				params.githubRepoId,
				params.owner,
				params.repoName,
				params.branch,
				params.targetPath,
				now,
				existing.id,
				params.userId
			)
			.run();
	} else {
		const id = crypto.randomUUID();
		await env.DB.prepare(
			`INSERT INTO github_links (
        id, user_id, resource_id, resource_type,
        github_repo_id, owner, repo_name, branch, target_path,
        auto_push_mode, sync_status, last_commit_sha, last_synced_at, last_error_message,
        created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'inherit', 'dirty', NULL, NULL, NULL, ?, ?)`
		)
			.bind(
				id,
				params.userId,
				params.resourceId,
				params.resourceType,
				params.githubRepoId,
				params.owner,
				params.repoName,
				params.branch,
				params.targetPath,
				now,
				now
			)
			.run();
	}

	const saved = await getGitHubLinkByResource(params.userId, params.resourceId);
	if (!saved) {
		throw new Error('GitHub リポジトリ紐づけの保存に失敗しました。');
	}
	return saved;
}

export async function deleteGitHubLink(userId: string, resourceId: string): Promise<void> {
	await env.DB.prepare(`DELETE FROM github_links WHERE user_id = ? AND resource_id = ?`)
		.bind(userId, resourceId)
		.run();
}

export async function updateGitHubLinkSyncState(params: {
	userId: string;
	resourceId: string;
	syncStatus: SyncStatus;
	lastCommitSha?: string | null;
	lastSyncedAt?: string | null;
	lastErrorMessage?: string | null;
}): Promise<GitHubLinkInfo | null> {
	const now = new Date().toISOString();
	const current = await getGitHubLinkByResource(params.userId, params.resourceId);
	if (!current) return null;

	const nextCommitSha =
		params.lastCommitSha !== undefined ? params.lastCommitSha : current.lastCommitSha;
	const nextSyncedAt =
		params.lastSyncedAt !== undefined ? params.lastSyncedAt : current.lastSyncedAt;
	const nextErrorMessage =
		params.lastErrorMessage !== undefined ? params.lastErrorMessage : current.lastErrorMessage;

	await env.DB.prepare(
		`UPDATE github_links
     SET sync_status = ?,
         last_commit_sha = ?,
         last_synced_at = ?,
         last_error_message = ?,
         updated_at = ?
     WHERE id = ? AND user_id = ?`
	)
		.bind(
			params.syncStatus,
			nextCommitSha,
			nextSyncedAt,
			nextErrorMessage,
			now,
			current.id,
			params.userId
		)
		.run();

	return getGitHubLinkByResource(params.userId, params.resourceId);
}

export async function updateGitHubLinkSettings(params: {
	userId: string;
	resourceId: string;
	autoPushMode?: AutoPushMode;
	markDirty?: boolean;
}): Promise<GitHubLinkInfo | null> {
	const current = await getGitHubLinkByResource(params.userId, params.resourceId);
	if (!current) return null;

	const nextAutoPushMode = params.autoPushMode ?? current.autoPushMode;
	let nextSyncStatus = current.syncStatus;
	let nextErrorMessage = current.lastErrorMessage;

	if (params.markDirty && (current.syncStatus === 'synced' || current.syncStatus === 'error')) {
		nextSyncStatus = 'dirty';
		nextErrorMessage = null;
	}

	if (
		nextAutoPushMode === current.autoPushMode &&
		nextSyncStatus === current.syncStatus &&
		nextErrorMessage === current.lastErrorMessage
	) {
		return current;
	}

	const now = new Date().toISOString();
	await env.DB.prepare(
		`UPDATE github_links
     SET auto_push_mode = ?,
         sync_status = ?,
         last_error_message = ?,
         updated_at = ?
     WHERE id = ? AND user_id = ?`
	)
		.bind(
			nextAutoPushMode,
			nextSyncStatus,
			nextErrorMessage,
			now,
			current.id,
			params.userId
		)
		.run();

	return getGitHubLinkByResource(params.userId, params.resourceId);
}
