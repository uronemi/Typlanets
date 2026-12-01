// コンパイル用の複製だけを書き換えるための部品。元のソースは変更しない。

export const WRAPPER_PATH = '/__wrapped/cetz.typ';

// cetz の代わりに import させるラッパー。
// 本物の cetz は「@preview/cetz:0.3.4」のまま import する。
// 書き換えるのは複製側だけなので、ラッパー内の import は捕捉されず再帰しない。
//
// 実験 1（Step 15d-α1）：
//   <canvas-info> として、次の 2 種類の metadata を出す。
//   - canvas-start : キャンバス直前の here().position()
//   - canvas-size  : プローブなし（OFF 相当）と、プローブ位置に空の box を置いた
//                    もの（ON 相当）のキャンバス寸法（pt）
//   measure は context 内で、here() を含まないコンテンツに対してだけ行う。
export const WRAPPER_SOURCE = `
#import "@preview/cetz:0.3.4" as _real
#import "@preview/cetz:0.3.4": *

#let _probe(id, x, y) = _real.draw.content(
  (x, y),
  box(width: 0pt, height: 0pt)[
    #context [#metadata((id: id, pos: here().position())) <grid-probe>]
  ],
)

// 寸法測定用。位置を取らない空の box だけを置く（バウンディングへの影響は _probe と同じ）
#let _plain(x, y) = _real.draw.content((x, y), box(width: 0pt, height: 0pt))

#let canvas(..args) = {
  let pos = args.pos()
  let named = args.named()
  let body = pos.last()
  let rest = pos.slice(0, -1)

  if sys.inputs.at("editor-grid", default: "false") != "true" {
    return _real.canvas(..rest, ..named, body)
  }

  let off = _real.canvas(..rest, ..named, body)
  let plain = _real.canvas(..rest, ..named, {
    body
    _plain(0, 0)
    _plain(1, 0)
    _plain(0, 1)
  })
  let on = _real.canvas(..rest, ..named, {
    body
    _probe("00", 0, 0)
    _probe("10", 1, 0)
    _probe("01", 0, 1)
  })

  {
    context [#metadata((kind: "canvas-start", pos: here().position())) <canvas-info>]
    on
    context {
      let a = measure(off)
      let b = measure(plain)
      [#metadata((
        kind: "canvas-size",
        off-w: a.width.pt(), off-h: a.height.pt(),
        on-w: b.width.pt(), on-h: b.height.pt(),
      )) <canvas-info>]
    }
  }
}
`;

// #import "@preview/cetz:0.3.4" （as 付きも可）を、ラッパーの import に置き換える。
// 「: *」などの形はまだ対象外（そのまま残す）。行数は変わらない。
export function wrapSource(text: string): string {
  return text.replace(
    /#import\s+"@preview\/cetz:0\.3\.4"(?:\s+as\s+(\w+))?(?!\s*:)/g,
    (_m, alias) => `#import "${WRAPPER_PATH}" as ${alias ?? 'cetz'}`
  );
}