import { json } from '@sveltejs/kit';
import { updateDefaultAutoPush } from '#lib/server/db/users.ts';
import { requireUser } from '#lib/server/auth.ts';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = async ({ request, locals }) => {
	const userId = requireUser(locals).id;
	const body = (await request.json()) as { defaultAutoPush?: unknown };
	const enabled = Boolean(body.defaultAutoPush);

	await updateDefaultAutoPush(userId, enabled);

	return json({ ok: true, defaultAutoPush: enabled });
};