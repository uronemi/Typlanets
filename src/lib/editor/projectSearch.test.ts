import { describe, expect, it } from 'vitest';
import { replaceAllInText, searchProject, validateQuery, type SearchOptions } from './projectSearch.ts';

const plain: SearchOptions = { caseSensitive: false, wholeWord: false, regex: false };
const files = [
	{ scope: 'files', path: 'main.typ', content: '= Intro\nHello world\n  hello again' },
	{ scope: 'files', path: 'b.typ', content: 'nothing here' },
	{ scope: 'preload', path: 't.typ', content: 'say HELLO' }
];

describe('searchProject', () => {
	it('大文字小文字を区別せず、行・列とプレビューを返す', () => {
		const r = searchProject(files, 'hello', plain);
		expect(r.total).toBe(3);
		expect(r.files.map((f) => f.path)).toEqual(['main.typ', 't.typ']);
		const [a, b] = r.files[0].matches;
		expect([a.line, a.col]).toEqual([2, 1]);
		expect([b.line, b.col]).toEqual([3, 3]);
		// 先頭の空白は詰めて、マッチ位置を保つ
		expect(b.preview.slice(b.previewStart, b.previewStart + b.previewLength)).toBe('hello');
	});

	it('大文字小文字の区別・単語単位', () => {
		expect(searchProject(files, 'hello', { ...plain, caseSensitive: true }).total).toBe(1);
		const src = [{ scope: 'files', path: 'x', content: 'cat concat cat_1 猫cat' }];
		const r = searchProject(src, 'cat', { ...plain, wholeWord: true });
		expect(r.files[0].matches.map((m) => m.col)).toEqual([1]);
	});

	it('正規表現と、空文字にマッチする式で止まらないこと', () => {
		expect(searchProject(files, 'h.l+o', { ...plain, regex: true }).total).toBe(3);
		expect(searchProject(files, 'x*', { ...plain, regex: true }).total).toBe(0);
		expect(validateQuery('(', { ...plain, regex: true })).not.toBeNull();
		expect(validateQuery('(', plain)).toBeNull();
	});

	it('上限を超えたら打ち切る', () => {
		const many = [{ scope: 'files', path: 'x', content: 'a '.repeat(30) }];
		const r = searchProject(many, 'a', plain, 10);
		expect(r.total).toBe(10);
		expect(r.truncated).toBe(true);
	});
});

describe('replaceAllInText', () => {
	it('通常の置換では $ をそのまま入れる', () => {
		expect(replaceAllInText('a.b a.b', 'a.b', plain, '$1')).toEqual({ content: '$1 $1', count: 2 });
	});

	it('正規表現の置換でグループを展開する', () => {
		const opts = { ...plain, regex: true };
		expect(replaceAllInText('x=1, y=2', '(\\w)=(\\d)', opts, '$2:$1')).toEqual({ content: '1:x, 2:y', count: 2 });
		expect(replaceAllInText('ab', '(?<first>a)', opts, '[$<first>$&$$]').content).toBe('[aa$]b');
	});

	it('複数行にまたがる正規表現と単語単位', () => {
		expect(replaceAllInText('cat concat', 'cat', { ...plain, wholeWord: true }, 'dog').content).toBe('dog concat');
		expect(replaceAllInText('a\nb', 'a\\nb', { ...plain, regex: true }, 'ab').content).toBe('ab');
	});
});
