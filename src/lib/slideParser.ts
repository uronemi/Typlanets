import type { EditorMode, ProjectFile } from './storage';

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
};

/**
 * スライドモードでのコンパイル時に、エントリファイルの先頭へデフォルトのスライド用紙設定を付与する。
 * 改行を入れずに先頭へ連結するため、元のソースの行番号（エラー位置）はズレない。
 */
export function applySlidePageSetting(
  files: ProjectFile[],
  entryFile: string,
  mode: EditorMode,
  aspect: SlideAspect
): ProjectFile[] {
  if (mode !== 'slide' || aspect === 'custom') {
    return files;
  }
  const paper = aspect === '4:3' ? 'presentation-4-3' : 'presentation-16-9';
  const prefix = `#set page(paper: "${paper}"); `;

  return files.map((f) =>
    f.path === entryFile && f.kind === 'text'
      ? { ...f, content: `${prefix}${f.content}` }
      : f
  );
}

let seq = 0;
function nextCardId(): string {
  seq += 1;
  return `card-${Date.now()}-${seq}`;
}

/**
 * 文字列・コメント・各種括弧 (), [], {} の対応を追跡しながら、
 * 指定インデックスから始まるトップレベル式／ブロックの終了位置（次の文字の index）を返す。
 */
function scanBalancedEnd(src: string, start: number): number {
  let i = start;
  const len = src.length;
  let paren = 0;
  let bracket = 0;
  let brace = 0;
  let inString = false;

  while (i < len) {
    const ch = src[i];
    const next = src[i + 1];

    if (inString) {
      if (ch === '\\') {
        i += 2;
        continue;
      }
      if (ch === '"') {
        inString = false;
      }
      i += 1;
      continue;
    }

    // 行コメント
    if (ch === '/' && next === '/') {
      const nl = src.indexOf('\n', i + 2);
      if (nl === -1) return len;
      i = nl + 1;
      if (paren === 0 && bracket === 0 && brace === 0) return i;
      continue;
    }

    // ブロックコメント
    if (ch === '/' && next === '*') {
      const end = src.indexOf('*/', i + 2);
      if (end === -1) return len;
      i = end + 2;
      continue;
    }

    if (ch === '"') {
      inString = true;
      i += 1;
      continue;
    }

    if (ch === '(') paren += 1;
    else if (ch === ')') paren = Math.max(0, paren - 1);
    else if (ch === '[') bracket += 1;
    else if (ch === ']') bracket = Math.max(0, bracket - 1);
    else if (ch === '{') brace += 1;
    else if (ch === '}') brace = Math.max(0, brace - 1);

    if (ch === '\n' && paren === 0 && bracket === 0 && brace === 0) {
      return i + 1;
    }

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

/**
 * `#slide(...)` や `#slide[...]` の呼び出し範囲を検出し、カード化する。
 */
function parseSlideCallBody(
  body: string,
  firstLeadingDelimiter: string
): SlideCard[] | null {
  const cards: SlideCard[] = [];
  let i = 0;
  const len = body.length;
  let cursor = 0;
  let foundSlide = false;

  while (i < len) {
    const lineStart = i === 0 || body[i - 1] === '\n';
    if (lineStart) {
      let p = i;
      while (p < len && (body[p] === ' ' || body[p] === '\t')) p += 1;

      if (/^#slide\b/.test(body.slice(p))) {
        const between = body.slice(cursor, i);
        if (between.trim() !== '') {
          const rawTrimmed = between.replace(/^\n+/, '').replace(/\n+$/, '');
          const lead =
            cards.length === 0
              ? firstLeadingDelimiter
              : between.slice(0, between.indexOf(rawTrimmed)) || '\n\n';
          cards.push({
            id: nextCardId(),
            kind: 'raw',
            content: rawTrimmed,
            leadingDelimiter: lead
          });
        }

        let callEnd = p + '#slide'.length;
        while (callEnd < len) {
          while (callEnd < len && (body[callEnd] === ' ' || body[callEnd] === '\t')) {
            callEnd += 1;
          }
          const ch = body[callEnd];
          if (ch === '(' || ch === '[' || ch === '{') {
            let paren = 0;
            let bracket = 0;
            let brace = 0;
            let inStr = false;
            while (callEnd < len) {
              const c = body[callEnd];
              if (inStr) {
                if (c === '\\') {
                  callEnd += 2;
                  continue;
                }
                if (c === '"') inStr = false;
                callEnd += 1;
                continue;
              }
              if (c === '"') inStr = true;
              else if (c === '(') paren += 1;
              else if (c === ')') paren -= 1;
              else if (c === '[') bracket += 1;
              else if (c === ']') bracket -= 1;
              else if (c === '{') brace += 1;
              else if (c === '}') brace -= 1;
              callEnd += 1;
              if (paren <= 0 && bracket <= 0 && brace <= 0) break;
            }
          } else {
            break;
          }
        }

        const slideText = body.slice(i, callEnd).replace(/\n+$/, '');
        const rawGap =
          cards.length === 0 ? firstLeadingDelimiter : body.slice(cursor, i);
        const delimiter =
          cards.length === 0
            ? firstLeadingDelimiter
            : rawGap.trim() === '' && rawGap.length > 0
              ? rawGap
              : '\n\n';

        cards.push({
          id: nextCardId(),
          kind: 'slide',
          content: slideText,
          leadingDelimiter: delimiter
        });
        foundSlide = true;

        while (callEnd < len && body[callEnd] !== '\n') callEnd += 1;
        if (callEnd < len && body[callEnd] === '\n') callEnd += 1;
        cursor = callEnd;
        i = callEnd;
        continue;
      }
    }

    const nl = body.indexOf('\n', i);
    if (nl === -1) break;
    i = nl + 1;
  }

  if (!foundSlide) return null;

  const tail = body.slice(cursor);
  if (tail.trim() !== '') {
    const tailTrimmed = tail.replace(/^\n+/, '').replace(/\n+$/, '');
    const lead = tail.slice(0, tail.indexOf(tailTrimmed)) || '\n\n';
    cards.push({
      id: nextCardId(),
      kind: 'raw',
      content: tailTrimmed,
      leadingDelimiter: lead
    });
  }

  return cards;
}

/**
 * `.typ` ソースをスライドカード配列へパースする（ラウンドトリップ可能）。
 */
export function parseSlides(source: string): ParsedDeck {
  const { preamble, delimiter, rest } = splitLeadingPreamble(source);
  const cards: SlideCard[] = [];

  if (preamble !== '') {
    cards.push({
      id: nextCardId(),
      kind: 'raw',
      content: preamble,
      leadingDelimiter: ''
    });
  }

  const firstDelim = preamble !== '' ? delimiter : '';

  // 1. `#slide` 呼び出し形式の判定
  const slideCallCards = parseSlideCallBody(rest, firstDelim);
  if (slideCallCards && slideCallCards.length > 0) {
    return {
      dialect: 'slide-call',
      cards: [...cards, ...slideCallCards]
    };
  }

  // 2. `#pagebreak(...)` 区切り形式
  const lines = rest.split('\n');
  let chunkLines: string[] = [];
  let nextDelim = firstDelim;
  let pendingBlankLines: string[] = [];

  for (let idx = 0; idx < lines.length; idx += 1) {
    const line = lines[idx];
    const isPagebreak = /^\s*#pagebreak\s*\([^)]*\)\s*(?:\/\/.*)?$/.test(line);

    if (isPagebreak) {
      while (chunkLines.length > 0 && chunkLines[chunkLines.length - 1].trim() === '') {
        pendingBlankLines.unshift(chunkLines.pop()!);
      }
      const content = chunkLines.join('\n');
      cards.push({
        id: nextCardId(),
        kind: 'slide',
        content,
        leadingDelimiter: nextDelim
      });

      const beforeSep = pendingBlankLines.length > 0 ? pendingBlankLines.join('\n') + '\n' : '\n';
      pendingBlankLines = [];
      const afterLines: string[] = [''];
      while (idx + 1 < lines.length && lines[idx + 1].trim() === '') {
        idx += 1;
        afterLines.push('');
      }
      nextDelim = `${beforeSep}${line}${afterLines.join('\n')}`;
      chunkLines = [];
    } else {
      chunkLines.push(line);
    }
  }

  cards.push({
    id: nextCardId(),
    kind: 'slide',
    content: chunkLines.join('\n'),
    leadingDelimiter: nextDelim
  });

  return {
    dialect: 'pagebreak',
    cards
  };
}

/**
 * カード配列を単一の `.typ` ソースへ再結合する。
 */
export function serializeSlides(deck: ParsedDeck): string {
  if (deck.cards.length === 0) return '';

  return deck.cards
    .map((card, idx) => {
      if (idx === 0) return card.content;
      const defaultDelim =
        deck.dialect === 'pagebreak' && card.kind === 'slide'
          ? '\n\n#pagebreak()\n\n'
          : '\n\n';
      const delim = card.leadingDelimiter || defaultDelim;
      return `${delim}${card.content}`;
    })
    .join('');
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