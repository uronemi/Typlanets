import type { ProjectFile } from './storage/types';
import { openCachedDb } from './storage/idb';
import { isTextPath, mimeTypeOf } from './fileTypes';
import { notifyDeleted, notifySaved } from './sync/changes';
import { templateKey } from './sync/keys';

const DB_NAME = 'typlanets-global-preload';
const DB_VERSION = 1;
const STORE_NAME = 'files';

function openDb(): Promise<IDBDatabase> {
	return openCachedDb(DB_NAME, DB_VERSION, { [STORE_NAME]: 'path' });
}

function toPlainFile(file: ProjectFile): ProjectFile {
	return file.kind === 'text'
		? { path: file.path, kind: 'text', content: file.content, updatedAt: file.updatedAt }
		: {
				path: file.path,
				kind: 'binary',
				content: new Uint8Array(file.content),
				mimeType: file.mimeType,
				updatedAt: file.updatedAt
			};
}

export async function listGlobalPreloadFiles(): Promise<ProjectFile[]> {
	const db = await openDb();
	return new Promise((resolve, reject) => {
		const tx = db.transaction(STORE_NAME, 'readonly');
		const req = tx.objectStore(STORE_NAME).getAll();
		req.onsuccess = () => {
			const list = (req.result as ProjectFile[]).sort((a, b) => a.path.localeCompare(b.path));
			resolve(list);
		};
		req.onerror = () => reject(req.error);
	});
}

export async function saveGlobalPreloadFile(file: ProjectFile): Promise<void> {
	await putSyncedPreloadFile({ ...file, updatedAt: Date.now() });
	notifySaved(templateKey(file.path));
}

/** 時刻を変えず、変更の通知もせずに保存する（同期用） */
export async function putSyncedPreloadFile(file: ProjectFile): Promise<void> {
	const db = await openDb();
	const plain = toPlainFile(file);
	return new Promise((resolve, reject) => {
		const tx = db.transaction(STORE_NAME, 'readwrite');
		tx.objectStore(STORE_NAME).put(plain);
		tx.oncomplete = () => resolve();
		tx.onerror = () => reject(tx.error);
	});
}

export async function deleteGlobalPreloadFile(path: string): Promise<void> {
	await deleteSyncedPreloadFile(path);
	notifyDeleted(templateKey(path));
}

/** 削除の記録も通知もせずに削除する（同期用） */
export async function deleteSyncedPreloadFile(path: string): Promise<void> {
	const db = await openDb();
	return new Promise((resolve, reject) => {
		const tx = db.transaction(STORE_NAME, 'readwrite');
		tx.objectStore(STORE_NAME).delete(path);
		tx.oncomplete = () => resolve();
		tx.onerror = () => reject(tx.error);
	});
}

export async function browserFileToProjectFile(
	file: File,
	customPath?: string
): Promise<ProjectFile> {
	const path = (customPath ?? file.name).trim().replace(/^\/+/, '');
	const now = Date.now();

	if (isTextPath(path)) {
		return {
			path,
			kind: 'text',
			content: await file.text(),
			updatedAt: now
		};
	}

	return {
		path,
		kind: 'binary',
		content: new Uint8Array(await file.arrayBuffer()),
		mimeType: file.type || mimeTypeOf(path),
		updatedAt: now
	};
}