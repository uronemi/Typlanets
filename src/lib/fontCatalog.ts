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

export function buildDefaultMainTyp(defaultFontFamily?: string | null): string {
  const trimmed = defaultFontFamily?.trim() ?? '';
  const sanitized = trimmed.replace(/["\\\r\n\0]/g, '');

  const fontDirective =
    !sanitized || sanitized === 'IPAexMincho'
      ? '#set text(font: ("Libertinus Serif", "IPAexMincho"))'
      : `#set text(font: ("${sanitized}", "IPAexMincho"))`;

  return `${fontDirective}\n\n= Hello, World\n\nこんにちは、Typst！\n\n$ E = m c^2 $`;
}