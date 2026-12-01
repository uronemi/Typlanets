import { json } from '@sveltejs/kit';
import { updateDefaultAutoPush } from '../../../../lib/server/db';
import { resolveActorUserId } from '../../../../lib/server/auth';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = async ({ request, locals }) => {
	const body = (await request.json()) as { defaultAutoPush?: unknown };
	const enabled = Boolean(body.defaultAutoPush);

	const userId = await resolveActorUserId(locals);
	await updateDefaultAutoPush(userId, enabled);

	return json({ ok: true, defaultAutoPush: enabled });
};