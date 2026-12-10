import { describe, expect, it } from 'vitest';
import { hasRemoteRefs, resolveRemoteFiles, toRawUrl } from './remoteImports';
import type { ProjectFile } from './storage/types';

const RAW = 'https://raw.githubusercontent.com/o/r/main/';
const DIR = 'https:/raw.githubusercontent.com/o/r/main/';

const typ = (path: string, content: string): ProjectFile => ({ path, kind: 'text', content, updatedAt: 1 });

function loader(remote: Record<string, string>) {
	const requested: string[] = [];
	const load = async (url: string) => {
		requested.push(url);
		return url in remote ? { data: new TextEncoder().encode(remote[url]), fetchedAt: 2 } : null;
	};
	return { load, requested };
}

describe('toRawUrl', () => {
	it('github.com の blob URL を raw に直す', () => {
		expect(toRawUrl('https://github.com/o/r/blob/main/a/b.typ')).toBe(`${RAW}a/b.typ`);
	});

	it('GitHub 以外と http は取得しない', () => {
		expect(toRawUrl('https://example.com/a.typ')).toBeNull();
		expect(toRawUrl('http://raw.githubusercontent.com/o/r/main/a.typ')).toBeNull();
	});
});

describe('resolveRemoteFiles', () => {
	it('参照元のフォルダを起点に置き、取得先の相対参照もたどる', async () => {
		const { load } = loader({
			[`${RAW}t/lib.typ`]: '#import "../util.typ": a\n#image("logo.png")',
			[`${RAW}util.typ`]: '#let a = 1',
			[`${RAW}t/logo.png`]: 'png'
		});
		const files = await resolveRemoteFiles([typ('ch/a.typ', `#import "${RAW}t/lib.typ": *`)], load);
		expect(files.map((f) => [f.path, f.kind])).toEqual([
			[`ch/${DIR}t/lib.typ`, 'text'],
			[`ch/${DIR}util.typ`, 'text'],
			[`ch/${DIR}t/logo.png`, 'binary']
		]);
	});

	it('プロジェクト内の相対参照・パッケージ・GitHub 以外は取得しない', async () => {
		const { load, requested } = loader({});
		const source = '#import "a.typ"\n#import "@preview/x:0.1.0"\n#image("https://example.com/a.png")';
		expect(await resolveRemoteFiles([typ('main.typ', source)], load)).toEqual([]);
		expect(requested).toEqual([]);
	});

	it('取得できないファイルは含めない', async () => {
		const { load } = loader({});
		expect(await resolveRemoteFiles([typ('main.typ', `#include "${RAW}no.typ"`)], load)).toEqual([]);
	});

	it('互いに参照し合っても終わる', async () => {
		const { load } = loader({ [`${RAW}a.typ`]: '#import "b.typ"', [`${RAW}b.typ`]: '#import "a.typ"' });
		const files = await resolveRemoteFiles([typ('main.typ', `#import "${RAW}a.typ"`)], load);
		expect(files).toHaveLength(2);
	});
});

describe('resolveRemoteFiles の URL の形', () => {
	it('クエリやフラグメントが付いていても .typ の参照をたどる', async () => {
		const { load } = loader({ [`${RAW}a.typ`]: '#import "b.typ"', [`${RAW}b.typ`]: '' });
		const source = '#import "https://github.com/o/r/blob/main/a.typ?plain=1#L10"';
		const files = await resolveRemoteFiles([typ('main.typ', source)], load);
		expect(files.map((f) => f.kind)).toEqual(['text', 'text']);
	});

	it('別の関数には反応せず、CSL の指定はたどる', async () => {
		const { load, requested } = loader({});
		const source = `#my-image("${RAW}a.png")\n#bibliography(style: "${RAW}a.csl")`;
		await resolveRemoteFiles([typ('main.typ', source)], load);
		expect(requested).toEqual([`${RAW}a.csl`]);
	});
});

describe('hasRemoteRefs', () => {
	it('URL の参照があるときだけ true', () => {
		expect(hasRemoteRefs([`#import "${RAW}a.typ"`])).toBe(true);
		expect(hasRemoteRefs(['#link("https://github.com")', '#import "a.typ"'])).toBe(false);
	});
});
