import { describe, expect, it } from 'vitest';
import { planSync, type LocalItem, type RemoteItem, type SyncedItem } from './plan';

const run = (local: LocalItem | null, remote: Omit<RemoteItem, 'key'> | null, synced?: SyncedItem) =>
	planSync(new Map(local ? [['a', local]] : []), remote ? [{ key: 'a', ...remote }] : [], synced ? { a: synced } : {})[0]
		?.type ?? null;
const at = (stamp: number, deleted = false) => ({ stamp, deleted });

describe('planSync', () => {
	it('片方にしかないものは移す', () => {
		expect(run(at(1), null)).toBe('upload');
		expect(run(null, at(1))).toBe('download');
	});

	it('端末にないだけならサーバーから取り直す（削除とみなさない）', () => {
		expect(run(null, at(5), { l: 5, r: 5 })).toBe('download');
	});

	it('食い違ったら新しい方を採る', () => {
		expect(run(at(3), at(2), { l: 1, r: 1 })).toBe('upload');
		expect(run(at(2), at(3), { l: 1, r: 1 })).toBe('download');
	});

	it('削除も新しい方を採る', () => {
		expect(run(at(3, true), at(2))).toBe('deleteRemote');
		expect(run(at(2, true), at(3))).toBe('download');
		expect(run(at(2), at(3, true))).toBe('deleteLocal');
		expect(run(at(3), at(2, true))).toBe('upload');
		expect(run(at(3, true), at(2, true))).toBe('forget');
		expect(run(null, at(2, true))).toBeNull();
	});

	it('そろっていれば何もしない（サーバーが時刻を丸めた場合も）', () => {
		expect(run(at(2), at(2), { l: 2, r: 2 })).toBeNull();
		expect(run(at(9), at(2), { l: 9, r: 2 })).toBeNull();
		expect(run(at(2), at(2))).toBe('mark');
	});
});
