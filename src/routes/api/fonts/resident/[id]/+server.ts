import { env } from 'cloudflare:workers';
import { json } from '@sveltejs/kit';
import { deleteUserResidentFont } from '../../../../../lib/server/db';
import type { RequestHandler } from './$types';

export const DELETE: RequestHandler = async ({ params, locals }) => {
	if (!locals.user) {
		return json({ error: 'ログインが必要です。' }, { status: 401 });
	}

	const deleted = await deleteUserResidentFont(locals.user.id, params.id);
	if (!deleted) {
		return json({ error: '対象の常駐フォントが見つかりません。' }, { status: 404 });
	}

	if (deleted.sourceType === 'upload' && deleted.r2Key) {
		await env.BUCKET.delete(deleted.r2Key).catch(() => {});
	}

	return json({ ok: true });
};