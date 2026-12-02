import { describe, expect, it } from 'vitest';
import { collectLabels, pathContext, relativePath } from './completion.ts';

describe('pathContext', () => {
	it('import / include / 画像などの文字列の中を判定する', () => {
		expect(pathContext('#import "ch')).toEqual({ kind: 'typ', partial: 'ch' });
		expect(pathContext('#include "')).toEqual({ kind: 'typ', partial: '' });
		expect(pathContext('#image("img/lo')).toEqual({ kind: 'image', partial: 'img/lo' });
		expect(pathContext('  #figure(image("a')).toEqual({ kind: 'image', partial: 'a' });
		expect(pathContext('#bibliography("re')).toEqual({ kind: 'bib', partial: 're' });
		expect(pathContext('#let d = csv("data/')).toEqual({ kind: 'csv', partial: 'data/' });
	});

	it('関係のない文字列や、閉じた文字列の後では補完しない', () => {
		expect(pathContext('#text("ab')).toBeNull();
		expect(pathContext('#image("a.png") and "x')).toBeNull();
		expect(pathContext('#my-image("a')).toBeNull();
	});
});

describe('relativePath', () => {
	it('補完しているファイルのフォルダから見た相対パスにする', () => {
		expect(relativePath('main.typ', 'img/a.png')).toBe('img/a.png');
		expect(relativePath('chapters/c1.typ', 'img/a.png')).toBe('../img/a.png');
		expect(relativePath('chapters/c1.typ', 'chapters/fig/b.png')).toBe('fig/b.png');
		expect(relativePath('a/b/c.typ', 'a/x.typ')).toBe('../x.typ');
	});
});

describe('collectLabels', () => {
	it('ラベルを集める（日本語を含む）', () => {
		expect(collectLabels('= A <intro>\n$ x $ <eq:1>\n#figure[] <図-1>\n a < b > c')).toEqual(['intro', 'eq:1', '図-1']);
	});
});
