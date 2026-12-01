import type { EditorMode } from './storage';
import type { PagePreset } from './compiler';

export type SlideAspect = '16:9' | '4:3' | 'custom';

export type SlideCard = {
  id: string;
  /** 'raw' は先頭の共通設定や区切り規則外の生コード、'slide' はスライド本体 */
  kind: 'raw' | 'slide';
  content: string;
  /** 再結合時にカードの直前へ挟む区切り文字列（ラウンドトリップ保持用） */
  leadingDelimiter: string;
};

export type ParsedDeck = {
  dialect: 'pagebreak' | 'slide-call';
  cards: SlideCard[];
  /** 最後のカードの後ろに続く空白（ラウンドトリップ保持用） */
  trailing?: string;
};

/**
 * スライドモードでのコンパイル時に適用する用紙プリセットを返す。
 * 実際の適用は compiler.ts がラッパーエントリ経由で行う（元ソースは書き換えない）。
 */
export function slidePagePreset(mode: EditorMode, aspect: SlideAspect): PagePreset {
  if (mode !== 'slide' || aspect === 'custom') return null;
  return aspect === '4:3' ? 'presentation-4-3' : 'presentation-16-9';
}

// #slide-number などを誤検出しないよう、識別子の続き（英数字・_・-）を除外する
const SLIDE_CALL_RE = /^#slide(?![\w-])/;

let seq = 0;
function nextCardId(): string {
  seq += 1;
  return `card-${Date.now()}-${seq}`;
}

const OPENERS: Record<string, string> = { '(': ')', '[': ']', '{': '}' };

/**
 * src[start] にある開き括弧に対応する閉じ括弧の直後の index を返す。
 * - コードモード（( と {）では "..." を文字列として扱う
 * - マークアップモード（[ の中）では " は通常の文字、\ はエスケープ、`...` は raw として扱う
 * - // コメントはマークアップ中の URL（https:// など）を誤検出しないよう、直前が ':' の場合は無視する
 * 対応が取れないまま末尾に達した場合は src.length を返す。
 */
export function skipBalanced(src: string, start: number): number {
  const stack: string[] = [];
  let i = start;
  const len = src.length;

  while (i < len) {
    const ch = src[i];
    const next = src[i + 1];
    const top = stack[stack.length - 1];
    const inMarkup = top === '[';

    // コメント
    if (ch === '/' && next === '/' && !(inMarkup && src[i - 1] === ':')) {
      const nl = src.indexOf('\n', i + 2);
      i = nl === -1 ? len : nl;
      continue;
    }
    if (ch === '/' && next === '*') {
      const end = src.indexOf('*/', i + 2);
      i = end === -1 ? len : end + 2;
      continue;
    }

    if (inMarkup) {
      if (ch === '\\') {
        i += 2;
        continue;
      }
      if (ch === '`') {
        let ticks = 0;
        while (src[i + ticks] === '`') ticks += 1;
        const fence = '`'.repeat(ticks);
        const end = src.indexOf(fence, i + ticks);
        i = end === -1 ? len : end + ticks;
        continue;
      }
    } else if (ch === '"') {
      i += 1;
      while (i < len && src[i] !== '"') {
        i += src[i] === '\\' ? 2 : 1;
      }
      i += 1;
      continue;
    }

    if (ch in OPENERS) {
      stack.push(ch);
    } else if (top && ch === OPENERS[top]) {
      stack.pop();
      if (stack.length === 0) return i + 1;
    }
    i += 1;
  }
  return len;
}

/**
 * 指定 index から始まるトップレベルの 1 行（途中で開いた括弧は閉じるまで継続）の
 * 終了位置（改行の次の index）を返す。
 */
function scanBalancedEnd(src: string, start: number): number {
  let i = start;
  const len = src.length;

  while (i < len) {
    const ch = src[i];
    const next = src[i + 1];

    if (ch === '/' && next === '/') {
      const nl = src.indexOf('\n', i + 2);
      return nl === -1 ? len : nl + 1;
    }
    if (ch === '/' && next === '*') {
      const end = src.indexOf('*/', i + 2);
      if (end === -1) return len;
      i = end + 2;
      continue;
    }
    if (ch === '"') {
      i += 1;
      while (i < len && src[i] !== '"' && src[i] !== '\n') {
        i += src[i] === '\\' ? 2 : 1;
      }
      i += 1;
      continue;
    }
    if (ch in OPENERS) {
      i = skipBalanced(src, i);
      continue;
    }
    if (ch === '\n') return i + 1;
    i += 1;
  }
  return len;
}

/**
 * 先頭にある #import / #include / #set / #show / #let などの共通設定ブロックを分離する。
 * ファイル全体が設定のみで本文がない場合は分離しない。
 */
function splitLeadingPreamble(source: string): {
  preamble: string;
  delimiter: string;
  rest: string;
} {
  let pos = 0;
  const len = source.length;
  let sawDirective = false;

  while (pos < len) {
    let wsEnd = pos;
    while (
      wsEnd < len &&
      (source[wsEnd] === ' ' || source[wsEnd] === '\t' || source[wsEnd] === '\r' || source[wsEnd] === '\n')
    ) {
      wsEnd += 1;
    }

    if (wsEnd >= len) break;

    const sub = source.slice(wsEnd);
    if (sub.startsWith('//') || sub.startsWith('/*')) {
      pos = scanBalancedEnd(source, wsEnd);
      continue;
    }

    if (/^#(import|include|set|show|let)\b/.test(sub)) {
      sawDirective = true;
      pos = scanBalancedEnd(source, wsEnd);
      continue;
    }

    break;
  }

  if (!sawDirective || pos === 0) {
    return { preamble: '', delimiter: '', rest: source };
  }

  const restRaw = source.slice(pos);
  if (restRaw.trim() === '') {
    return { preamble: '', delimiter: '', rest: source };
  }

  const preamble = source.slice(0, pos).replace(/\n+$/, '');
  const trimmedRest = restRaw.replace(/^\n+/, '');
  const delimiter = source.slice(preamble.length, source.length - trimmedRest.length);

  return {
    preamble,
    delimiter: delimiter || '\n\n',
    rest: trimmedRest
  };
}

/** 先頭の空行（空白のみの行）部分の長さ */
function leadingBlankLength(text: string): number {
  return text.match(/^(?:[ \t]*\r?\n)*/)![0].length;
}

/** 末尾の空白・改行部分の長さ */
function trailingWsLength(text: string): number {
  return text.match(/\s*$/)![0].length;
}

/**
 * テキスト断片を「前置空白 / 本体 / 後置空白」に分ける。
 * 本体が空の場合は全体を前置空白として扱う。
 */
function splitWs(text: string): { lead: string; body: string; tail: string } {
  if (text.trim() === '') return { lead: text, body: '', tail: '' };
  const leadLen = leadingBlankLength(text);
  const tailLen = trailingWsLength(text);
  return {
    lead: text.slice(0, leadLen),
    body: text.slice(leadLen, text.length - tailLen),
    tail: text.slice(text.length - tailLen)
  };
}

/**
 * `#slide(...)` や `#slide[...]` の呼び出し範囲を検出し、カード化する。
 * 返すカード群と trailing を連結すると、prefix + body と完全に一致する。
 */
function parseSlideCallBody(
  body: string,
  prefix: string
): { cards: SlideCard[]; trailing: string } | null {
  const cards: SlideCard[] = [];
  const len = body.length;
  let i = 0;
  let cursor = 0;
  // 次のカードの前に置く区切り（直前の空白など）
  let pending = prefix;
  let foundSlide = false;

  const flushGap = (gap: string) => {
    const { lead, body: rawBody, tail } = splitWs(gap);
    if (rawBody === '') {
      pending += gap;
      return;
    }
    cards.push({ id: nextCardId(), kind: 'raw', content: rawBody, leadingDelimiter: pending + lead });
    pending = tail;
  };

  while (i < len) {
    const lineStart = i === 0 || body[i - 1] === '\n';
    if (lineStart) {
      let p = i;
      while (p < len && (body[p] === ' ' || body[p] === '\t')) p += 1;

      if (SLIDE_CALL_RE.test(body.slice(p))) {
        flushGap(body.slice(cursor, i));

        let callEnd = p + '#slide'.length;
        // #slide(...)[...] のように引数・本文ブロックが連続する限り読み進める
        for (;;) {
          let q = callEnd;
          while (q < len && (body[q] === ' ' || body[q] === '\t')) q += 1;
          if (body[q] === '(' || body[q] === '[') {
            callEnd = skipBalanced(body, q);
          } else {
            break;
          }
        }
        // 閉じ括弧の後ろの同じ行（ラベル <x> やコメントなど）もこのカードに含める
        let lineEnd = callEnd;
        while (lineEnd < len && body[lineEnd] !== '\n') lineEnd += 1;
        let contentEnd = lineEnd;
        while (contentEnd > i && (body[contentEnd - 1] === ' ' || body[contentEnd - 1] === '\t' || body[contentEnd - 1] === '\r')) {
          contentEnd -= 1;
        }

        cards.push({
          id: nextCardId(),
          kind: 'slide',
          content: body.slice(i, contentEnd),
          leadingDelimiter: pending
        });
        pending = '';
        foundSlide = true;

        cursor = contentEnd;
        i = lineEnd < len ? lineEnd + 1 : len;
        continue;
      }
    }

    const nl = body.indexOf('\n', i);
    if (nl === -1) break;
    i = nl + 1;
  }

  if (!foundSlide) return null;

  flushGap(body.slice(cursor));
  return { cards, trailing: pending };
}

/**
 * `.typ` ソースをスライドカード配列へパースする。
 * serializeSlides(parseSlides(src)) === src が常に成り立つ。
 */
export function parseSlides(source: string): ParsedDeck {
  const { preamble, delimiter, rest } = splitLeadingPreamble(source);
  const cards: SlideCard[] = [];

  if (preamble !== '') {
    cards.push({ id: nextCardId(), kind: 'raw', content: preamble, leadingDelimiter: '' });
  }

  // 1. `#slide` 呼び出し形式
  const slideCall = parseSlideCallBody(rest, preamble !== '' ? delimiter : '');
  if (slideCall) {
    return { dialect: 'slide-call', cards: [...cards, ...slideCall.cards], trailing: slideCall.trailing };
  }

  // 2. `#pagebreak(...)` 区切り形式
  const PAGEBREAK_LINE = /^[ \t]*#pagebreak\s*\([^)\n]*\)[ \t]*(?:\/\/[^\n]*)?$/gm;
  const chunks: string[] = [];
  const breaks: string[] = [];
  let last = 0;
  for (const m of rest.matchAll(PAGEBREAK_LINE)) {
    chunks.push(rest.slice(last, m.index));
    breaks.push(m[0]);
    last = m.index! + m[0].length;
  }
  chunks.push(rest.slice(last));

  let pending = preamble !== '' ? delimiter : '';
  chunks.forEach((chunk, idx) => {
    const { lead, body: content, tail } = splitWs(chunk);
    cards.push({ id: nextCardId(), kind: 'slide', content, leadingDelimiter: pending + lead });
    pending = idx < breaks.length ? tail + breaks[idx] : tail;
  });

  return { dialect: 'pagebreak', cards, trailing: pending };
}

/**
 * カード配列を単一の `.typ` ソースへ再結合する。
 */
export function serializeSlides(deck: ParsedDeck): string {
  return deck.cards.map((card) => card.leadingDelimiter + card.content).join('') + (deck.trailing ?? '');
}

const PAGEBREAK_RE = /#pagebreak\s*\(/;

/**
 * カードの並べ替え・追加・削除の後に呼び、区切り文字列を整合させる。
 * パース直後の（構造を変えていない）デッキに対しては何も変更しないため、
 * 通常の編集ではソースのラウンドトリップが保たれる。
 *
 * - 先頭カードの区切りは空
 * - pagebreak 方言: 最初のスライドの前には #pagebreak を置かず、2 枚目以降のスライドの前には必ず置く
 * - slide-call 方言: 空の区切りは空行に補う
 */
export function normalizeDeck(deck: ParsedDeck): ParsedDeck {
  let seenSlide = false;
  const cards = deck.cards.map((card, idx) => {
    let delim = card.leadingDelimiter;

    if (idx === 0) {
      if (PAGEBREAK_RE.test(delim)) delim = '';
    } else if (deck.dialect === 'pagebreak' && card.kind === 'slide') {
      const hasBreak = PAGEBREAK_RE.test(delim);
      if (seenSlide && !hasBreak) delim = '\n\n#pagebreak()\n\n';
      if (!seenSlide && hasBreak) delim = '\n\n';
    } else if (deck.dialect === 'pagebreak' && card.kind === 'raw' && PAGEBREAK_RE.test(delim)) {
      // 生コードカードの前の改ページは、後続スライドの区切りとして扱い直すため除去する
      delim = '\n\n';
    } else if (delim.trim() === '' && !delim.includes('\n')) {
      delim = '\n\n';
    }

    if (card.kind === 'slide') seenSlide = true;
    return delim === card.leadingDelimiter ? card : { ...card, leadingDelimiter: delim };
  });
  return { ...deck, cards };
}

/**
 * 新規スライド用の初期コードと区切り文字列を返す。
 */
export function createEmptySlideCard(
  dialect: 'pagebreak' | 'slide-call',
  slideNumber: number,
  isFirstCard: boolean
): SlideCard {
  if (dialect === 'slide-call') {
    return {
      id: nextCardId(),
      kind: 'slide',
      content: `#slide[\n  = スライド ${slideNumber}\n\n  ここに内容を入力\n]`,
      leadingDelimiter: isFirstCard ? '' : '\n\n'
    };
  }
  return {
    id: nextCardId(),
    kind: 'slide',
    content: `= スライド ${slideNumber}\n\nここに内容を入力`,
    leadingDelimiter: isFirstCard ? '' : '\n\n#pagebreak()\n\n'
  };
}

/**
 * カードのコードから見出しタイトルを 1 行抽出する。
 */
export function getCardTitle(card: SlideCard, index: number): string {
  if (card.kind === 'raw') {
    return '共通設定・生コード';
  }
  const headingMatch = card.content.match(/^\s*=+\s+(.+)$/m);
  if (headingMatch) {
    return headingMatch[1].trim();
  }
  const titleArgMatch = card.content.match(/title\s*:\s*"([^"]+)"/);
  if (titleArgMatch) {
    return titleArgMatch[1].trim();
  }
  const firstLine = card.content
    .split('\n')
    .map((l) => l.trim())
    .find((l) => l !== '' && !l.startsWith('//') && !l.startsWith('#slide'));
  if (firstLine) {
    return firstLine.slice(0, 32);
  }
  return `スライド ${index + 1}`;
}

function parseSvgLength(raw: string | null): number {
  if (!raw) return NaN;
  const n = parseFloat(raw);
  return Number.isFinite(n) && n > 0 ? n : NaN;
}

function parseTranslateAttr(el: Element): { x: number; y: number } {
  const tr = el.getAttribute('transform') || '';
  const m = tr.match(/translate\(\s*([-\d.]+)(?:[\s,]+([-\d.]+))?\s*\)/);
  return {
    x: m && Number.isFinite(Number(m[1])) ? Number(m[1]) : 0,
    y: m && Number.isFinite(Number(m[2])) ? Number(m[2]) : 0
  };
}

/**
 * 要素自身および祖先 `<g>` の `transform="translate(x, y)"` を合算する。
 */
function getCumulativeTranslate(el: Element, stopAt: Element): { x: number; y: number } {
  let x = 0;
  let y = 0;
  let cur: Element | null = el;
  while (cur && cur !== stopAt) {
    const t = parseTranslateAttr(cur);
    x += t.x;
    y += t.y;
    cur = cur.parentElement;
  }
  return { x, y };
}

/**
 * SVG 内の各ページに対応する `<g>` 要素の配列を汎用的に検出する。
 * ラッパー `<g>` が複数階層ネストしている場合も深掘りして探索する。
 */
function findSvgPageGroups(root: Element): Element[] {
  const byDataAttr = Array.from(root.querySelectorAll('g[data-page-width]'));
  if (byDataAttr.length > 1) return byDataAttr;

  const byClass = Array.from(root.querySelectorAll('g.typst-page'));
  if (byClass.length > 1) return byClass;

  const byPageAttr = Array.from(root.querySelectorAll('g[data-page-number], g[data-page]'));
  if (byPageAttr.length > 1) return byPageAttr;

  let cursor: Element = root;
  for (let depth = 0; depth < 6; depth += 1) {
    const childGroups = Array.from(cursor.children).filter(
      (el) => el.tagName.toLowerCase() === 'g'
    );
    if (childGroups.length > 1) {
      return childGroups;
    }
    if (childGroups.length === 1) {
      cursor = childGroups[0];
    } else {
      break;
    }
  }

  return byDataAttr.length > 0 ? byDataAttr : byClass;
}

/**
 * `<g>` 分割ができない場合（全ページが単一グループにフラットに入っている場合）に、
 * ページ幅と一致する背景 `<rect>` の Y 座標からページ単位の `viewBox` を切り出す。
 */
function splitByFullWidthBackgroundRects(
  root: Element,
  totalW: number,
  totalH: number
): string[] | null {
  const rects = Array.from(root.querySelectorAll('rect'));
  const pageRects: { x: number; y: number; w: number; h: number }[] = [];

  for (const r of rects) {
    const w = parseSvgLength(r.getAttribute('width'));
    const h = parseSvgLength(r.getAttribute('height'));
    if (!Number.isFinite(w) || !Number.isFinite(h)) continue;
    if (w >= totalW * 0.95 && h < totalH * 0.95 && h > 20) {
      const localX = Number(r.getAttribute('x')) || 0;
      const localY = Number(r.getAttribute('y')) || 0;
      const offset = getCumulativeTranslate(r, root);
      const absX = localX + offset.x;
      const absY = localY + offset.y;

      if (!pageRects.some((pr) => Math.abs(pr.y - absY) < 2)) {
        pageRects.push({ x: absX, y: absY, w, h });
      }
    }
  }

  if (pageRects.length <= 1) return null;
  pageRects.sort((a, b) => a.y - b.y);

  return pageRects.map((pr) => {
    const cloned = root.cloneNode(true) as Element;
    cloned.setAttribute('viewBox', `${pr.x} ${pr.y} ${pr.w} ${pr.h}`);
    cloned.setAttribute('width', `${pr.w}pt`);
    cloned.setAttribute('height', `${pr.h}pt`);
    return cloned.outerHTML;
  });
}

/**
 * `typst.ts` が出力した複数ページの SVG 文字列から、1 ページごとの独立 SVG 文字列配列を生成する。
 * 分割できない形式の場合は元の SVG 1 要素の配列を返す。
 */
export function extractSlidePages(svgString: string): string[] {
  if (!svgString || typeof DOMParser === 'undefined') return [];

  try {
    const parser = new DOMParser();
    const doc = parser.parseFromString(svgString, 'text/html');
    const root = doc.querySelector('svg');
    if (!root) {
      return [svgString];
    }

    const vbParts = (root.getAttribute('viewBox') || '')
      .trim()
      .split(/\s+/)
      .map(Number);
    const totalW =
      vbParts.length === 4 && Number.isFinite(vbParts[2]) && vbParts[2] > 0
        ? vbParts[2]
        : parseSvgLength(root.getAttribute('width')) || 841.89;
    const totalH =
      vbParts.length === 4 && Number.isFinite(vbParts[3]) && vbParts[3] > 0
        ? vbParts[3]
        : parseSvgLength(root.getAttribute('height')) || 595.28;

    const pages = findSvgPageGroups(root);

    if (pages.length <= 1) {
      const rectSplit = splitByFullWidthBackgroundRects(root, totalW, totalH);
      if (rectSplit && rectSplit.length > 1) {
        return rectSplit;
      }
      return [svgString];
    }

    const offsets = pages.map((p) => getCumulativeTranslate(p, root));

    return pages.map((pageEl, idx) => {
      const cloned = root.cloneNode(true) as Element;
      const clonedPages = findSvgPageGroups(cloned);
      clonedPages.forEach((cp, cIdx) => {
        if (cIdx !== idx) cp.remove();
      });

      const firstRect = Array.from(pageEl.children).find(
        (el) => el.tagName.toLowerCase() === 'rect'
      );

      const attrW =
        parseSvgLength(pageEl.getAttribute('data-page-width')) ||
        parseSvgLength(firstRect?.getAttribute('width') ?? null);
      const attrH =
        parseSvgLength(pageEl.getAttribute('data-page-height')) ||
        parseSvgLength(firstRect?.getAttribute('height') ?? null);

      const pageX = offsets[idx].x;
      const pageY = offsets[idx].y;
      const nextY = idx + 1 < offsets.length ? offsets[idx + 1].y : totalH;

      const w = Number.isFinite(attrW) ? attrW : totalW;
      const h = Number.isFinite(attrH) ? attrH : Math.max(10, nextY - pageY);

      cloned.setAttribute('viewBox', `${pageX} ${pageY} ${w} ${h}`);
      cloned.setAttribute('width', `${w}pt`);
      cloned.setAttribute('height', `${h}pt`);

      return cloned.outerHTML;
    });
  } catch {
    return [svgString];
  }
}