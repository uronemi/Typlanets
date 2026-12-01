import { env } from 'cloudflare:workers';
import { json } from '@sveltejs/kit';
import {
	destroyAllUserSessions,
	destroyUserSession,
	requireUser
} from '../../../../../lib/server/auth';
import { getValidGitHubAccessToken, removeGitHubConnection } from '../../../../../lib/server/db';
import type { RequestHandler } from './$types';

/**
 * GitHub 連携を解除する。
 * GitHub 側の認可（grant）を取り消し、保存トークンと全セッションを削除する。
 */
export const POST: RequestHandler = async ({ locals, cookies, url }) => {
	const user = requireUser(locals);

	let accessToken: string | null = null;
	try {
		accessToken = await getValidGitHubAccessToken(user.id);
	} catch {
		accessToken = null;
	}

	if (accessToken) {
		const basic = btoa(`${env.GITHUB_CLIENT_ID}:${env.GITHUB_CLIENT_SECRET}`);
		await fetch(
			`https://api.github.com/applications/${encodeURIComponent(env.GITHUB_CLIENT_ID)}/grant`,
			{
				method: 'DELETE',
				headers: {
					Accept: 'application/vnd.github+json',
					Authorization: `Basic ${basic}`,
					'Content-Type': 'application/json',
					'User-Agent': 'typlanets-app',
					'X-GitHub-Api-Version': '2022-11-28'
				},
				body: JSON.stringify({ access_token: accessToken })
			}
		).catch(() => {
			// 取り消しに失敗しても、こちら側のトークン削除は続行する
		});
	}

	await removeGitHubConnection(user.id);
	await destroyAllUserSessions(user.id);
	await destroyUserSession(cookies, url);

	return json({ ok: true });
};
