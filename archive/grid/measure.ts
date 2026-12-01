import { compileToSvg, compileWrapped, queryMeta, queryWrapped } from './compiler';

type Pt = { x: number; y: number };

const toPt = (s: unknown) => parseFloat(String(s));

// SVG の先頭タグから width / height / viewBox を読む
function svgSize(svg: string) {
  const tag = svg.match(/<svg[^>]*>/)?.[0] ?? '';
  const get = (name: string) => tag.match(new RegExp(name + '="([^"]*)"'))?.[1] ?? '';
  return { width: get('width'), height: get('height'), viewBox: get('viewBox') };
}

function pickPos(items: any[], id?: string): Pt | null {
  const it = items.find((i) => i?.value?.pos && (id === undefined || String(i.value.id) === id));
  return it ? { x: toPt(it.value.pos.x), y: toPt(it.value.pos.y) } : null;
}

// OFF（元のソース）と ON（ラッパー）を両方コンパイルして、数値を並べる
export async function measure(text: string) {
  const off = await compileToSvg(text);
  const on = await compileWrapped(text);
  if (!off || !on || !off.ok || !on.ok) return { error: 'コンパイルに失敗しました' };

  const refOff = pickPos(await queryMeta(text, {}, '<ref-probe>'));
  const refOn = pickPos(await queryWrapped(text, '<ref-probe>'));
  const grid = await queryWrapped(text, '<grid-probe>');
  const p00 = pickPos(grid, '00');
  const p10 = pickPos(grid, '10');
  const p01 = pickPos(grid, '01');

  const info = await queryWrapped(text, '<canvas-info>');
  const canvasInfo = info.map((i) => i.value);
  const sizeOff = svgSize(off.svg);
  const sizeOn = svgSize(on.svg);

  const shift =
    refOff && refOn ? { dx: refOn.x - refOff.x, dy: refOn.y - refOff.y } : null;
  
  // 寸法差と ON のプローブ位置から、図形のずれを推定する
  const wOn = toPt(sizeOn.width);
  const hOn = toPt(sizeOn.height);
  const dW = wOn - toPt(sizeOff.width);
  const dH = hOn - toPt(sizeOff.height);
  let estimated: { dx: number; dy: number } | null = null;
  if (p00 && p10 && p01) {
    const originAtLeft = p00.x < wOn - p10.x; // 原点が左端側にあるか
    const originAtTop = p01.y < hOn - p00.y; // 原点が上端側にあるか
    estimated = {
      dx: dW > 0 && originAtLeft ? dW : 0,
      dy: dH > 0 && originAtTop ? dH : 0
    };
  }
  const estimateError =
    estimated && shift
      ? { dx: estimated.dx - shift.dx, dy: estimated.dy - shift.dy }
      : null;

  return {
    sizeOff,
    sizeOn,
    dWidth: toPt(sizeOn.width) - toPt(sizeOff.width),
    dHeight: toPt(sizeOn.height) - toPt(sizeOff.height),
    refOff,
    refOn,
    shift, // 図形が ON でどれだけ動いたか（pt）
    estimated,
    estimateError,
    p00,
    p10,
    p01,
    wOn,
    hOn,
    canvasInfo,
  };
}