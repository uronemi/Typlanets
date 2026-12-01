import { env } from 'cloudflare:workers';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ url, cookies }) => {
	const state = crypto.randomUUID();
	cookies.set('gh_oauth_state', state, {
		path: '/',
		httpOnly: true,
		sameSite: 'lax',
		secure: url.protocol === 'https:',
		maxAge: 600
	});

	const callbackUrl = `${url.origin}/api/auth/github/callback`;
	const authUrl = new URL('https://github.com/login/oauth/authorize');
	authUrl.searchParams.set('client_id', env.GITHUB_CLIENT_ID);
	authUrl.searchParams.set('redirect_uri', callbackUrl);
	authUrl.searchParams.set('state', state);

	return new Response(null, {
		status: 302,
		headers: {
			Location: authUrl.toString()
		}
	});
};