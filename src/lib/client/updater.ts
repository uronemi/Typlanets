/**
 * アプリの更新（Tauri updater）。配布先は GitHub Releases の latest.json で、署名は公開鍵で検証される。
 * 公開鍵や配布先が未設定のときは、確認時にエラーとして返す（アプリの動作には影響しない）。
 */
import { check, type Update } from '@tauri-apps/plugin-updater';
import { relaunch } from '@tauri-apps/plugin-process';

export type UpdateCheck =
	| { status: 'latest' }
	| { status: 'available'; version: string; notes: string; update: Update }
	| { status: 'error'; message: string };

/** 更新を確認する（`checkFn` はテスト用の差し替え） */
export async function checkForUpdate(checkFn: () => Promise<Update | null> = check): Promise<UpdateCheck> {
	try {
		const update = await checkFn();
		if (!update) return { status: 'latest' };
		return { status: 'available', version: update.version, notes: update.body ?? '', update };
	} catch (e) {
		return { status: 'error', message: e instanceof Error ? e.message : String(e) };
	}
}

/** ダウンロード・インストールして、アプリを再起動する。進捗は 0〜1（全体の大きさが不明なら null） */
export async function installUpdate(update: Update, onProgress?: (ratio: number | null) => void): Promise<void> {
	let total = 0;
	let received = 0;
	await update.downloadAndInstall((event) => {
		if (event.event === 'Started') total = event.data.contentLength ?? 0;
		else if (event.event === 'Progress') {
			received += event.data.chunkLength;
			onProgress?.(total > 0 ? Math.min(1, received / total) : null);
		}
	});
	await relaunch();
}
