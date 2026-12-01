import type { ProjectFile } from './storage/types';

const DB_NAME = 'typlanets-global-preload';
const DB_VERSION = 1;
const STORE_NAME = 'files';

const TEXT_EXTS = ['.typ', '.txt', '.md', '.bib', '.yml', '.yaml', '.json', '.csv', '.toml'];

function openDb(): Promise<IDBDatabase> {
	return new Promise((resolve, reject) => {
		const req = indexedDB.open(DB_NAME, DB_VERSION);
		req.onupgradeneeded = () => {
			const db = req.result;
			if (!db.objectStoreNames.contains(STORE_NAME)) {
				db.createObjectStore(STORE_NAME, { keyPath: 'path' });
			}
		};
		req.onsuccess = () => resolve(req.result);
		req.onerror = () => reject(req.error);
	});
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
	const db = await openDb();
	const plain = toPlainFile({ ...file, updatedAt: Date.now() });
	return new Promise((resolve, reject) => {
		const tx = db.transaction(STORE_NAME, 'readwrite');
		tx.objectStore(STORE_NAME).put(plain);
		tx.oncomplete = () => resolve();
		tx.onerror = () => reject(tx.error);
	});
}

export async function deleteGlobalPreloadFile(path: string): Promise<void> {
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
	const lower = path.toLowerCase();
	const now = Date.now();
	const isText = TEXT_EXTS.some((ext) => lower.endsWith(ext));

	if (isText) {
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
		mimeType: file.type || 'application/octet-stream',
		updatedAt: now
	};
}