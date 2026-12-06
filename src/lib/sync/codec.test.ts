import { describe, expect, it } from 'vitest';
import type { Project } from '#lib/storage/types.ts';
import { decodeProject, decodeTemplate, encodeProject, encodeTemplate } from './codec';

const project: Project = {
	id: 'abc',
	name: 'テスト',
	entryFile: 'main.typ',
	mode: 'slide',
	files: [
		{ path: 'main.typ', kind: 'text', content: '= 見出し', updatedAt: 11 },
		{ path: '.gitignore', kind: 'text', content: 'out', updatedAt: 12 },
		{ path: 'img/a.png', kind: 'binary', content: new Uint8Array([1, 2, 3]), mimeType: 'image/png', updatedAt: 13 }
	],
	preloadFiles: [{ path: 'local.typ', kind: 'text', content: '', updatedAt: 14 }],
	folders: ['empty'],
	preloadFolders: [],
	projectFolder: '大学/春',
	createdAt: 1,
	updatedAt: 20,
	movedAt: 21
};

describe('sync codec', () => {
	it('プロジェクトをそのまま戻せる', () => {
		expect(decodeProject(encodeProject(project), 'abc')).toEqual(project);
	});

	it('別の項目や不正なパスは拒否する', () => {
		expect(() => decodeProject(encodeProject(project), 'other')).toThrow();
		const bad = encodeTemplate({ path: '../x.typ', kind: 'text', content: '', updatedAt: 1 });
		expect(() => decodeTemplate(bad, '../x.typ')).toThrow();
	});
});
