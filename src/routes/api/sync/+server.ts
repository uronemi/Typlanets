import { json } from '@sveltejs/kit';
import { requireUser } from '../../../lib/server/auth';
import { listSyncItems } from '../../../lib/server/db';
import type { RequestHandler } from './$types';

/** 自分の同期項目の一覧（本体は /api/sync/item で 1 件ずつ） */
export const GET: RequestHandler = async ({ locals }) => {
	const items = await listSyncItems(requireUser(locals).id);
	return json({ items }, { headers: { 'Cache-Control': 'no-store' } });
};
