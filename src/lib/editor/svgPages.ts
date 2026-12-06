import { t } from '#lib/ui/i18n.svelte.ts';
/**
 * typst.ts が出力する 1 枚の SVG（全ページ入り）を、ページごとの独立した SVG に分割する。
 * 公開リンク（各ページを <img> で表示）用。ブラウザ（DOMParser）でのみ動作する。
 */

const SVG_NS = 'http://www.w3.org/2000/svg';
const XMLNS_NS = 'http://www.w3.org/2000/xmlns/';
const XLINK_NS = 'http://www.w3.org/1999/xlink';

function sanitizeAndSerializeSvg(svgEl: SVGSVGElement): string {
  // サーバ側の検証（isDisallowedSvg）と同じ基準で、実行可能な要素・属性を取り除く
  for (const el of Array.from(svgEl.querySelectorAll('script, foreignObject'))) {
    el.remove();
  }
  for (const el of [svgEl, ...Array.from(svgEl.querySelectorAll('*'))]) {
    for (const attr of Array.from(el.attributes)) {
      const name = attr.name.toLowerCase();
      if (name.startsWith('on') || (/(^|:)href$/.test(name) && /^\s*javascript:/i.test(attr.value))) {
        el.removeAttribute(attr.name);
      }
    }
  }

  // setAttribute ではなく setAttributeNS(XMLNS_NS, ...) で二重 xmlns を防ぐ
  if (!svgEl.getAttribute('xmlns')) {
    svgEl.setAttributeNS(XMLNS_NS, 'xmlns', SVG_NS);
  }

  const serialized = new XMLSerializer().serializeToString(svgEl);
  if (serialized.includes('xlink:href') && !serialized.includes('xmlns:xlink=')) {
    svgEl.setAttributeNS(XMLNS_NS, 'xmlns:xlink', XLINK_NS);
    return new XMLSerializer().serializeToString(svgEl);
  }
  return serialized;
}

function parseTranslateOffset(transform: string | null): { x: number; y: number } {
  if (!transform) return { x: 0, y: 0 };
  const match = transform.match(/translate\(\s*([+-]?[\d.]+)(?:[\s,]+([+-]?[\d.]+))?\s*\)/);
  if (!match) return { x: 0, y: 0 };
  return {
    x: Number(match[1]) || 0,
    y: Number(match[2] ?? 0) || 0
  };
}

export function extractPagesFromTypstSvg(rawSvg: string): string[] {
  // typst.ts の <script> 内に XML 不正文字が含まれるため、XML パース前に除去する
  const scriptStripped = rawSvg.replace(/<script\b[\s\S]*?<\/script>/gi, '');

  const parser = new DOMParser();
  let topLevelSvgs: SVGSVGElement[] = [];

  // 1. まず image/svg+xml で厳密にパース（名前空間・大文字小文字を保持）
  const xmlDoc = parser.parseFromString(scriptStripped, 'image/svg+xml');
  if (
    !xmlDoc.querySelector('parsererror') &&
    xmlDoc.documentElement?.tagName.toLowerCase() === 'svg'
  ) {
    topLevelSvgs = [xmlDoc.documentElement as unknown as SVGSVGElement];
  } else {
    // 複数 <svg> が並んでいる場合や XML パース失敗時のフォールバック
    const htmlDoc = parser.parseFromString(scriptStripped, 'text/html');
    topLevelSvgs = Array.from(htmlDoc.body.children).filter(
      (el): el is SVGSVGElement => el.tagName.toLowerCase() === 'svg'
    );
  }

  if (topLevelSvgs.length === 0) {
    throw new Error(t('コンパイル結果に有効な SVG が含まれていません。'));
  }

  // すでにページごとに独立したトップレベル <svg> が複数ある場合
  if (topLevelSvgs.length > 1) {
    return topLevelSvgs.map((el) => sanitizeAndSerializeSvg(el.cloneNode(true) as SVGSVGElement));
  }

  const rootSvg = topLevelSvgs[0];
  const pageCount = rootSvg.querySelectorAll('g.typst-page').length;

  if (pageCount === 0) {
    return [sanitizeAndSerializeSvg(rootSvg.cloneNode(true) as SVGSVGElement)];
  }

  const rootViewBox = rootSvg.getAttribute('viewBox')?.trim().split(/[\s,]+/).map(Number);
  const fallbackWidth = rootViewBox && rootViewBox.length === 4 ? rootViewBox[2] : 595.28;
  const fallbackHeight = rootViewBox && rootViewBox.length === 4 ? rootViewBox[3] : 841.89;

  return Array.from({ length: pageCount }, (_, targetIdx) => {
    // rootSvg ごと複製して class="typst-doc" / <style> / 全 <defs> を丸ごと維持する
    const pageSvg = rootSvg.cloneNode(true) as SVGSVGElement;
    const clonedPages = Array.from(pageSvg.querySelectorAll('g.typst-page'));

    let targetPage: SVGGElement | null = null;
    clonedPages.forEach((p, idx) => {
      if (idx === targetIdx) {
        targetPage = p as SVGGElement;
      } else {
        p.remove();
      }
    });

    if (!targetPage) {
      return sanitizeAndSerializeSvg(pageSvg);
    }

    const el = targetPage as SVGGElement;
    const width = Number(el.getAttribute('data-page-width')) || fallbackWidth;
    const height = Number(el.getAttribute('data-page-height')) || fallbackHeight;

    // transform を消さず、translate(x, y) の位置に合わせて viewBox を切り出す
    const offset = parseTranslateOffset(el.getAttribute('transform'));
    pageSvg.setAttribute('viewBox', `${offset.x} ${offset.y} ${width} ${height}`);
    pageSvg.setAttribute('width', String(width));
    pageSvg.setAttribute('height', String(height));
    // root に残る文書全体の寸法は、1 ページ分の SVG では誤解のもとになるので消す
    pageSvg.removeAttribute('data-width');
    pageSvg.removeAttribute('data-height');

    // 対象ページの直前に白背景 <rect> を挿入
    const ownerDoc = pageSvg.ownerDocument ?? document;
    const bg = ownerDoc.createElementNS(SVG_NS, 'rect');
    bg.setAttribute('x', String(offset.x));
    bg.setAttribute('y', String(offset.y));
    bg.setAttribute('width', String(width));
    bg.setAttribute('height', String(height));
    bg.setAttribute('fill', '#ffffff');
    el.parentNode?.insertBefore(bg, el);

    return sanitizeAndSerializeSvg(pageSvg);
  });
}

/**
 * DOM に挿入済みの typst.ts SVG（全ページ入り）を、PDF ビューアのような見た目に整える。
 * 各ページに白い背景を敷き、ページ間に隙間を空ける。複製を作らないので軽い。
 * typst.ts の出力はページ背景が透明なので、ダークモードでも白い紙に見えるよう必ず背景を入れる。
 */
export function paginateInPlace(svg: SVGSVGElement, gap = 12): void {
  const pages = Array.from(svg.querySelectorAll<SVGGElement>('g.typst-page'));
  if (pages.length === 0) return;

  const doc = svg.ownerDocument;
  let y = 0;
  let maxWidth = 0;
  for (const page of pages) {
    const width = Number(page.getAttribute('data-page-width')) || 0;
    const height = Number(page.getAttribute('data-page-height')) || 0;
    if (!width || !height) return; // 想定外の形式はそのまま表示する

    const { x } = parseTranslateOffset(page.getAttribute('transform'));
    page.setAttribute('transform', `translate(${x}, ${y})`);

    const bg = doc.createElementNS(SVG_NS, 'rect');
    bg.setAttribute('width', String(width));
    bg.setAttribute('height', String(height));
    bg.setAttribute('fill', '#ffffff');
    page.insertBefore(bg, page.firstChild);

    maxWidth = Math.max(maxWidth, x + width);
    y += height + gap;
  }
  const totalHeight = y - gap;
  svg.setAttribute('viewBox', `0 0 ${maxWidth} ${totalHeight}`);
  svg.setAttribute('width', String(maxWidth));
  svg.setAttribute('height', String(totalHeight));
}
