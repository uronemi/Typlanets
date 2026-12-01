import { json } from '@sveltejs/kit';
import { getUserSettings, updateUserSettings } from '../../../../lib/server/db';
import { requireUser } from '../../../../lib/server/auth';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ locals }) => {
	const userId = requireUser(locals).id;
	const settings = await getUserSettings(userId);
	return json(settings);
};

export const POST: RequestHandler = async ({ request, locals }) => {
	const userId = requireUser(locals).id;
	try {
		const body = (await request.json()) as {
			defaultAutoPush?: unknown;
			defaultFontFamily?: unknown;
		};

		const updated = await updateUserSettings(userId, {
			...(body.defaultAutoPush !== undefined
				? { defaultAutoPush: Boolean(body.defaultAutoPush) }
				: {}),
			...(body.defaultFontFamily !== undefined
				? { defaultFontFamily: body.defaultFontFamily as string | null }
				: {})
		});

		return json({ ok: true, ...updated });
	} catch (err) {
		const message = err instanceof Error ? err.message : 'ユーザー設定の保存に失敗しました。';
		return json({ ok: false, error: message }, { status: 400 });
	}
};
