import { json } from '@sveltejs/kit';
import { getGitHubConnectionStatus } from '../../../../lib/server/db';
import { resolveActorUserId } from '../../../../lib/server/auth';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ locals }) => {
	const userId = await resolveActorUserId(locals);
	const status = await getGitHubConnectionStatus(userId);
	return json({
		...status,
		authenticated: Boolean(locals.user),
		userId: locals.user?.id ?? null
	});
};