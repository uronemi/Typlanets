import { env } from 'cloudflare:workers';
import { generateRandomToken, sanitizeReturnTo } from '../../../../../lib/server/auth';
import type { RequestHandler } from './$types';

const OAUTH_STATE_COOKIE = 'gh_oauth_state';

function base64UrlEncode(bytes: Uint8Array): string {
	let bin = '';
	for (const b of bytes) bin += String.fromCharCode(b);
	return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export const GET: RequestHandler = async ({ url, cookies }) => {
	const state = generateRandomToken(16);
	const codeVerifier = generateRandomToken(32);
	const challengeBytes = new Uint8Array(
		await crypto.subtle.digest('SHA-256', new TextEncoder().encode(codeVerifier))
	);
	const codeChallenge = base64UrlEncode(challengeBytes);
	const returnTo = sanitizeReturnTo(url.searchParams.get('return_to')) ?? '/';

	cookies.set(OAUTH_STATE_COOKIE, JSON.stringify({ state, codeVerifier, returnTo }), {
		path: '/api/auth/github',
		httpOnly: true,
		sameSite: 'lax',
		secure: url.protocol === 'https:',
		maxAge: 600
	});

	const authUrl = new URL('https://github.com/login/oauth/authorize');
	authUrl.searchParams.set('client_id', env.GITHUB_CLIENT_ID);
	authUrl.searchParams.set('redirect_uri', `${url.origin}/api/auth/github/callback`);
	authUrl.searchParams.set('state', state);
	authUrl.searchParams.set('code_challenge', codeChallenge);
	authUrl.searchParams.set('code_challenge_method', 'S256');

	return new Response(null, {
		status: 302,
		headers: { Location: authUrl.toString() }
	});
};
