import { json } from '@sveltejs/kit';
import { ensureCurrentUser, removeGitHubConnection } from '../../../../../lib/server/db';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = async () => {
	const userId = await ensureCurrentUser();
	await removeGitHubConnection(userId);
	return json({ ok: true });
};
