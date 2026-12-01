import { describe, expect, it } from 'vitest';
import { normalizeProjectPath, uniquePath } from './paths';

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
