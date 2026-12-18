import { invoke } from '@tauri-apps/api/core';
import { save } from '@tauri-apps/plugin-dialog';

/** OS の保存ダイアログで場所を選ばせる。キャンセルなら null */
export async function pickSavePath(defaultName: string, extensions?: string[]): Promise<string | null> {
	return save({
		defaultPath: defaultName,
		filters: extensions ? [{ name: extensions.join(', '), extensions }] : undefined
	});
}

/** 絶対パスにバイト列を書く（保存ダイアログで選んだ場所用） */
export async function writeAbsolute(path: string, bytes: Uint8Array): Promise<void> {
	const i = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'));
	const dir = i >= 0 ? path.slice(0, i) || '/' : '.';
	const name = i >= 0 ? path.slice(i + 1) : path;
	await invoke('fs_write', bytes, {
		headers: { 'x-root': encodeURIComponent(dir), 'x-path': encodeURIComponent(name) }
	});
}

/** バイト列を、保存ダイアログで選んだ場所に保存する。キャンセルなら false */
export async function saveBytesAs(bytes: Uint8Array, filename: string): Promise<boolean> {
	const ext = filename.includes('.') ? [filename.split('.').pop()!] : undefined;
	const path = await pickSavePath(filename, ext);
	if (!path) return false;
	await writeAbsolute(path, bytes);
	return true;
}

/** Blob を保存ダイアログで保存する */
export async function downloadBlob(blob: Blob, filename: string): Promise<void> {
	await saveBytesAs(new Uint8Array(await blob.arrayBuffer()), filename);
}

/** バイト列を保存ダイアログで保存する */
export async function downloadBytes(bytes: Uint8Array, filename: string): Promise<void> {
	await saveBytesAs(bytes, filename);
}
