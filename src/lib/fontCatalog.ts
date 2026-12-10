// 標準同梱フォントおよび R2 配信対応フォントのカタログ・ライセンス定義

export type CatalogFontCategory = 'latin' | 'ja' | 'math';

export interface BuiltinFontInfo {
  id: string;
  label: string;
  family: string;
  category: CatalogFontCategory;
  description: string;
  licenseName: string;
  licenseUrl: string;
  copyright: string;
}

export interface DistributedFontFile {
  fileName: string;
  weightLabel: string;
  r2Key: string;
  upstreamUrl: string;
  contentType: string;
}

export interface DistributedFontEntry {
  id: string;
  version: string;
  label: string;
  family: string;
  category: CatalogFontCategory;
  description: string;
  approxSizeLabel: string;
  licenseName: string;
  licenseUrl: string;
  copyright: string;
  sourceUrl: string;
  files: DistributedFontFile[];
}

export const BUILTIN_FONTS: BuiltinFontInfo[] = [
  {
    id: 'ipaex-mincho',
    label: 'IPAex明朝',
    family: 'IPAexMincho',
    category: 'ja',
    description: '標準同梱の和文フォント（Regular のみ）',
    licenseName: 'IPA Font License Agreement v1.0',
    licenseUrl: 'https://moji.or.jp/ipafont/license/',
    copyright: 'Copyright (c) Information-technology Promotion Agency, Japan (IPA), 2003-2014.'
  },
  {
    id: 'ipaex-gothic',
    label: 'IPAexゴシック',
    family: 'IPAexGothic',
    category: 'ja',
    description: '標準同梱の和文ゴシック体（Regular のみ）',
    licenseName: 'IPA Font License Agreement v1.0',
    licenseUrl: 'https://moji.or.jp/ipafont/license/',
    copyright: 'Copyright (c) Information-technology Promotion Agency, Japan (IPA), 2003-2014.'
  }
];

export const DISTRIBUTED_FONTS: DistributedFontEntry[] = [
  {
    id: 'biz-udpgothic',
    version: '1.0.0',
    label: 'BIZ UDPゴシック',
    family: 'BIZ UDPGothic',
    category: 'ja',
    description: '読みやすさ重視のユニバーサルデザイン和文ゴシック（太字 Bold 対応）',
    approxSizeLabel: '約 8.8 MB (Regular + Bold)',
    licenseName: 'SIL Open Font License 1.1',
    licenseUrl: 'https://openfontlicense.org/',
    copyright: 'Copyright 2022 The Morisawa BIZ UD Gothic Project Authors',
    sourceUrl: 'https://fonts.google.com/specimen/BIZ+UDPGothic',
    files: [
      {
        fileName: 'BIZUDPGothic-Regular.ttf',
        weightLabel: 'Regular',
        r2Key: 'fonts/biz-udpgothic/1.0.0/BIZUDPGothic-Regular.ttf',
        upstreamUrl:
          'https://raw.githubusercontent.com/google/fonts/main/ofl/bizudpgothic/BIZUDPGothic-Regular.ttf',
        contentType: 'font/ttf'
      },
      {
        fileName: 'BIZUDPGothic-Bold.ttf',
        weightLabel: 'Bold',
        r2Key: 'fonts/biz-udpgothic/1.0.0/BIZUDPGothic-Bold.ttf',
        upstreamUrl:
          'https://raw.githubusercontent.com/google/fonts/main/ofl/bizudpgothic/BIZUDPGothic-Bold.ttf',
        contentType: 'font/ttf'
      }
    ]
  },
  {
    id: 'biz-udpmincho',
    version: '1.0.0',
    label: 'BIZ UDP明朝',
    family: 'BIZ UDPMincho',
    category: 'ja',
    description: '読みやすさ重視のユニバーサルデザイン和文明朝（太字 Bold 対応）',
    approxSizeLabel: '約 10.2 MB (Regular + Bold)',
    licenseName: 'SIL Open Font License 1.1',
    licenseUrl: 'https://openfontlicense.org/',
    copyright: 'Copyright 2022 The Morisawa BIZ UD Mincho Project Authors',
    sourceUrl: 'https://fonts.google.com/specimen/BIZ+UDPMincho',
    files: [
      {
        fileName: 'BIZUDPMincho-Regular.ttf',
        weightLabel: 'Regular',
        r2Key: 'fonts/biz-udpmincho/1.0.0/BIZUDPMincho-Regular.ttf',
        upstreamUrl:
          'https://raw.githubusercontent.com/google/fonts/main/ofl/bizudpmincho/BIZUDPMincho-Regular.ttf',
        contentType: 'font/ttf'
      },
      {
        fileName: 'BIZUDPMincho-Bold.ttf',
        weightLabel: 'Bold',
        r2Key: 'fonts/biz-udpmincho/1.0.0/BIZUDPMincho-Bold.ttf',
        upstreamUrl:
          'https://raw.githubusercontent.com/google/fonts/main/ofl/bizudpmincho/BIZUDPMincho-Bold.ttf',
        contentType: 'font/ttf'
      }
    ]
  },
  {
    id: 'stix-two-math',
    version: '1.0.0',
    label: 'STIX Two Math',
    family: 'STIX Two Math',
    category: 'math',
    description: '論文・科学技術向けの OpenType 数式フォント',
    approxSizeLabel: '約 1.1 MB (Regular)',
    licenseName: 'SIL Open Font License 1.1',
    licenseUrl: 'https://openfontlicense.org/',
    copyright: 'Copyright 2001-2021 The STI Pub Companies',
    sourceUrl: 'https://fonts.google.com/specimen/STIX+Two+Math',
    files: [
      {
        fileName: 'STIXTwoMath-Regular.ttf',
        weightLabel: 'Regular',
        r2Key: 'fonts/stix-two-math/1.0.0/STIXTwoMath-Regular.ttf',
        upstreamUrl:
          'https://raw.githubusercontent.com/google/fonts/main/ofl/stixtwomath/STIXTwoMath-Regular.ttf',
        contentType: 'font/ttf'
      }
    ]
  },
  {
    id: 'ibm-plex-mono',
    version: '1.0.0',
    label: 'IBM Plex Mono',
    family: 'IBM Plex Mono',
    category: 'latin',
    description: 'コードブロック・技術ドキュメント向けの等幅フォント（太字 Bold 対応）',
    approxSizeLabel: '約 220 KB (Regular + Bold)',
    licenseName: 'SIL Open Font License 1.1',
    licenseUrl: 'https://openfontlicense.org/',
    copyright: 'Copyright 2017 IBM Corp.',
    sourceUrl: 'https://fonts.google.com/specimen/IBM+Plex+Mono',
    files: [
      {
        fileName: 'IBMPlexMono-Regular.ttf',
        weightLabel: 'Regular',
        r2Key: 'fonts/ibm-plex-mono/1.0.0/IBMPlexMono-Regular.ttf',
        upstreamUrl:
          'https://raw.githubusercontent.com/google/fonts/main/ofl/ibmplexmono/IBMPlexMono-Regular.ttf',
        contentType: 'font/ttf'
      },
      {
        fileName: 'IBMPlexMono-Bold.ttf',
        weightLabel: 'Bold',
        r2Key: 'fonts/ibm-plex-mono/1.0.0/IBMPlexMono-Bold.ttf',
        upstreamUrl:
          'https://raw.githubusercontent.com/google/fonts/main/ofl/ibmplexmono/IBMPlexMono-Bold.ttf',
        contentType: 'font/ttf'
      }
    ]
  }
];

export function findDistributedFontFile(
  fontId: string,
  fileName: string
): { entry: DistributedFontEntry; file: DistributedFontFile } | null {
  const entry = DISTRIBUTED_FONTS.find((f) => f.id === fontId);
  if (!entry) return null;
  const file = entry.files.find((item) => item.fileName === fileName);
  if (!file) return null;
  return { entry, file };
}

/** Typst（typst.ts）に最初から入っているフォント（読み込み不要） */
export const TYPST_STANDARD_FONTS: { family: string; category: CatalogFontCategory; description: string }[] = [
  { family: 'Libertinus Serif', category: 'latin', description: 'Typst の標準の本文書体' },
  { family: 'New Computer Modern', category: 'latin', description: 'LaTeX 風の本文書体' },
  { family: 'DejaVu Sans Mono', category: 'latin', description: '等幅（コードの標準）' },
  { family: 'New Computer Modern Math', category: 'math', description: 'Typst の標準の数式書体' }
];

/* ------------------------------------------------------------------ */
/* 新規プロジェクトの既定フォント                                         */
/* ------------------------------------------------------------------ */

/** 分類の値を検証する（不明な値と欠落は英文） */
export function parseFontCategory(raw: unknown): CatalogFontCategory {
  return raw === 'ja' || raw === 'math' ? raw : 'latin';
}

/** 英文・和文・数式それぞれの既定フォント。null は「指定しない」 */
export interface DefaultFonts {
  latin: string | null;
  ja: string | null;
  math: string | null;
}

export const DEFAULT_FONT_KINDS = ['latin', 'ja', 'math'] as const;
export type DefaultFontKind = (typeof DEFAULT_FONT_KINDS)[number];

/** まだ一度も設定していないときの値（英字は Typst の標準書体、和文は IPAex明朝） */
export const INITIAL_DEFAULT_FONTS: DefaultFonts = { latin: 'Libertinus Serif', ja: 'IPAexMincho', math: null };

/**
 * フォント名を検証する（Typst の文字列リテラルに埋め込むため、" \ 改行は使えない）。
 * 空なら null（指定しない）。不正なら例外を投げる。
 */
export function normalizeFontName(raw: unknown): string | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw !== 'string') throw new Error('フォント名は文字列で指定してください。');
  const trimmed = raw.trim();
  if (trimmed.length === 0) return null;
  if (trimmed.length > 100) throw new Error('フォント名は 100 文字以内で指定してください。');
  if (/["\\\r\n\0]/.test(trimmed)) {
    throw new Error('フォント名に使用できない文字（ダブルクォート・バックスラッシュ・改行）が含まれています。');
  }
  return trimmed;
}

/** 保存されていた値（JSON など）を DefaultFonts にする。形が不正な項目は初期値に戻す */
export function parseDefaultFonts(raw: unknown): DefaultFonts {
  let value = raw;
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value);
    } catch {
      return { ...INITIAL_DEFAULT_FONTS };
    }
  }
  if (!value || typeof value !== 'object') return { ...INITIAL_DEFAULT_FONTS };
  const obj = value as Record<string, unknown>;
  const out = { ...INITIAL_DEFAULT_FONTS };
  for (const kind of DEFAULT_FONT_KINDS) {
    if (!(kind in obj)) continue;
    try {
      out[kind] = normalizeFontName(obj[kind]);
    } catch {
      // 不正な値は初期値のまま
    }
  }
  return out;
}

/** 入力を検証して DefaultFonts にする（不正なら例外） */
export function validateDefaultFonts(raw: unknown): DefaultFonts {
  if (!raw || typeof raw !== 'object') throw new Error('フォント設定の形式が正しくありません。');
  const obj = raw as Record<string, unknown>;
  return { latin: normalizeFontName(obj.latin), ja: normalizeFontName(obj.ja), math: normalizeFontName(obj.math) };
}

const quote = (name: string) => `"${name.replace(/["\\\r\n\0]/g, '')}"`;

/**
 * 新規プロジェクトの main.typ の先頭に書くフォント指定。すべて「指定しない」なら空文字列。
 * 英文と和文の両方を指定したときは、英文フォントを欧文部分だけに使う（covers: "latin-in-cjk"）。
 */
export function buildFontPreamble(fonts: DefaultFonts): string {
  const latin = fonts.latin?.trim() || null;
  const ja = fonts.ja?.trim() || null;
  const math = fonts.math?.trim() || null;
  const lines: string[] = [];
  if (latin && ja) {
    lines.push(`#set text(font: ((name: ${quote(latin)}, covers: "latin-in-cjk"), ${quote(ja)}))`);
  } else if (latin) {
    lines.push(`#set text(font: ${quote(latin)})`);
  } else if (ja) {
    lines.push(`#set text(font: ${quote(ja)})`);
  }
  if (math) lines.push(`#show math.equation: set text(font: ${quote(math)})`);
  return lines.join('\n');
}
