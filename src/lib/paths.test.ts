import { describe, expect, it } from 'vitest';
import { ancestorDirs, isInside, normalizeProjectPath, reparent, uniquePath } from './paths';

describe('normalizeProjectPath', () => {
  it.each([
    ['main.typ', 'main.typ'],
    ['/main.typ', 'main.typ'],
    ['./main.typ', 'main.typ'],
    ['a//b/./c.typ', 'a/b/c.typ'],
    ['chapters\\one.typ', 'chapters/one.typ'],
    ['  img/fig.png  ', 'img/fig.png']
  ])('%s → %s', (input, expected) => {
    expect(normalizeProjectPath(input)).toBe(expected);
  });

  it.each(['', '/', '../x.typ', 'a/../b.typ', 'a/ b.typ', 'bad\u0000.typ', 'a:b.typ'])(
    'rejects %j',
    (input) => {
      expect(normalizeProjectPath(input)).toBeNull();
    }
  );
});

describe('uniquePath', () => {
  it('appends a counter before the extension', () => {
    const taken = new Set(['a.typ', 'a 2.typ', 'dir/x']);
    expect(uniquePath('a.typ', (p) => taken.has(p))).toBe('a 3.typ');
    expect(uniquePath('dir/x', (p) => taken.has(p))).toBe('dir/x 2');
    expect(uniquePath('new.typ', (p) => taken.has(p))).toBe('new.typ');
  });
});

describe('フォルダ操作の補助', () => {
  it('isInside: 自身と配下だけ（名前の前方一致は含まない）', () => {
    expect(isInside('img', 'img')).toBe(true);
    expect(isInside('img/a.png', 'img')).toBe(true);
    expect(isInside('images/a.png', 'img')).toBe(false);
  });

  it('reparent: 配下のパスの先頭を付け替える', () => {
    expect(reparent('img/a.png', 'img', 'assets/img')).toBe('assets/img/a.png');
    expect(reparent('img', 'img', 'pics')).toBe('pics');
    expect(reparent('images/a.png', 'img', 'pics')).toBe('images/a.png');
  });

  it('ancestorDirs', () => {
    expect(ancestorDirs('a/b/c.typ')).toEqual(['a', 'a/b']);
    expect(ancestorDirs('main.typ')).toEqual([]);
  });
});
