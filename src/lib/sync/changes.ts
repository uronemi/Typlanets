/**
 * 保存層と同期をつなぐ小さな窓口。保存層は変更と削除をここに知らせ、同期（client/sync）が購読する。
 * 削除は後から分からないので、削除した時刻を localStorage に残す。
 */
const DELETED_KEY = 'typlanets-sync-deleted';

const listeners = new Set<() => void>();

export function onLocalChange(listener: () => void): () => void {
	listeners.add(listener);
	return () => listeners.delete(listener);
}

export function readDeletions(): Record<string, number> {
	try {
		return (JSON.parse(localStorage.getItem(DELETED_KEY) ?? '{}') as Record<string, number> | null) ?? {};
	} catch {
		return {};
	}
}

function writeDeletions(value: Record<string, number>) {
	try {
		localStorage.setItem(DELETED_KEY, JSON.stringify(value));
	} catch {
		// 保存できない環境では無視
	}
}

export function clearDeletion(key: string): void {
	const all = readDeletions();
	if (!(key in all)) return;
	delete all[key];
	writeDeletions(all);
}

export function notifyLocalChange(): void {
	for (const listener of listeners) listener();
}

export function notifySaved(key: string): void {
	clearDeletion(key);
	notifyLocalChange();
}

export function notifyDeleted(key: string): void {
	writeDeletions({ ...readDeletions(), [key]: Date.now() });
	notifyLocalChange();
}
