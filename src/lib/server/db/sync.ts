import { env } from 'cloudflare:workers';

/* ------------------------------------------------------------------ */
/* 端末間の同期                                                        */
/* ------------------------------------------------------------------ */

export async function listSyncItems(userId: string): Promise<{ key: string; stamp: number; deleted: boolean }[]> {
	const { results } = await env.DB.prepare(`SELECT item_key, stamp, deleted FROM sync_items WHERE user_id = ?`)
		.bind(userId)
		.all<{ item_key: string; stamp: number; deleted: number }>();
	return results.map((r) => ({ key: r.item_key, stamp: r.stamp, deleted: r.deleted === 1 }));
}

export async function getSyncItem(userId: string, key: string): Promise<{ stamp: number; r2Key: string | null } | null> {
	const row = await env.DB.prepare(`SELECT stamp, r2_key FROM sync_items WHERE user_id = ? AND item_key = ?`)
		.bind(userId, key)
		.first<{ stamp: number; r2_key: string | null }>();
	return row ? { stamp: row.stamp, r2Key: row.r2_key } : null;
}

/** exceptKey 以外の、削除されていない項目の件数と合計サイズ */
export async function getSyncUsage(userId: string, exceptKey: string): Promise<{ otherCount: number; otherBytes: number }> {
	const row = await env.DB.prepare(
		`SELECT COUNT(*) AS count, COALESCE(SUM(byte_size), 0) AS bytes
     FROM sync_items WHERE user_id = ? AND item_key != ? AND deleted = 0`
	)
		.bind(userId, exceptKey)
		.first<{ count: number; bytes: number }>();
	return { otherCount: row?.count ?? 0, otherBytes: row?.bytes ?? 0 };
}

/** stamp が今より新しいときだけ書き込む。置き換えた R2 オブジェクトのキーも返す */
export async function writeSyncItem(
	userId: string,
	key: string,
	item: { stamp: number; deleted: boolean; byteSize: number; r2Key: string | null }
): Promise<{ written: boolean; previousR2Key: string | null }> {
	// batch は 1 つのトランザクションなので、読んだ「直前の値」と書き込みの間に他の書き込みは入らない
	const [previous, written] = await env.DB.batch<{ r2_key: string | null }>([
		env.DB.prepare(`SELECT r2_key FROM sync_items WHERE user_id = ? AND item_key = ?`).bind(userId, key),
		env.DB.prepare(
			`INSERT INTO sync_items (user_id, item_key, stamp, deleted, byte_size, r2_key, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (user_id, item_key) DO UPDATE SET
         stamp = excluded.stamp, deleted = excluded.deleted, byte_size = excluded.byte_size,
         r2_key = excluded.r2_key, updated_at = excluded.updated_at
       WHERE excluded.stamp > sync_items.stamp`
		).bind(userId, key, item.stamp, item.deleted ? 1 : 0, item.byteSize, item.r2Key, new Date().toISOString())
	]);
	const ok = written.meta.changes > 0;
	return { written: ok, previousR2Key: ok ? (previous.results[0]?.r2_key ?? null) : null };
}
