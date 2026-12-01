import { env } from 'cloudflare:workers';
import { saveGitHubConnection, upsertGitHubUser } from '../../../../../lib/server/db';
import { createUserSession } from '../../../../../lib/server/auth';
import type { RequestHandler } from './$types';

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

function redirectTo(location: string): Response {
	return new Response(null, {
		status: 302,
		headers: { Location: location }
	});
}

export const GET: RequestHandler = async ({ url, cookies }) => {
	const code = url.searchParams.get('code');
	const state = url.searchParams.get('state');
	const savedState = cookies.get('gh_oauth_state');

	cookies.delete('gh_oauth_state', { path: '/' });

	if (!code || !state || !savedState || state !== savedState) {
		return redirectTo('/settings?github_error=invalid_state');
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
			redirect_uri: `${url.origin}/api/auth/github/callback`
		})
	});

	const tokenData = (await tokenRes.json()) as GitHubOAuthTokenResponse;
	if (!tokenRes.ok || !tokenData.access_token) {
		const reason = encodeURIComponent(tokenData.error ?? 'token_exchange_failed');
		return redirectTo(`/settings?github_error=${reason}`);
	}

	const userRes = await fetch('https://api.github.com/user', {
		headers: {
			Accept: 'application/vnd.github+json',
			Authorization: `Bearer ${tokenData.access_token}`,
			'User-Agent': 'typlanets-app'
		}
	});

	if (!userRes.ok) {
		return redirectTo('/settings?github_error=user_fetch_failed');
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

	await createUserSession(cookies, userId, url.protocol === 'https:');

	return redirectTo('/settings?github_connected=1');
};