import { DISTRIBUTED_FONTS, type DistributedFontEntry } from './fontCatalog';
import { readFamilyName } from './fontName';

export { readFamilyName };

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
	return new Promise((resolve, reject) => {
		const req = indexedDB.open(DB_NAME, DB_VERSION);
		req.onupgradeneeded = () => {
			const db = req.result;
			if (!db.objectStoreNames.contains(STORE_NAME)) {
				db.createObjectStore(STORE_NAME, { keyPath: 'id' });
			}
		};
		req.onsuccess = () => resolve(req.result);
		req.onerror = () => reject(req.error);
	});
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
	const activeCatalogIds = new Set(
		serverFonts.filter((f) => f.sourceType === 'catalog' && f.catalogId).map((f) => f.catalogId!)
	);
	const activeUploadIds = new Set(
		serverFonts.filter((f) => f.sourceType === 'upload').map((f) => f.id)
	);

	// クラウド側で解除されたフォントをローカルキャッシュからも整理
	const db = await openDb();
	await new Promise<void>((resolve, reject) => {
		const tx = db.transaction(STORE_NAME, 'readwrite');
		const store = tx.objectStore(STORE_NAME);
		for (const item of localItems) {
			if (item.source === 'catalog' && item.catalogId && !activeCatalogIds.has(item.catalogId)) {
				store.delete(item.id);
			}
			if (item.source === 'local' && item.cloudId && !activeUploadIds.has(item.cloudId)) {
				store.delete(item.id);
			}
		}
		tx.oncomplete = () => resolve();
		tx.onerror = () => reject(tx.error);
	});

	const afterCleanup = await listUserFonts();
	const cachedCatalogIds = new Set(
		afterCleanup.filter((f) => f.source === 'catalog' && f.catalogId).map((f) => f.catalogId!)
	);
	const cachedUploadIds = new Set(
		afterCleanup.filter((f) => f.source === 'local' && f.cloudId).map((f) => f.cloudId!)
	);

	// 未キャッシュのカタログ常駐フォントを R2 から取得
	for (const sf of serverFonts) {
		if (sf.sourceType === 'catalog' && sf.catalogId && !cachedCatalogIds.has(sf.catalogId)) {
			const entry = DISTRIBUTED_FONTS.find((d) => d.id === sf.catalogId);
			if (entry) {
				try {
					await installDistributedFont(entry, { skipCloudSync: true });
				} catch {}
			}
		}
	}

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

export async function addUserFont(file: File, category: FontCategory): Promise<UserFont> {
	if (!/\.(ttf|otf)$/i.test(file.name)) {
		throw new Error('.ttf または .otf ファイルを選択してください。');
	}
	const buf = await file.arrayBuffer();
	const bytes = new Uint8Array(buf);
	const family = readFamilyName(bytes, file.name);
	const localId =
		typeof crypto !== 'undefined' && crypto.randomUUID
			? crypto.randomUUID()
			: `${Date.now()}-${Math.random().toString(36).slice(2)}`;

	let cloudId: string | undefined;
	let finalFamily = family;

	// ログイン中なら R2 へアップロードしてクラウド常駐登録する
	try {
		const fd = new FormData();
		fd.append('file', file);
		fd.append('familyName', family);
		const res = await fetch('/api/fonts/resident/upload', { method: 'POST', body: fd });
		if (res.ok) {
			const data = (await res.json()) as {
				font?: { id: string; familyName: string };
			};
			if (data.font) {
				cloudId = data.font.id;
				finalFamily = data.font.familyName;
			}
		} else if (res.status !== 401) {
			const errBody = (await res.json().catch(() => ({}))) as { error?: string };
			if (errBody.error) throw new Error(errBody.error);
		}
	} catch (err) {
		if (err instanceof Error && err.message.includes('MB')) {
			throw err;
		}
	}

	const item: UserFont = {
		id: cloudId ? `cloud:${cloudId}` : localId,
		cloudId,
		family: finalFamily,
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

export async function installDistributedFont(
	entry: DistributedFontEntry,
	options?: { skipCloudSync?: boolean }
): Promise<UserFont[]> {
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
			throw new Error(`${file.fileName} の取得に失敗しました (${detail})`);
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

	if (!options?.skipCloudSync) {
		await fetch('/api/fonts/resident/catalog', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ catalogId: entry.id })
		}).catch(() => {});
	}

	return fetchedItems;
}

export async function uninstallDistributedFont(catalogId: string): Promise<void> {
	const db = await openDb();
	await new Promise<void>((resolve, reject) => {
		const tx = db.transaction(STORE_NAME, 'readwrite');
		const store = tx.objectStore(STORE_NAME);
		const getAllReq = store.getAll();
		getAllReq.onsuccess = () => {
			const existing = getAllReq.result as UserFont[];
			for (const item of existing) {
				if (item.source === 'catalog' && item.catalogId === catalogId) {
					store.delete(item.id);
				}
			}
		};
		tx.oncomplete = () => resolve();
		tx.onerror = () => reject(tx.error);
	});

	// クラウド側からも常駐解除
	try {
		const res = await fetch('/api/fonts/resident');
		if (res.ok) {
			const data = (await res.json()) as { fonts?: ServerResidentFont[] };
			const target = data.fonts?.find(
				(f) => f.sourceType === 'catalog' && f.catalogId === catalogId
			);
			if (target) {
				await fetch(`/api/fonts/resident/${encodeURIComponent(target.id)}`, {
					method: 'DELETE'
				});
			}
		}
	} catch {}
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

export async function deleteUserFont(id: string): Promise<void> {
	const all = await listUserFonts();
	const target = all.find((f) => f.id === id);

	const db = await openDb();
	await new Promise<void>((resolve, reject) => {
		const tx = db.transaction(STORE_NAME, 'readwrite');
		tx.objectStore(STORE_NAME).delete(id);
		tx.oncomplete = () => resolve();
		tx.onerror = () => reject(tx.error);
	});

	if (target?.cloudId) {
		await fetch(`/api/fonts/resident/${encodeURIComponent(target.cloudId)}`, {
			method: 'DELETE'
		}).catch(() => {});
	}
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