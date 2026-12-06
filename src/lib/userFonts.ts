import { t } from '#lib/ui/i18n.svelte.ts';
import { DISTRIBUTED_FONTS, type DistributedFontEntry } from './fontCatalog';
import { FONT_FILE_RE, readFamilyName, readFamilyNames } from './fontName';
import { openCachedDb } from './storage/idb';

export type FontCategory = 'latin' | 'ja' | 'math';
export type UserFontSource = 'local' | 'catalog';

export type UserFont = {
	id: string;
	family: string;
	category: FontCategory;
	fileName: string;
	size: number;
	bytes: Uint8Array;
	createdAt: number;
	source?: UserFontSource;
	catalogId?: string;
	catalogVersion?: string;
	weightLabel?: string;
	cloudId?: string; // D1 user_resident_fonts.id との紐づけ用
};

interface ServerResidentFont {
	id: string;
	sourceType: 'catalog' | 'upload';
	catalogId: string | null;
	catalogVersion: string | null;
	familyName: string;
	displayLabel: string;
	fileName: string | null;
	r2Key: string | null;
	byteSize: number;
	createdAt: string;
}

const DB_NAME = 'typlanets';
const DB_VERSION = 1;
const STORE_NAME = 'userFonts';

function openDb(): Promise<IDBDatabase> {
	return openCachedDb(DB_NAME, DB_VERSION, { [STORE_NAME]: 'id' });
}

async function putFontItems(items: UserFont[]): Promise<void> {
	if (items.length === 0) return;
	const db = await openDb();
	await new Promise<void>((resolve, reject) => {
		const tx = db.transaction(STORE_NAME, 'readwrite');
		const store = tx.objectStore(STORE_NAME);
		for (const item of items) {
			store.put(item);
		}
		tx.oncomplete = () => resolve();
		tx.onerror = () => reject(tx.error);
	});
}

export async function listUserFonts(): Promise<UserFont[]> {
	const db = await openDb();
	return new Promise((resolve, reject) => {
		const tx = db.transaction(STORE_NAME, 'readonly');
		const req = tx.objectStore(STORE_NAME).getAll();
		req.onsuccess = () => {
			const items = (req.result as UserFont[]).map((f) => ({
				...f,
				category: f.category ?? 'latin',
				source: f.source ?? 'local'
			}));
			items.sort((a, b) => a.createdAt - b.createdAt);
			resolve(items);
		};
		req.onerror = () => reject(req.error);
	});
}

/**
 * ログイン中の場合、D1 の user_resident_fonts とローカル IndexedDB キャッシュを同期する。
 * キャッシュ未存在の常駐フォント（カタログ・自前アップロード）は R2 から取得して IndexedDB に保存する。
 */
export async function syncResidentFontsWithCloud(): Promise<UserFont[]> {
	const localItems = await listUserFonts();

	let serverData: { authenticated?: boolean; fonts?: ServerResidentFont[] };
	try {
		const res = await fetch('/api/fonts/resident');
		if (!res.ok) return localItems;
		serverData = (await res.json()) as { authenticated?: boolean; fonts?: ServerResidentFont[] };
	} catch {
		return localItems;
	}

	if (!serverData.authenticated || !Array.isArray(serverData.fonts)) {
		return localItems;
	}

	const serverFonts = serverData.fonts;
	const activeUploadIds = new Set(
		serverFonts.filter((f) => f.sourceType === 'upload').map((f) => f.id)
	);

	// クラウド側で解除されたフォントをローカルキャッシュからも整理
	const db = await openDb();
	await new Promise<void>((resolve, reject) => {
		const tx = db.transaction(STORE_NAME, 'readwrite');
		const store = tx.objectStore(STORE_NAME);
		for (const item of localItems) {
			if (item.source === 'local' && item.cloudId && !activeUploadIds.has(item.cloudId)) {
				store.delete(item.id);
			}
		}
		tx.oncomplete = () => resolve();
		tx.onerror = () => reject(tx.error);
	});

	const afterCleanup = await listUserFonts();
	const cachedUploadIds = new Set(
		afterCleanup.filter((f) => f.source === 'local' && f.cloudId).map((f) => f.cloudId!)
	);

	// 未キャッシュの自前アップロード常駐フォントを R2 から取得
	for (const sf of serverFonts) {
		if (sf.sourceType === 'upload' && !cachedUploadIds.has(sf.id)) {
			try {
				const res = await fetch(`/api/fonts/user-file/${encodeURIComponent(sf.id)}`);
				if (!res.ok) continue;
				const bytes = new Uint8Array(await res.arrayBuffer());
				await putFontItems([
					{
						id: `cloud:${sf.id}`,
						cloudId: sf.id,
						family: sf.familyName,
						category: 'latin',
						fileName: sf.fileName ?? `${sf.familyName}.ttf`,
						size: bytes.byteLength,
						bytes,
						createdAt: Date.parse(sf.createdAt) || Date.now(),
						source: 'local'
					}
				]);
			} catch {}
		}
	}

	return listUserFonts();
}

/** フォントファイルで使える書体名（コレクション .ttc / .otc では複数になる） */
export function familiesOf(font: UserFont): string[] {
	if (!/\.(ttc|otc)$/i.test(font.fileName)) return [font.family];
	return [...new Set([font.family, ...readFamilyNames(new Uint8Array(font.bytes), font.fileName)])];
}

/** サーバー（R2）にアップロードして常駐登録する。失敗は例外にする */
async function uploadResidentFont(file: File, family: string): Promise<{ id: string; familyName: string }> {
	const fd = new FormData();
	fd.append('file', file);
	fd.append('familyName', family);
	let res: Response;
	try {
		res = await fetch('/api/fonts/resident/upload', { method: 'POST', body: fd });
	} catch {
		throw new Error(t('サーバーに接続できないため、同期できませんでした。'));
	}
	const body = (await res.json().catch(() => ({}))) as {
		font?: { id: string; familyName: string };
		error?: string;
	};
	if (!res.ok || !body.font) throw new Error(body.error ?? t`同期できませんでした（HTTP ${res.status}）。`);
	return body.font;
}

/**
 * 手持ちのフォントを追加する。sync が false ならこのブラウザ（IndexedDB）にだけ保存し、サーバーには何も送らない。
 * sync が true ならサーバーにも保存する（cloudId が付き、他の端末にも同期される）。
 */
export async function addUserFont(file: File, category: FontCategory, { sync }: { sync: boolean }): Promise<UserFont> {
	if (!FONT_FILE_RE.test(file.name)) {
		throw new Error(t('.ttf / .otf / .ttc / .otc ファイルを選択してください。'));
	}
	const buf = await file.arrayBuffer();
	const bytes = new Uint8Array(buf);
	const family = readFamilyName(bytes, file.name);
	const localId =
		typeof crypto !== 'undefined' && crypto.randomUUID
			? crypto.randomUUID()
			: `${Date.now()}-${Math.random().toString(36).slice(2)}`;

	const uploaded = sync ? await uploadResidentFont(file, family) : undefined;
	const cloudId = uploaded?.id;

	const item: UserFont = {
		id: cloudId ? `cloud:${cloudId}` : localId,
		cloudId,
		family: uploaded?.familyName ?? family,
		category,
		fileName: file.name,
		size: file.size,
		bytes,
		createdAt: Date.now(),
		source: 'local'
	};

	await putFontItems([item]);
	return item;
}

async function installDistributedFont(entry: DistributedFontEntry): Promise<UserFont[]> {
	const fetchedItems: UserFont[] = [];
	const baseTime = Date.now();

	for (let i = 0; i < entry.files.length; i++) {
		const file = entry.files[i];
		const url = `/api/fonts/${encodeURIComponent(entry.id)}/${encodeURIComponent(file.fileName)}`;
		const res = await fetch(url);
		if (!res.ok) {
			let detail = `HTTP ${res.status}`;
			try {
				const body = (await res.json()) as { error?: string };
				if (body.error) detail = body.error;
			} catch {}
			throw new Error(t`${file.fileName} の取得に失敗しました (${detail})`);
		}

		const buf = await res.arrayBuffer();
		const bytes = new Uint8Array(buf);
		fetchedItems.push({
			id: `catalog:${entry.id}:${file.fileName}`,
			family: entry.family,
			category: entry.category,
			fileName: file.fileName,
			size: bytes.byteLength,
			bytes,
			createdAt: baseTime + i,
			source: 'catalog',
			catalogId: entry.id,
			catalogVersion: entry.version,
			weightLabel: file.weightLabel
		});
	}

	const db = await openDb();
	await new Promise<void>((resolve, reject) => {
		const tx = db.transaction(STORE_NAME, 'readwrite');
		const store = tx.objectStore(STORE_NAME);
		const getAllReq = store.getAll();
		getAllReq.onsuccess = () => {
			const existing = getAllReq.result as UserFont[];
			for (const old of existing) {
				if (old.source === 'catalog' && old.catalogId === entry.id) {
					store.delete(old.id);
				}
			}
			for (const item of fetchedItems) {
				store.put(item);
			}
		};
		tx.oncomplete = () => resolve();
		tx.onerror = () => reject(tx.error);
	});

	return fetchedItems;
}

export async function updateUserFont(
	id: string,
	patch: Partial<Pick<UserFont, 'family' | 'category'>>
): Promise<void> {
	const db = await openDb();
	await new Promise<void>((resolve, reject) => {
		const tx = db.transaction(STORE_NAME, 'readwrite');
		const store = tx.objectStore(STORE_NAME);
		const getReq = store.get(id);
		getReq.onsuccess = () => {
			const current = getReq.result as UserFont | undefined;
			if (!current) return;
			store.put({ ...current, ...patch });
		};
		tx.oncomplete = () => resolve();
		tx.onerror = () => reject(tx.error);
	});
}

/** サーバー（R2）の常駐登録を削除する。すでにない場合（404）は成功とみなし、それ以外の失敗は例外にする */
async function deleteResidentFont(cloudId: string): Promise<void> {
	let res: Response;
	try {
		res = await fetch(`/api/fonts/resident/${encodeURIComponent(cloudId)}`, { method: 'DELETE' });
	} catch {
		throw new Error(t('サーバーに接続できないため、削除できませんでした。'));
	}
	if (res.ok || res.status === 404) return;
	if (res.status === 401) throw new Error(t('同期したフォントを削除するにはサインインしてください。'));
	throw new Error(t`削除できませんでした（HTTP ${res.status}）。`);
}

/** 同期したフォントはサーバーから先に削除する（失敗したのに手元だけ消すと、次の同期で戻ってしまう） */
export async function deleteUserFont(id: string): Promise<void> {
	const target = (await listUserFonts()).find((f) => f.id === id);
	if (target?.cloudId) await deleteResidentFont(target.cloudId);

	const db = await openDb();
	await new Promise<void>((resolve, reject) => {
		const tx = db.transaction(STORE_NAME, 'readwrite');
		tx.objectStore(STORE_NAME).delete(id);
		tx.oncomplete = () => resolve();
		tx.onerror = () => reject(tx.error);
	});
}

export async function getUserFontBytes(): Promise<Uint8Array[]> {
	const fonts = await syncResidentFontsWithCloud();
	const result: Uint8Array[] = [];
	for (const f of fonts) {
		const raw: unknown = f.bytes;
		if (raw instanceof Uint8Array && raw.byteLength > 0) {
			result.push(raw);
		} else if (raw instanceof ArrayBuffer && raw.byteLength > 0) {
			result.push(new Uint8Array(raw));
		}
	}
	return result;
}
/* ------------------------------------------------------------------ */
/* 配布フォント（OFL）の自動取得                                       */
/* ------------------------------------------------------------------ */

let cachedCatalogIds: Set<string> | null = null;
const failedCatalogIds = new Set<string>();

/**
 * ソースに名前が出てくる配布フォントのうち、まだ手元にないものを取得して IndexedDB に保存する。
 * 新しく取得したフォントがあれば true を返す（呼び出し側で typst を作り直す）。
 * 取得に失敗したフォントは、このページを開いている間は再試行しない。
 */
export async function ensureCatalogFontsFor(texts: string[]): Promise<boolean> {
	const haystack = texts.join('\n').toLowerCase();
	const wanted = DISTRIBUTED_FONTS.filter(
		(e) => !failedCatalogIds.has(e.id) && haystack.includes(e.family.toLowerCase())
	);
	if (wanted.length === 0) return false;

	cachedCatalogIds ??= new Set(
		(await listUserFonts()).filter((f) => f.source === 'catalog' && f.catalogId).map((f) => f.catalogId!)
	);
	let added = false;
	for (const entry of wanted) {
		if (cachedCatalogIds.has(entry.id)) continue;
		try {
			await installDistributedFont(entry);
			cachedCatalogIds.add(entry.id);
			added = true;
		} catch {
			failedCatalogIds.add(entry.id);
		}
	}
	return added;
}
