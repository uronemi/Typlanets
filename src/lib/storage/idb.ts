const connections = new Map<string, Promise<IDBDatabase>>();

/**
 * IndexedDB の接続を DB 名ごとに使い回す。
 * 別タブでスキーマ更新が始まった場合（versionchange）は接続を閉じ、次回の呼び出しで開き直す。
 */
export function openCachedDb(name: string, version: number, keyPathByStore: Record<string, string>): Promise<IDBDatabase> {
	const cached = connections.get(name);
	if (cached) return cached;

	const promise = new Promise<IDBDatabase>((resolve, reject) => {
		const req = indexedDB.open(name, version);
		req.onupgradeneeded = () => {
			const db = req.result;
			for (const [store, keyPath] of Object.entries(keyPathByStore)) {
				if (!db.objectStoreNames.contains(store)) {
					db.createObjectStore(store, { keyPath });
				}
			}
		};
		req.onsuccess = () => {
			const db = req.result;
			db.onversionchange = () => {
				db.close();
				connections.delete(name);
			};
			db.onclose = () => connections.delete(name);
			resolve(db);
		};
		req.onerror = () => {
			connections.delete(name);
			reject(req.error);
		};
	});
	connections.set(name, promise);
	return promise;
}
