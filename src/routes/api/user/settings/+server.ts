import { json } from '@sveltejs/kit';
import { ensureCurrentUser, getUserSettings, updateUserSettings } from '../../../../lib/server/db';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async () => {
	const userId = await ensureCurrentUser();
	const settings = await getUserSettings(userId);
	return json(settings);
};

export const POST: RequestHandler = async ({ request }) => {
	try {
		const body = (await request.json()) as {
			defaultAutoPush?: unknown;
			defaultFontFamily?: unknown;
		};

		const userId = await ensureCurrentUser();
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