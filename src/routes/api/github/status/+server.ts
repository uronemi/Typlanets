import { json } from '@sveltejs/kit';
import { getGitHubConnectionStatus } from '#lib/server/db/githubConnection.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ locals }) => {
	if (!locals.user) {
		return json({
			authenticated: false,
			userId: null,
			username: null,
			connected: false,
			githubUsername: null,
			avatarUrl: null,
			defaultAutoPush: false
		});
	}

	const status = await getGitHubConnectionStatus(locals.user.id);
	return json({
		...status,
		authenticated: true,
		userId: locals.user.id,
		username: locals.user.username
	});
};
