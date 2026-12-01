import type { UserFont } from './userFonts';

// フォントの選択肢と、コンパイル用の前置き（preamble）を作る部品。

export type FontChoice = { latin: string; ja: string; math: string };

// 英文：typst.ts の標準フォント
export const LATIN_FONTS = ['Libertinus Serif', 'New Computer Modern', 'DejaVu Sans Mono'];

// 和文：static/fonts に置いた IPAex（family は、フォントファイル内のファミリー名）
export const JA_FONTS = [
  { label: 'IPAex 明朝', family: 'IPAexMincho' },
  { label: 'IPAex ゴシック', family: 'IPAexGothic' }
];

// 数式：OpenType MATH テーブルを持つフォントだけ
export const MATH_FONTS = ['New Computer Modern Math'];

export const DEFAULT_CHOICE: FontChoice = {
  latin: LATIN_FONTS[0],
  ja: JA_FONTS[0].family,
  math: MATH_FONTS[0]
};

// 保存済みの選択が、既定またはユーザー追加の選択肢に存在するものだけを採用する
export function sanitizeChoice(o: any, userFonts: UserFont[] = []): FontChoice {
  const c = { ...DEFAULT_CHOICE };
  if (!o) return c;

  const validLatin = new Set([
    ...LATIN_FONTS,
    ...userFonts.filter((f) => f.category === 'latin').map((f) => f.family)
  ]);
  const validJa = new Set([
    ...JA_FONTS.map((f) => f.family),
    ...userFonts.filter((f) => f.category === 'ja').map((f) => f.family)
  ]);
  const validMath = new Set([
    ...MATH_FONTS,
    ...userFonts.filter((f) => f.category === 'math').map((f) => f.family)
  ]);

  if (validLatin.has(o.latin)) c.latin = o.latin;
  if (validJa.has(o.ja)) c.ja = o.ja;
  if (validMath.has(o.math)) c.math = o.math;
  return c;
}

// Typst の文字列に入れるための最小限のエスケープ
const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/"/g, '\\"');

// 前置きの行数（エラーの行番号を補正するときに使う）
export const PREAMBLE_LINES = 2;

export function buildPreamble(c: FontChoice): string {
  return (
    `#set text(font: ("${esc(c.latin)}", "${esc(c.ja)}"))\n` +
    `#show math.equation: set text(font: ("${esc(c.math)}", "${esc(c.ja)}"))\n`
  );
}