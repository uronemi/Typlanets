import { describe, expect, it } from 'vitest';
import { buildFolderTree, liftOut, normalizeFolderPath, sortFolders } from './folderPaths';

describe('folderPaths', () => {
	it('パスを整える', () => {
		expect(normalizeFolderPath(' a / b //c/')).toBe('a/b/c');
		expect(normalizeFolderPath(' / ')).toBeUndefined();
		expect(normalizeFolderPath(undefined)).toBeUndefined();
	});

	it('祖先を補い、親の直後に子を並べる', () => {
		expect(sortFolders(['b', 'a/x/y', 'a b', 'b'])).toEqual(['a', 'a/x', 'a/x/y', 'a b', 'b']);
	});

	it('削除したフォルダの中身は 1 つ上に移る', () => {
		expect(liftOut('a/b', 'a/b')).toBe('a');
		expect(liftOut('a/b/c', 'a/b')).toBe('a/c');
		expect(liftOut('a', 'a')).toBe('');
		expect(liftOut('a/b', 'a')).toBe('b');
		expect(liftOut('ab/c', 'a')).toBe('ab/c');
	});

	it('サブフォルダを含めて件数を数える', () => {
		const [a] = buildFolderTree(['a', 'a/b'], [{ projectFolder: 'a' }, { projectFolder: 'a/b' }, {}]);
		expect(a.items).toHaveLength(1);
		expect(a.total).toBe(2);
		expect(a.children[0]).toMatchObject({ path: 'a/b', name: 'b', total: 1 });
	});
});
