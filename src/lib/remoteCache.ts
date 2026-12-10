/**
 * URL 参照で取得したファイルのキャッシュ（IndexedDB）。
 * 一度取得したものは、取り直しを指示するまで使い続ける（オフラインでもコンパイルできる）。
 */
import { openCachedDb } from './storage/idb';

type Entry = { url: string; data: Uint8Array; fetchedAt: number };

const STORE = 'files';
const MAX_FILE_BYTES = 10 * 1024 * 1024;
const FETCH_TIMEOUT_MS = 10_000;
const RETRY_AFTER_MS = 30_000;

// 同じ内容は同じ配列を返す（コンパイラへの載せ直しを避ける）
const memory = new Map<string, Entry>();
// 取得に失敗した URL → 時刻（入力のたびに再試行しない）
const failed = new Map<string, number>();
let refreshedAt = 0;

const openDb = () => openCachedDb('typlanets-remote', 1, { [STORE]: 'url' });

async function readStored(url: string): Promise<Entry | undefined> {
	try {
		const db = await openDb();
		return await new Promise((resolve, reject) => {
			const req = db.transaction(STORE, 'readonly').objectStore(STORE).get(url);
			req.onsuccess = () => resolve(req.result as Entry | undefined);
			req.onerror = () => reject(req.error);
		});
	} catch {
		return undefined;
	}
}

async function store(entry: Entry): Promise<void> {
	try {
		const db = await openDb();
		db.transaction(STORE, 'readwrite').objectStore(STORE).put(entry);
	} catch {}
}

/** 失敗は null。大きすぎるものは、何度取っても同じなので区別する */
async function download(url: string): Promise<Uint8Array | 'too-large' | null> {
	try {
		const res = await fetch(url, {
			cache: 'no-cache',
			credentials: 'omit',
			referrerPolicy: 'no-referrer',
			signal: AbortSignal.timeout(FETCH_TIMEOUT_MS)
		});
		if (!res.ok) return null;
		if (Number(res.headers.get('content-length') ?? 0) > MAX_FILE_BYTES) {
			await res.body?.cancel();
			return 'too-large';
		}
		const data = new Uint8Array(await res.arrayBuffer());
		return data.byteLength <= MAX_FILE_BYTES ? data : 'too-large';
	} catch {
		return null;
	}
}

export async function loadRemote(url: string): Promise<Entry | null> {
	let cached = memory.get(url) ?? (await readStored(url));
	if (cached) memory.set(url, cached);
	if (cached && cached.fetchedAt >= refreshedAt) return cached;
	// 手元に内容があるなら、失敗後は取り直しを指示されるまで再試行しない（オフラインで固まらないように）
	const failedAt = failed.get(url);
	if (failedAt !== undefined && (cached || Date.now() - failedAt < RETRY_AFTER_MS)) return cached ?? null;

	const data = await download(url);
	if (!data || data === 'too-large') {
		failed.set(url, data ? Infinity : Date.now());
		return cached ?? null;
	}
	failed.delete(url);
	cached = { url, data, fetchedAt: Date.now() };
	memory.set(url, cached);
	await store(cached);
	return cached;
}

/** 次のコンパイルで取り直す。取り直せなければ、これまでの内容を使う */
export function refreshRemote(): void {
	refreshedAt = Date.now();
	failed.clear();
}
