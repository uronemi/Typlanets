import { env } from 'cloudflare:workers';
import { decryptSecret, encryptSecret } from '#lib/server/crypto.ts';
import { getUserSettings } from '#lib/server/db/users.ts';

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
		// refresh token は使い捨て。並行リクエストが先に更新していた場合は、そちらの結果を使う
		const latest = await env.DB.prepare(`SELECT * FROM github_tokens WHERE user_id = ?`)
			.bind(userId)
			.first<GitHubTokenRow>();
		if (latest && latest.updated_at !== row.updated_at) {
			return decryptSecret(latest.access_token_enc, env.TOKEN_ENCRYPTION_KEY);
		}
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
