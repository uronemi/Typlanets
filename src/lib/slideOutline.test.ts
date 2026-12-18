import { describe, expect, it } from 'vitest';
import { buildOutline, outlineIndexOf } from '#lib/slideOutline.ts';

describe('buildOutline', () => {
	it('カードごとにページ範囲を作る', () => {
		expect(buildOutline(['A', 'B', 'C'], [0, 1, 3], 5)).toEqual([
			{ title: 'A', start: 0, end: 0 },
			{ title: 'B', start: 1, end: 2 },
			{ title: 'C', start: 3, end: 4 }
		]);
	});

	it('先頭カードより前のページは「表紙」にする', () => {
		const items = buildOutline(['A', 'B'], [1, 2], 3);
		expect(items[0]).toEqual({ title: '表紙', start: 0, end: 0 });
		expect(items).toHaveLength(3);
	});

	it('カードに分割されない文書はページ単位にする', () => {
		const items = buildOutline(['全体'], [0], 4);
		expect(items.map((i) => i.title)).toEqual(['スライド 1', 'スライド 2', 'スライド 3', 'スライド 4']);
	});

	it('開始ページが不整合ならページ単位にする（範囲外・逆順・件数違い）', () => {
		expect(buildOutline(['A', 'B'], [0, 9], 3)).toHaveLength(3);
		expect(buildOutline(['A', 'B'], [2, 1], 3)).toHaveLength(3);
		expect(buildOutline(['A', 'B'], [0], 3)).toHaveLength(3);
	});

	it('ページがなければ空', () => {
		expect(buildOutline(['A'], [0], 0)).toEqual([]);
	});
});

describe('outlineIndexOf', () => {
	it('ページを含む項目を返す', () => {
		const items = buildOutline(['A', 'B'], [0, 2], 4);
		expect([0, 1, 2, 3].map((p) => outlineIndexOf(items, p))).toEqual([0, 0, 1, 1]);
		expect(outlineIndexOf(items, 9)).toBe(-1);
	});
});
