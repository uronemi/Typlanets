import { normalizeProjectPath } from '#lib/paths.ts';

/** 同期する項目の上限（サーバーと端末で共通） */
export const SYNC_MAX_ITEM_BYTES = 25 * 1024 * 1024;
export const SYNC_MAX_TOTAL_BYTES = 300 * 1024 * 1024;
export const SYNC_MAX_ITEMS = 1000;

export const FOLDERS_KEY = 'folders';
export const projectKey = (id: string) => `project:${id}`;
export const templateKey = (path: string) => `template:${path}`;

export type ParsedKey = { kind: 'project'; id: string } | { kind: 'template'; path: string } | { kind: 'folders' };

export function parseSyncKey(key: string): ParsedKey | null {
	if (key === FOLDERS_KEY) return { kind: 'folders' };
	const project = /^project:([0-9a-zA-Z-]{1,64})$/.exec(key);
	if (project) return { kind: 'project', id: project[1] };
	if (key.startsWith('template:') && key.length <= 300) {
		const path = key.slice('template:'.length);
		if (normalizeProjectPath(path) === path) return { kind: 'template', path };
	}
	return null;
}
