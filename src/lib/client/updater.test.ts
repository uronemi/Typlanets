import { describe, expect, it, vi } from 'vitest';

// Tauri のプラグインは実行環境が要るので、取り込み時だけ差し替える
vi.mock('@tauri-apps/plugin-updater', () => ({ check: vi.fn() }));
vi.mock('@tauri-apps/plugin-process', () => ({ relaunch: vi.fn() }));

import { checkForUpdate, installUpdate } from '#lib/client/updater.ts';
import type { Update } from '@tauri-apps/plugin-updater';

const fakeUpdate = (over: Partial<Update> = {}) => ({ version: '1.2.0', body: '修正', ...over }) as unknown as Update;

describe('checkForUpdate', () => {
	it('更新がなければ latest', async () => {
		expect(await checkForUpdate(async () => null)).toEqual({ status: 'latest' });
	});

	it('更新があればバージョンと内容を返す', async () => {
		const update = fakeUpdate();
		expect(await checkForUpdate(async () => update)).toMatchObject({ status: 'available', version: '1.2.0', notes: '修正' });
	});

	it('設定不備などの失敗は error として返し、投げない', async () => {
		const res = await checkForUpdate(async () => {
			throw new Error('pubkey がありません');
		});
		expect(res).toEqual({ status: 'error', message: 'pubkey がありません' });
	});
});

describe('installUpdate', () => {
	it('進捗を 0〜1 で通知する', async () => {
		const progress: (number | null)[] = [];
		const update = fakeUpdate({
			downloadAndInstall: async (cb: (e: unknown) => void) => {
				cb({ event: 'Started', data: { contentLength: 200 } });
				cb({ event: 'Progress', data: { chunkLength: 50 } });
				cb({ event: 'Progress', data: { chunkLength: 150 } });
			}
		} as unknown as Partial<Update>);
		await installUpdate(update, (r) => progress.push(r));
		expect(progress).toEqual([0.25, 1]);
	});

	it('大きさが不明なら null を通知する', async () => {
		const progress: (number | null)[] = [];
		const update = fakeUpdate({
			downloadAndInstall: async (cb: (e: unknown) => void) => {
				cb({ event: 'Started', data: {} });
				cb({ event: 'Progress', data: { chunkLength: 10 } });
			}
		} as unknown as Partial<Update>);
		await installUpdate(update, (r) => progress.push(r));
		expect(progress).toEqual([null]);
	});
});
