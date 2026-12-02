/**
 * 新規プロジェクトのテンプレート。
 * 外部パッケージ（@preview）には依存させない（オフラインでも、パッケージ取得に失敗しても動くように）。
 * 先頭のフォント指定は既定フォントの設定（buildDefaultMainTyp）に合わせる。
 */
import { buildDefaultMainTyp } from './fontCatalog';
import type { EditorMode, Project, ProjectFile } from './storage/types';

export interface ProjectTemplate {
	id: string;
	label: string;
	description: string;
	mode: EditorMode;
	slideAspect?: Project['slideAspect'];
	/** エントリは main.typ */
	files(font: string | null): ProjectFile[];
}

const fontLine = (font: string | null) => buildDefaultMainTyp(font).split('\n')[0];

const text = (path: string, content: string): ProjectFile => ({ path, kind: 'text', content, updatedAt: Date.now() });

const TODAY = '#datetime.today().display("[year]年[month padding:none]月[day padding:none]日")';

const report = (font: string | null) => `${fontLine(font)}
#set document(title: "レポートのタイトル", author: "名前")
#set page(paper: "a4", margin: (x: 25mm, y: 25mm), numbering: "1")
#set text(size: 11pt, lang: "ja")
#set par(justify: true, leading: 0.9em, first-line-indent: (amount: 1em, all: true))
#set heading(numbering: "1.1")
#show heading: set block(above: 1.6em, below: 1em)

#align(center)[
  #text(size: 18pt, weight: "bold")[レポートのタイトル]
  #v(0.6em)
  名前 \\
  ${TODAY}
]

#v(1em)
#outline(title: "目次")

= はじめに
このレポートでは〜について述べる。

== 背景
背景を書く。

= 方法
#figure(
  table(
    columns: 3,
    table.header[*項目*][*値*][*備考*],
    [A], [1.0], [—],
    [B], [2.5], [—],
  ),
  caption: [結果の一覧],
) <tab:result>

@tab:result に結果を示す。

= まとめ
まとめを書く。
`;

const paper = (font: string | null) => `${fontLine(font)}
#set document(title: "論文のタイトル", author: "著者名")
#set page(paper: "a4", margin: (x: 18mm, y: 20mm), numbering: "1", columns: 2)
#set columns(gutter: 8mm)
#set text(size: 10pt, lang: "ja")
#set par(justify: true, first-line-indent: (amount: 1em, all: true))
#set heading(numbering: "1.")
#set math.equation(numbering: "(1)")

#place(top + center, float: true, scope: "parent", clearance: 2em)[
  #text(size: 16pt, weight: "bold")[論文のタイトル]
  #v(0.4em)
  著者名#super[1] \\
  #text(size: 9pt)[#super[1]所属機関]
  #v(0.8em)
  #block(width: 88%)[
    #set align(left)
    #set par(first-line-indent: 0em)
    *概要* — ここに概要を書く。研究の目的、方法、結果を簡潔にまとめる。
  ]
]

= はじめに
本研究では〜を扱う @einstein1905。

= 理論
質量とエネルギーの関係は次の式で表される。
$ E = m c^2 $ <eq:energy>
@eq:energy より〜が分かる。

= 結果
結果を書く。

= おわりに
まとめを書く。

#bibliography("refs.bib", title: "参考文献")
`;

const refsBib = `@article{einstein1905,
  author  = {Einstein, Albert},
  title   = {Ist die Trägheit eines Körpers von seinem Energieinhalt abhängig?},
  journal = {Annalen der Physik},
  volume  = {323},
  number  = {13},
  pages   = {639--641},
  year    = {1905},
}
`;

const blankSlides = (font: string | null) =>
	`${fontLine(font)}\n#set text(size: 24pt)\n\n= スライド 1\n\nここに内容を書きます。\n\n#pagebreak()\n\n= スライド 2\n\n- 箇条書き\n- もう一つ`;

const presentation = (font: string | null) => `${fontLine(font)}
#set text(size: 22pt, lang: "ja")
#set page(margin: (x: 2.2em, y: 1.8em), footer: context align(right, text(size: 12pt, fill: luma(140), counter(page).display())))
#show heading.where(level: 1): it => block(below: 1em, text(size: 1.3em, fill: rgb("#1d3a8a"), it.body))

#align(center + horizon)[
  #text(size: 1.8em, weight: "bold")[発表のタイトル]
  #v(0.8em)
  発表者名 \\
  #text(size: 0.8em, fill: luma(100))[${TODAY}]
]

#pagebreak()

= 今日の内容

+ 背景
+ 提案
+ まとめ

#pagebreak()

= 提案

#grid(
  columns: (1fr, 1fr),
  gutter: 1.5em,
  [
    - ポイント 1
    - ポイント 2
  ],
  rect(width: 100%, height: 6em, fill: luma(235), radius: 6pt)[図を置く],
)

#pagebreak()

= まとめ

- 要点を 3 つ程度にまとめる
`;

const templateTyp = `// スライド用の関数。main.typ から #import して使う。
#let accent = rgb("#1d3a8a")

#let slide(title: none, body) = {
  pagebreak(weak: true)
  if title != none {
    block(below: 1em, text(size: 1.3em, weight: "bold", fill: accent, title))
  }
  body
}
`;

const slideCall = (font: string | null) => `#import "template.typ": slide
${fontLine(font)}
#set text(size: 22pt, lang: "ja")
#set page(margin: (x: 2.2em, y: 1.8em))

#slide[
  #align(center + horizon)[
    #text(size: 1.8em, weight: "bold")[発表のタイトル]
    #v(0.8em)
    発表者名
  ]
]

#slide(title: "はじめに")[
  - 背景
  - 目的
]

#slide(title: "まとめ")[
  まとめを書く。
]
`;

export const PROJECT_TEMPLATES: ProjectTemplate[] = [
	{
		id: 'blank',
		label: '空白',
		description: '見出しと数式だけのシンプルなドキュメント',
		mode: 'pdf',
		files: (font) => [text('main.typ', buildDefaultMainTyp(font))]
	},
	{
		id: 'report',
		label: 'レポート',
		description: '表紙・目次・見出し番号・図表つき',
		mode: 'pdf',
		files: (font) => [text('main.typ', report(font))]
	},
	{
		id: 'paper',
		label: '論文',
		description: '2 段組・概要・数式番号・参考文献（refs.bib）',
		mode: 'pdf',
		files: (font) => [text('main.typ', paper(font)), text('refs.bib', refsBib)]
	},
	{
		id: 'slides-blank',
		label: '空白',
		description: '#pagebreak() で区切るシンプルなスライド',
		mode: 'slide',
		slideAspect: '16:9',
		files: (font) => [text('main.typ', blankSlides(font))]
	},
	{
		id: 'slides-talk',
		label: '発表',
		description: '表紙・目次・2 段組・ページ番号つき',
		mode: 'slide',
		slideAspect: '16:9',
		files: (font) => [text('main.typ', presentation(font))]
	},
	{
		id: 'slides-function',
		label: 'スライド関数',
		description: 'template.typ の #slide(title: …)[…] で書く',
		mode: 'slide',
		slideAspect: '16:9',
		files: (font) => [text('main.typ', slideCall(font)), text('template.typ', templateTyp)]
	}
];

export function templatesFor(mode: EditorMode): ProjectTemplate[] {
	return PROJECT_TEMPLATES.filter((t) => t.mode === mode);
}
