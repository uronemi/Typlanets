import { env } from 'cloudflare:workers';
import { json } from '@sveltejs/kit';
import { requireUser } from '../../../../lib/server/auth';
import { getSyncItem, getSyncUsage, writeSyncItem } from '../../../../lib/server/db';
import { parseSyncKey, SYNC_MAX_ITEMS, SYNC_MAX_ITEM_BYTES, SYNC_MAX_TOTAL_BYTES } from '../../../../lib/sync/keys';
import type { RequestHandler } from './$types';

// 端末の時計が進みすぎていると、他の端末の編集がずっと負けるのでサーバー時刻に丸める
const MAX_CLOCK_SKEW_MS = 60 * 1000;

const invalid = () => json({ error: '指定が正しくありません。' }, { status: 400 });
const outdated = () => json({ error: 'サーバーに新しい版があります。' }, { status: 409 });

function readKey(url: URL): string | null {
	const key = url.searchParams.get('key') ?? '';
	return parseSyncKey(key) ? key : null;
}

function readStamp(url: URL): number | null {
	const stamp = Number(url.searchParams.get('stamp'));
	if (!Number.isSafeInteger(stamp) || stamp <= 0) return null;
	const now = Date.now();
	return stamp > now + MAX_CLOCK_SKEW_MS ? now : stamp;
}

export const GET: RequestHandler = async ({ url, locals }) => {
	const userId = requireUser(locals).id;
	const key = readKey(url);
	if (!key) return invalid();
	const item = await getSyncItem(userId, key);
	const object = item?.r2Key ? await env.BUCKET.get(item.r2Key) : null;
	if (!item || !object) return json({ error: '見つかりません。' }, { status: 404 });
	return new Response(object.body, {
		headers: {
			'Content-Type': 'application/octet-stream',
			'Cache-Control': 'no-store',
			'X-Sync-Stamp': String(item.stamp)
		}
	});
};

/** 本体は解析せず、そのまま R2 に置く */
export const PUT: RequestHandler = async ({ url, request, locals }) => {
	const userId = requireUser(locals).id;
	const key = readKey(url);
	const stamp = readStamp(url);
	if (!key || !stamp) return invalid();

	const tooLarge = () =>
		json({ error: `1 項目の上限（${SYNC_MAX_ITEM_BYTES / 1024 / 1024} MB）を超えています。` }, { status: 413 });
	if (Number(request.headers.get('content-length') ?? '0') > SYNC_MAX_ITEM_BYTES) return tooLarge();
	const body = await request.arrayBuffer();
	if (body.byteLength === 0) return invalid();
	if (body.byteLength > SYNC_MAX_ITEM_BYTES) return tooLarge();

	const usage = await getSyncUsage(userId, key);
	if (usage.otherCount >= SYNC_MAX_ITEMS || usage.otherBytes + body.byteLength > SYNC_MAX_TOTAL_BYTES) {
		return json({ error: `同期できる容量（${SYNC_MAX_TOTAL_BYTES / 1024 / 1024} MB）を超えています。` }, { status: 413 });
	}

	const r2Key = `sync/${userId}/${crypto.randomUUID()}`;
	await env.BUCKET.put(r2Key, body);
	let result;
	try {
		result = await writeSyncItem(userId, key, { stamp, deleted: false, byteSize: body.byteLength, r2Key });
	} catch (err) {
		await env.BUCKET.delete(r2Key).catch(() => {});
		throw err;
	}
	if (!result.written) {
		await env.BUCKET.delete(r2Key).catch(() => {});
		return outdated();
	}
	if (result.previousR2Key) await env.BUCKET.delete(result.previousR2Key).catch(() => {});
	return json({ ok: true, stamp });
};

export const DELETE: RequestHandler = async ({ url, locals }) => {
	const userId = requireUser(locals).id;
	const key = readKey(url);
	const stamp = readStamp(url);
	if (!key || !stamp) return invalid();
	const result = await writeSyncItem(userId, key, { stamp, deleted: true, byteSize: 0, r2Key: null });
	if (!result.written) return outdated();
	if (result.previousR2Key) await env.BUCKET.delete(result.previousR2Key).catch(() => {});
	return json({ ok: true, stamp });
};
