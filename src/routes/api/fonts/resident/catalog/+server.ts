import { json } from '@sveltejs/kit';
import { DISTRIBUTED_FONTS } from '../../../../../lib/fontCatalog';
import { upsertCatalogResidentFont } from '../../../../../lib/server/db';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = async ({ request, locals }) => {
	if (!locals.user) {
		return json({ error: 'ログインが必要です。' }, { status: 401 });
	}

	const body = (await request.json().catch(() => ({}))) as { catalogId?: string };
	const catalogId = typeof body.catalogId === 'string' ? body.catalogId.trim() : '';
	const entry = DISTRIBUTED_FONTS.find((f) => f.id === catalogId);
	if (!entry) {
		return json({ error: '指定されたカタログフォントが見つかりません。' }, { status: 404 });
	}

	const font = await upsertCatalogResidentFont({
		userId: locals.user.id,
		catalogId: entry.id,
		catalogVersion: entry.version,
		familyName: entry.family,
		displayLabel: entry.label
	});

	return json({ ok: true, font });
};