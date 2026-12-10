import { describe, expect, it } from 'vitest';
import {
	INITIAL_DEFAULT_FONTS,
	buildFontPreamble,
	normalizeFontName,
	parseFontCategory,
	parseDefaultFonts,
	validateDefaultFonts
} from './fontCatalog';

describe('buildFontPreamble', () => {
	it('英文と和文の両方: 英文は欧文部分だけに使う', () => {
		expect(buildFontPreamble({ latin: 'New Computer Modern', ja: 'IPAexGothic', math: null })).toBe(
			'#set text(font: ((name: "New Computer Modern", covers: "latin-in-cjk"), "IPAexGothic"))'
		);
	});

	it('英文だけ', () => {
		expect(buildFontPreamble({ latin: 'DejaVu Sans Mono', ja: null, math: null })).toBe(
			'#set text(font: "DejaVu Sans Mono")'
		);
	});

	it('和文だけ: 指定していない英文フォントは書かない', () => {
		expect(buildFontPreamble({ latin: null, ja: 'IPAexMincho', math: null })).toBe(
			'#set text(font: "IPAexMincho")'
		);
	});

	it('すべて指定しない: 空', () => {
		expect(buildFontPreamble({ latin: null, ja: null, math: null })).toBe('');
	});

	it('数式は show ルールで指定する', () => {
		expect(buildFontPreamble({ latin: null, ja: null, math: 'STIX Two Math' })).toBe(
			'#show math.equation: set text(font: "STIX Two Math")'
		);
		expect(buildFontPreamble({ latin: 'A', ja: null, math: 'M' }).split('\n')).toEqual([
			'#set text(font: "A")',
			'#show math.equation: set text(font: "M")'
		]);
	});

	it('文字列リテラルを壊す文字は取り除く', () => {
		expect(buildFontPreamble({ latin: 'A"\\B', ja: null, math: null })).toBe('#set text(font: "AB")');
	});
});

describe('既定フォントの検証・読み込み', () => {
	it('初期値は英文を Typst の標準書体にする', () => {
		expect(buildFontPreamble(INITIAL_DEFAULT_FONTS)).toBe(
			'#set text(font: ((name: "Libertinus Serif", covers: "latin-in-cjk"), "IPAexMincho"))'
		);
	});

	it('normalizeFontName: 空は null、不正な文字は例外', () => {
		expect(normalizeFontName('  ')).toBeNull();
		expect(normalizeFontName(' Noto Serif JP ')).toBe('Noto Serif JP');
		expect(() => normalizeFontName('a"b')).toThrow();
		expect(() => normalizeFontName(1)).toThrow();
	});

	it('validateDefaultFonts: 不正なら例外', () => {
		expect(validateDefaultFonts({ latin: 'A', ja: null, math: '' })).toEqual({ latin: 'A', ja: null, math: null });
		expect(() => validateDefaultFonts({ latin: 'a\nb' })).toThrow();
		expect(() => validateDefaultFonts(null)).toThrow();
	});

	it('parseDefaultFonts: 壊れた値・未設定は初期値、指定しない（null）は保つ', () => {
		expect(parseDefaultFonts(null)).toEqual(INITIAL_DEFAULT_FONTS);
		expect(parseDefaultFonts('{broken')).toEqual(INITIAL_DEFAULT_FONTS);
		expect(parseDefaultFonts('{"latin":"A","ja":null,"math":null}')).toEqual({ latin: 'A', ja: null, math: null });
		expect(parseDefaultFonts({ latin: 'a"b' })).toEqual(INITIAL_DEFAULT_FONTS);
	});
});

describe('parseFontCategory', () => {
	it('不明な値と欠落は英文にする', () => {
		expect(parseFontCategory('ja')).toBe('ja');
		expect(parseFontCategory('math')).toBe('math');
		expect(parseFontCategory('x')).toBe('latin');
		expect(parseFontCategory(null)).toBe('latin');
	});
});
