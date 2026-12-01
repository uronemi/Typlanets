import { env } from 'cloudflare:workers';
import { decryptSecret, encryptSecret } from './crypto';

const DEFAULT_LOCAL_USER_ID = 'local-user';

export interface UserSettingsInfo {
	defaultAutoPush: boolean;
	defaultFontFamily: string | null;
}

export interface GitHubConnectionInfo {
	connected: boolean;
	githubUsername: string | null;
	avatarUrl: string | null;
	defaultAutoPush: boolean;
}

interface GitHubTokenRow {
	user_id: string;
	github_user_id: string;
	github_username: string;
	access_token_enc: string;
	refresh_token_enc: string | null;
	access_expires_at: string | null;
	refresh_expires_at: string | null;
	key_version: number;
	updated_at: string;
}

interface GitHubRefreshResponse {
	access_token?: string;
	refresh_token?: string;
	expires_in?: number;
	refresh_token_expires_in?: number;
	error?: string;
	error_description?: string;
}

export function normalizeDefaultFontFamily(raw: unknown): string | null {
	if (raw === null || raw === undefined) return null;
	if (typeof raw !== 'string') {
		throw new Error('フォント名は文字列で指定してください。');
	}
	const trimmed = raw.trim();
	if (trimmed.length === 0) return null;
	if (trimmed.length > 100) {
		throw new Error('フォント名は 100 文字以内で指定してください。');
	}
	if (/["\\\r\n\0]/.test(trimmed)) {
		throw new Error('フォント名に使用できない文字（ダブルクォート・バックスラッシュ・改行）が含まれています。');
	}
	return trimmed;
}

export async function ensureCurrentUser(): Promise<string> {
	const now = new Date().toISOString();
	await env.DB.prepare(
		`INSERT OR IGNORE INTO users (id, username, avatar_url, created_at)
     VALUES (?, ?, NULL, ?)`
	)
		.bind(DEFAULT_LOCAL_USER_ID, 'Local User', now)
		.run();

	await env.DB.prepare(
		`INSERT OR IGNORE INTO user_settings (user_id, github_default_auto_push, default_font_family, updated_at)
     VALUES (?, 0, NULL, ?)`
	)
		.bind(DEFAULT_LOCAL_USER_ID, now)
		.run();

	return DEFAULT_LOCAL_USER_ID;
}

export async function upsertGitHubUser(params: {
	githubUserId: string;
	githubUsername: string;
	avatarUrl: string | null;
}): Promise<string> {
	const existing = await env.DB.prepare(
		`SELECT id FROM users WHERE github_user_id = ?`
	)
		.bind(params.githubUserId)
		.first<{ id: string }>();

	const now = new Date().toISOString();

	if (existing) {
		await env.DB.prepare(
			`UPDATE users SET username = ?, avatar_url = ? WHERE id = ?`
		)
			.bind(params.githubUsername, params.avatarUrl, existing.id)
			.run();
		return existing.id;
	}

	const userId = crypto.randomUUID();
	await env.DB.batch([
		env.DB.prepare(
			`INSERT INTO users (id, github_user_id, username, avatar_url, created_at)
       VALUES (?, ?, ?, ?, ?)`
		).bind(userId, params.githubUserId, params.githubUsername, params.avatarUrl, now),
		env.DB.prepare(
			`INSERT OR IGNORE INTO user_settings (user_id, github_default_auto_push, default_font_family, updated_at)
       VALUES (?, 0, NULL, ?)`
		).bind(userId, now),
		// 既存の local-user に保存されていたリンクがあれば初回ログインユーザーへ引き継ぐ
		env.DB.prepare(`UPDATE github_links SET user_id = ? WHERE user_id = ?`).bind(
			userId,
			DEFAULT_LOCAL_USER_ID
		)
	]);

	return userId;
}

export async function getUserSettings(userId: string): Promise<UserSettingsInfo> {
	const row = await env.DB.prepare(
		`SELECT github_default_auto_push, default_font_family FROM user_settings WHERE user_id = ?`
	)
		.bind(userId)
		.first<{ github_default_auto_push: number; default_font_family: string | null }>();

	return {
		defaultAutoPush: Boolean(row?.github_default_auto_push),
		defaultFontFamily: row?.default_font_family ?? null
	};
}

export async function updateUserSettings(
	userId: string,
	params: {
		defaultAutoPush?: boolean;
		defaultFontFamily?: string | null;
	}
): Promise<UserSettingsInfo> {
	const current = await getUserSettings(userId);
	const nextAutoPush =
		params.defaultAutoPush !== undefined ? Boolean(params.defaultAutoPush) : current.defaultAutoPush;
	const nextFontFamily =
		params.defaultFontFamily !== undefined
			? normalizeDefaultFontFamily(params.defaultFontFamily)
			: current.defaultFontFamily;

	const now = new Date().toISOString();
	await env.DB.prepare(
		`INSERT INTO user_settings (user_id, github_default_auto_push, default_font_family, updated_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET
       github_default_auto_push = excluded.github_default_auto_push,
       default_font_family = excluded.default_font_family,
       updated_at = excluded.updated_at`
	)
		.bind(userId, nextAutoPush ? 1 : 0, nextFontFamily, now)
		.run();

	return {
		defaultAutoPush: nextAutoPush,
		defaultFontFamily: nextFontFamily
	};
}

export async function saveGitHubConnection(params: {
	userId: string;
	githubUserId: string;
	githubUsername: string;
	avatarUrl: string | null;
	accessToken: string;
	refreshToken: string | null;
	accessExpiresAt: string | null;
	refreshExpiresAt: string | null;
}): Promise<void> {
	const now = new Date().toISOString();
	const accessTokenEnc = await encryptSecret(params.accessToken, env.TOKEN_ENCRYPTION_KEY);
	const refreshTokenEnc = params.refreshToken
		? await encryptSecret(params.refreshToken, env.TOKEN_ENCRYPTION_KEY)
		: null;

	await env.DB.batch([
		env.DB.prepare(`UPDATE users SET avatar_url = ? WHERE id = ?`).bind(
			params.avatarUrl,
			params.userId
		),
		env.DB.prepare(
			`INSERT INTO github_tokens (
        user_id, github_user_id, github_username,
        access_token_enc, refresh_token_enc,
        access_expires_at, refresh_expires_at,
        key_version, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)
      ON CONFLICT(user_id) DO UPDATE SET
        github_user_id = excluded.github_user_id,
        github_username = excluded.github_username,
        access_token_enc = excluded.access_token_enc,
        refresh_token_enc = excluded.refresh_token_enc,
        access_expires_at = excluded.access_expires_at,
        refresh_expires_at = excluded.refresh_expires_at,
        updated_at = excluded.updated_at`
		).bind(
			params.userId,
			params.githubUserId,
			params.githubUsername,
			accessTokenEnc,
			refreshTokenEnc,
			params.accessExpiresAt,
			params.refreshExpiresAt,
			now
		)
	]);
}

export async function removeGitHubConnection(userId: string): Promise<void> {
	await env.DB.batch([
		env.DB.prepare(`DELETE FROM github_tokens WHERE user_id = ?`).bind(userId),
		env.DB.prepare(`UPDATE users SET avatar_url = NULL WHERE id = ?`).bind(userId)
	]);
}

export async function getGitHubConnectionStatus(userId: string): Promise<GitHubConnectionInfo> {
	const tokenRow = await env.DB.prepare(
		`SELECT github_username FROM github_tokens WHERE user_id = ?`
	)
		.bind(userId)
		.first<{ github_username: string }>();

	const userRow = await env.DB.prepare(`SELECT avatar_url FROM users WHERE id = ?`)
		.bind(userId)
		.first<{ avatar_url: string | null }>();

	const settings = await getUserSettings(userId);

	return {
		connected: Boolean(tokenRow),
		githubUsername: tokenRow?.github_username ?? null,
		avatarUrl: tokenRow ? (userRow?.avatar_url ?? null) : null,
		defaultAutoPush: settings.defaultAutoPush
	};
}

export async function updateDefaultAutoPush(userId: string, enabled: boolean): Promise<void> {
	await updateUserSettings(userId, { defaultAutoPush: enabled });
}

export async function getValidGitHubAccessToken(userId: string): Promise<string> {
	const row = await env.DB.prepare(`SELECT * FROM github_tokens WHERE user_id = ?`)
		.bind(userId)
		.first<GitHubTokenRow>();

	if (!row) {
		throw new Error('GitHub アカウントが連携されていません。');
	}

	const expiresAtMs = row.access_expires_at ? Date.parse(row.access_expires_at) : null;
	if (!expiresAtMs || expiresAtMs - Date.now() > 60_000) {
		return decryptSecret(row.access_token_enc, env.TOKEN_ENCRYPTION_KEY);
	}

	if (!row.refresh_token_enc) {
		throw new Error('GitHub トークンの有効期限が切れました。再連携してください。');
	}

	const refreshToken = await decryptSecret(row.refresh_token_enc, env.TOKEN_ENCRYPTION_KEY);
	const res = await fetch('https://github.com/login/oauth/access_token', {
		method: 'POST',
		headers: {
			Accept: 'application/json',
			'Content-Type': 'application/json',
			'User-Agent': 'typlanets-app'
		},
		body: JSON.stringify({
			client_id: env.GITHUB_CLIENT_ID,
			client_secret: env.GITHUB_CLIENT_SECRET,
			grant_type: 'refresh_token',
			refresh_token: refreshToken
		})
	});

	const data = (await res.json()) as GitHubRefreshResponse;
	if (!res.ok || !data.access_token) {
		throw new Error(
			`GitHub トークンの更新に失敗しました（${data.error_description ?? data.error ?? res.status}）。再連携してください。`
		);
	}

	const nowMs = Date.now();
	const newAccessExpiresAt = data.expires_in
		? new Date(nowMs + data.expires_in * 1000).toISOString()
		: null;
	const newRefreshExpiresAt = data.refresh_token_expires_in
		? new Date(nowMs + data.refresh_token_expires_in * 1000).toISOString()
		: row.refresh_expires_at;

	const newAccessEnc = await encryptSecret(data.access_token, env.TOKEN_ENCRYPTION_KEY);
	const newRefreshEnc = data.refresh_token
		? await encryptSecret(data.refresh_token, env.TOKEN_ENCRYPTION_KEY)
		: row.refresh_token_enc;

	await env.DB.prepare(
		`UPDATE github_tokens
     SET access_token_enc = ?,
         refresh_token_enc = ?,
         access_expires_at = ?,
         refresh_expires_at = ?,
         updated_at = ?
     WHERE user_id = ?`
	)
		.bind(
			newAccessEnc,
			newRefreshEnc,
			newAccessExpiresAt,
			newRefreshExpiresAt,
			new Date(nowMs).toISOString(),
			userId
		)
		.run();

	return data.access_token;
}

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

export interface ResidentFontInfo {
	id: string;
	userId: string;
	sourceType: 'catalog' | 'upload';
	catalogId: string | null;
	catalogVersion: string | null;
	familyName: string;
	displayLabel: string;
	fileName: string | null;
	r2Key: string | null;
	byteSize: number;
	createdAt: string;
}

interface ResidentFontRow {
	id: string;
	user_id: string;
	source_type: string;
	catalog_id: string | null;
	catalog_version: string | null;
	family_name: string;
	display_label: string;
	file_name: string | null;
	r2_key: string | null;
	byte_size: number;
	created_at: string;
}

function mapResidentFontRow(row: ResidentFontRow): ResidentFontInfo {
	return {
		id: row.id,
		userId: row.user_id,
		sourceType: row.source_type === 'upload' ? 'upload' : 'catalog',
		catalogId: row.catalog_id,
		catalogVersion: row.catalog_version,
		familyName: row.family_name,
		displayLabel: row.display_label,
		fileName: row.file_name,
		r2Key: row.r2_key,
		byteSize: row.byte_size,
		createdAt: row.created_at
	};
}

export async function listUserResidentFonts(userId: string): Promise<ResidentFontInfo[]> {
	const res = await env.DB.prepare(
		`SELECT * FROM user_resident_fonts WHERE user_id = ? ORDER BY created_at ASC`
	)
		.bind(userId)
		.all<ResidentFontRow>();

	return (res.results ?? []).map(mapResidentFontRow);
}

export async function getUserResidentFontById(
	userId: string,
	id: string
): Promise<ResidentFontInfo | null> {
	const row = await env.DB.prepare(
		`SELECT * FROM user_resident_fonts WHERE id = ? AND user_id = ?`
	)
		.bind(id, userId)
		.first<ResidentFontRow>();

	return row ? mapResidentFontRow(row) : null;
}

export async function getUserUploadedFontTotalBytes(userId: string): Promise<number> {
	const row = await env.DB.prepare(
		`SELECT COALESCE(SUM(byte_size), 0) AS total
     FROM user_resident_fonts
     WHERE user_id = ? AND source_type = 'upload'`
	)
		.bind(userId)
		.first<{ total: number }>();

	return Number(row?.total ?? 0);
}

export async function upsertCatalogResidentFont(params: {
	userId: string;
	catalogId: string;
	catalogVersion: string;
	familyName: string;
	displayLabel: string;
}): Promise<ResidentFontInfo> {
	const existing = await env.DB.prepare(
		`SELECT * FROM user_resident_fonts
     WHERE user_id = ? AND source_type = 'catalog' AND catalog_id = ?`
	)
		.bind(params.userId, params.catalogId)
		.first<ResidentFontRow>();

	if (existing) {
		return mapResidentFontRow(existing);
	}

	const id = crypto.randomUUID();
	const now = new Date().toISOString();
	await env.DB.prepare(
		`INSERT INTO user_resident_fonts (
      id, user_id, source_type, catalog_id, catalog_version,
      family_name, display_label, file_name, r2_key, byte_size, created_at
    ) VALUES (?, ?, 'catalog', ?, ?, ?, ?, NULL, NULL, 0, ?)`
	)
		.bind(
			id,
			params.userId,
			params.catalogId,
			params.catalogVersion,
			params.familyName,
			params.displayLabel,
			now
		)
		.run();

	const created = await getUserResidentFontById(params.userId, id);
	if (!created) throw new Error('常駐フォントの登録に失敗しました。');
	return created;
}

export async function insertUploadedResidentFont(params: {
	id: string;
	userId: string;
	familyName: string;
	displayLabel: string;
	fileName: string;
	r2Key: string;
	byteSize: number;
}): Promise<ResidentFontInfo> {
	const now = new Date().toISOString();
	await env.DB.prepare(
		`INSERT INTO user_resident_fonts (
      id, user_id, source_type, catalog_id, catalog_version,
      family_name, display_label, file_name, r2_key, byte_size, created_at
    ) VALUES (?, ?, 'upload', NULL, NULL, ?, ?, ?, ?, ?, ?)`
	)
		.bind(
			params.id,
			params.userId,
			params.familyName,
			params.displayLabel,
			params.fileName,
			params.r2Key,
			params.byteSize,
			now
		)
		.run();

	const created = await getUserResidentFontById(params.userId, params.id);
	if (!created) throw new Error('アップロードフォントの登録に失敗しました。');
	return created;
}

export async function deleteUserResidentFont(
	userId: string,
	id: string
): Promise<ResidentFontInfo | null> {
	const target = await getUserResidentFontById(userId, id);
	if (!target) return null;

	await env.DB.prepare(`DELETE FROM user_resident_fonts WHERE id = ? AND user_id = ?`)
		.bind(id, userId)
		.run();

	return target;
}