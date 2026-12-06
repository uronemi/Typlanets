import { describe, expect, it } from 'vitest';
import { strToU8, unzipSync, zipSync } from 'fflate';
import type { Project } from '#lib/storage/types.ts';
import { buildProjectZip, buildProjectsZip, parseProjectZip, ZipLimitError, ZIP_MAX_FILES } from './projectZip.ts';

const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);

function makeProject(name: string, extra: Partial<Project> = {}): Project {
	return {
		id: 'id-' + name,
		name,
		entryFile: 'src/doc.typ',
		mode: 'slide',
		slideAspect: '4:3',
		files: [
			{ path: 'src/doc.typ', kind: 'text', content: '= 見出し\n本文', updatedAt: 1 },
			{ path: 'img/a.png', kind: 'binary', content: png, mimeType: 'image/png', updatedAt: 1 }
		],
		preloadFiles: [{ path: 'tpl.typ', kind: 'text', content: '#let x = 1', updatedAt: 1 }],
		publishedArtifact: { slug: 'secret-slug' } as Project['publishedArtifact'],
		createdAt: 1,
		updatedAt: 1,
		...extra
	};
}

describe('projectZip', () => {
	it('書き出した zip を読み込むと内容と設定が戻る（共有リンクは含めない）', () => {
		const zip = buildProjectZip(makeProject('テスト'));
		const [p] = parseProjectZip(zip, 'fallback');
		expect(p.name).toBe('テスト');
		expect(p.entryFile).toBe('src/doc.typ');
		expect(p.mode).toBe('slide');
		expect(p.slideAspect).toBe('4:3');
		expect(p.files.map((f) => f.path).sort()).toEqual(['img/a.png', 'src/doc.typ']);
		const img = p.files.find((f) => f.path === 'img/a.png');
		expect(img?.kind === 'binary' && Array.from(img.content)).toEqual(Array.from(png));
		expect(p.preloadFiles).toMatchObject([{ path: 'tpl.typ', kind: 'text', content: '#let x = 1' }]);
		expect(new TextDecoder().decode(zip)).not.toContain('secret-slug');
	});

	it('一括書き出しはプロジェクトごとのフォルダになり、読み込むと全プロジェクトが戻る', () => {
		const zip = buildProjectsZip([makeProject('A'), makeProject('A'), makeProject('B/C')]);
		const list = parseProjectZip(zip, 'fallback');
		expect(list).toHaveLength(3);
		expect(list.map((p) => p.name).sort()).toEqual(['A', 'A', 'B/C']);
		expect(list.every((p) => p.files.length === 2)).toBe(true);
	});

	it('整理用フォルダは一括書き出しでだけ引き継ぐ', () => {
		const project = makeProject('A', { projectFolder: '2026 春学期' });
		expect(parseProjectZip(buildProjectsZip([project]), 'x')[0].projectFolder).toBe('2026 春学期');
		expect(parseProjectZip(buildProjectZip(project), 'x')[0].projectFolder).toBeUndefined();
	});

	it('設定のない zip は 1 つのラッパーフォルダを外し、ゴミファイルや危険なパスは無視する', () => {
		const zip = zipSync({
			'proj/main.typ': strToU8('= A'),
			'proj/.git/config': strToU8('x'),
			'__MACOSX/proj/._main.typ': strToU8('x'),
			'proj/.DS_Store': strToU8('x'),
			'proj/../evil.typ': strToU8('x')
		});
		const [p] = parseProjectZip(zip, 'fallback');
		expect(p.name).toBe('proj');
		expect(p.files.map((f) => f.path)).toEqual(['main.typ']);
		expect(p.entryFile).toBeUndefined();
	});

	it('空のフォルダも書き出し→読み込みで残る（中身のあるフォルダは項目にしない）', () => {
		const zip = buildProjectZip(
			makeProject('フォルダ', { folders: ['empty', 'img', 'a/b'], preloadFolders: ['tpl-dir'] })
		);
		const names = Object.keys(unzipSync(zip));
		expect(names).toContain('empty/');
		expect(names).toContain('a/b/');
		expect(names).not.toContain('img/');
		const [p] = parseProjectZip(zip, 'fallback');
		expect(p.folders.sort()).toEqual(['a/b', 'empty']);
		expect(p.preloadFolders).toEqual(['tpl-dir']);
	});

	it('ラッパーフォルダつきの zip のディレクトリ項目からもフォルダを作る', () => {
		const zip = zipSync({
			'wrap/': new Uint8Array(0),
			'wrap/main.typ': strToU8('= A'),
			'wrap/figures/': new Uint8Array(0),
			'wrap/.git/': new Uint8Array(0)
		});
		const [p] = parseProjectZip(zip, 'fallback');
		expect(p.files.map((f) => f.path)).toEqual(['main.typ']);
		expect(p.folders).toEqual(['figures']);
	});

	it('ファイル数の上限を超える zip は拒否する', () => {
		const many: Record<string, Uint8Array> = {};
		for (let i = 0; i <= ZIP_MAX_FILES; i += 1) many[`f${i}.typ`] = strToU8('x');
		expect(() => parseProjectZip(zipSync(many), 'x')).toThrow(ZipLimitError);
	});

	it('zip でないデータはわかりやすいエラーにする', () => {
		expect(() => parseProjectZip(strToU8('not a zip'), 'x')).toThrow(/zip ファイルを読み込めませんでした/);
	});
});
