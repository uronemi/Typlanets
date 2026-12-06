import { env } from 'cloudflare:workers';
import { saveGitHubConnection } from '#lib/server/db/githubConnection.ts';
import { upsertGitHubUser } from '#lib/server/db/users.ts';
import {
	createUserSession,
	destroyUserSession,
	purgeExpiredSessions,
	sanitizeReturnTo
} from '#lib/server/auth.ts';
import type { RequestHandler } from './$types';

const OAUTH_STATE_COOKIE = 'gh_oauth_state';

interface GitHubOAuthTokenResponse {
	access_token?: string;
	refresh_token?: string;
	expires_in?: number;
	refresh_token_expires_in?: number;
	error?: string;
	error_description?: string;
}

interface GitHubUserProfile {
	id: number;
	login: string;
	avatar_url?: string;
}

interface SavedOAuthState {
	state: string;
	codeVerifier: string;
	returnTo: string;
}

function redirectTo(location: string): Response {
	return new Response(null, {
		status: 302,
		headers: { Location: location }
	});
}

function parseSavedState(raw: string | undefined): SavedOAuthState | null {
	if (!raw) return null;
	try {
		const parsed = JSON.parse(raw) as Partial<SavedOAuthState>;
		if (typeof parsed.state !== 'string' || typeof parsed.codeVerifier !== 'string') return null;
		return {
			state: parsed.state,
			codeVerifier: parsed.codeVerifier,
			returnTo: sanitizeReturnTo(parsed.returnTo) ?? '/'
		};
	} catch {
		return null;
	}
}

function withQuery(path: string, key: string, value: string): string {
	const u = new URL(path, 'http://x');
	u.searchParams.set(key, value);
	return u.pathname + u.search + u.hash;
}

export const GET: RequestHandler = async ({ url, cookies }) => {
	const code = url.searchParams.get('code');
	const state = url.searchParams.get('state');
	const oauthError = url.searchParams.get('error');
	const saved = parseSavedState(cookies.get(OAUTH_STATE_COOKIE));

	cookies.delete(OAUTH_STATE_COOKIE, { path: '/api/auth/github' });

	const returnTo = saved?.returnTo ?? '/';

	if (oauthError) {
		// ユーザーが認可を拒否した場合など
		return redirectTo(withQuery(returnTo, 'auth_error', oauthError === 'access_denied' ? 'denied' : 'failed'));
	}

	if (!code || !state || !saved || state !== saved.state) {
		return redirectTo(withQuery(returnTo, 'auth_error', 'invalid_state'));
	}

	const tokenRes = await fetch('https://github.com/login/oauth/access_token', {
		method: 'POST',
		headers: {
			Accept: 'application/json',
			'Content-Type': 'application/json',
			'User-Agent': 'typlanets-app'
		},
		body: JSON.stringify({
			client_id: env.GITHUB_CLIENT_ID,
			client_secret: env.GITHUB_CLIENT_SECRET,
			code,
			code_verifier: saved.codeVerifier,
			redirect_uri: `${url.origin}/api/auth/github/callback`
		})
	});

	const tokenData = (await tokenRes.json().catch(() => ({}))) as GitHubOAuthTokenResponse;
	if (!tokenRes.ok || !tokenData.access_token) {
		return redirectTo(withQuery(returnTo, 'auth_error', 'token_exchange_failed'));
	}

	const userRes = await fetch('https://api.github.com/user', {
		headers: {
			Accept: 'application/vnd.github+json',
			Authorization: `Bearer ${tokenData.access_token}`,
			'User-Agent': 'typlanets-app'
		}
	});

	if (!userRes.ok) {
		return redirectTo(withQuery(returnTo, 'auth_error', 'user_fetch_failed'));
	}

	const profile = (await userRes.json()) as GitHubUserProfile;
	const nowMs = Date.now();
	const accessExpiresAt = tokenData.expires_in
		? new Date(nowMs + tokenData.expires_in * 1000).toISOString()
		: null;
	const refreshExpiresAt = tokenData.refresh_token_expires_in
		? new Date(nowMs + tokenData.refresh_token_expires_in * 1000).toISOString()
		: null;

	const githubUserId = String(profile.id);
	const userId = await upsertGitHubUser({
		githubUserId,
		githubUsername: profile.login,
		avatarUrl: profile.avatar_url ?? null
	});

	await saveGitHubConnection({
		userId,
		githubUserId,
		githubUsername: profile.login,
		avatarUrl: profile.avatar_url ?? null,
		accessToken: tokenData.access_token,
		refreshToken: tokenData.refresh_token ?? null,
		accessExpiresAt,
		refreshExpiresAt
	});

	// セッションのローテーション: 既存セッションを破棄してから新規発行する
	await destroyUserSession(cookies, url);
	await createUserSession(cookies, url, userId);

	// 期限切れセッションの掃除（ログイン時に機会的に実行）
	await purgeExpiredSessions().catch(() => {});

	return redirectTo(returnTo);
};
