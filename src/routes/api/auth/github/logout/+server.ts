import { json } from '@sveltejs/kit';
import { destroyUserSession } from '../../../../../lib/server/auth';
import type { RequestHandler } from './$types';

/** このブラウザのセッションだけを破棄する（GitHub 連携は維持） */
export const POST: RequestHandler = async ({ cookies, url }) => {
	await destroyUserSession(cookies, url);
	return json({ ok: true });
};
