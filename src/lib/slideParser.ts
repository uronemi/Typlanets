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
  isFirstCard: boolean,
  /** 初期テキスト（省略時は日本語）。UI の言語に合わせたい呼び出し側が渡す */
  text: { title: string; body: string } = { title: `スライド ${slideNumber}`, body: 'ここに内容を入力' }
): SlideCard {
  if (dialect === 'slide-call') {
    return {
      id: nextCardId(),
      kind: 'slide',
      content: `#slide[\n  = ${text.title}\n\n  ${text.body}\n]`,
      leadingDelimiter: isFirstCard ? '' : '\n\n'
    };
  }
  return {
    id: nextCardId(),
    kind: 'slide',
    content: `= ${text.title}\n\n${text.body}`,
    leadingDelimiter: isFirstCard ? '' : '\n\n#pagebreak()\n\n'
  };
}

const NAME_RE = /[ \t]*\/\/[ \t]*@name:[ \t]*(.*?)[ \t]*$/;

/**
 * ユーザーが付けたスライド名を返す（なければ null）。
 * 名前はソースに残るコメント `// @name: 名前` として持つ（GitHub 同期・コード表示でもそのまま残る）。
 * - pagebreak 方言: カード先頭の行
 * - slide-call 方言: カード末尾の行（`#slide[...]` の閉じ括弧の後ろ）
 */
export function getCardName(card: SlideCard, dialect: ParsedDeck['dialect']): string | null {
  if (card.kind !== 'slide') return null;
  const lines = card.content.split('\n');
  const line = dialect === 'slide-call' ? lines[lines.length - 1] : lines[0];
  const m = line.match(NAME_RE);
  return m && m[1] !== '' ? m[1] : null;
}

/** スライド名を設定する（空文字で解除）。改行は空白に置き換える */
export function setCardName(card: SlideCard, dialect: ParsedDeck['dialect'], name: string): SlideCard {
  if (card.kind !== 'slide') return card;
  const clean = name.replace(/\s+/g, ' ').trim();
  const lines = card.content.split('\n');
  const at = dialect === 'slide-call' ? lines.length - 1 : 0;
  const hadName = NAME_RE.test(lines[at]) && getCardName(card, dialect) !== null;
  if (hadName) {
    lines[at] = lines[at].replace(NAME_RE, '');
    if (dialect === 'pagebreak' && lines[at] === '' && lines.length > 1) lines.splice(at, 1);
  }
  let content = lines.join('\n');
  if (clean !== '') {
    content = dialect === 'slide-call' ? `${content} // @name: ${clean}` : `// @name: ${clean}\n${content}`;
  }
  return content === card.content ? card : { ...card, content };
}

/**
 * 先頭に必ず「共通設定」カード（raw）を置く。中身が空でも存在させ、いつでも共通設定を書けるようにする。
 * ソースへの再結合結果は変わらない（空カードは何も出力しない）。
 */
export function ensurePreambleCard(deck: ParsedDeck): ParsedDeck {
  if (deck.cards[0]?.kind === 'raw') return deck;
  return { ...deck, cards: [{ id: nextCardId(), kind: 'raw', content: '', leadingDelimiter: '' }, ...deck.cards] };
}

/**
 * カードのコードから見出しタイトルを 1 行抽出する。
 */
export function getCardTitle(card: SlideCard, index: number, dialect: ParsedDeck['dialect'] = 'pagebreak'): string {
  if (card.kind === 'raw') {
    return '共通設定・生コード';
  }
  const named = getCardName(card, dialect);
  if (named) return named;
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

/* ------------------------------------------------------------------ */
/* カード ↔ ページの対応づけ                                            */
/* ------------------------------------------------------------------ */

/** カードの開始ページを調べるための目印に付けるラベル */
export const SLIDE_MARKER_LABEL = '__typlanets_card';

/** 挿入した目印の位置（1 始まりの行・列）と長さ。診断の列番号の補正に使う */
export type MarkerInsert = { line: number; col: number; length: number };

function markerFor(index: number): string {
	return `#context [#metadata((${index}, here().page()))<${SLIDE_MARKER_LABEL}>]`;
}

/**
 * スライドの各カードの先頭に、開始ページを記録する目印（見えない metadata）を差し込む。
 * 目印は既存の行の中に入れ、改行は増やさない（行番号はずれない）。
 * - pagebreak 方言: 区切りの `#pagebreak()` の直後。先頭カードは区切りの空行、なければ前の行末
 * - slide-call 方言: `#slide(...)[` の本文の先頭
 * 安全に置ける場所がないカードには目印を入れない（呼び出し側で補う）。
 */
export function insertSlideMarkers(source: string): { source: string; inserts: MarkerInsert[] } {
	const deck = parseSlides(source);
	const points: { offset: number; text: string }[] = [];
	let offset = 0;
	let slideIndex = 0;

	for (const card of deck.cards) {
		const delimStart = offset;
		const contentStart = offset + card.leadingDelimiter.length;
		offset = contentStart + card.content.length;
		if (card.kind !== 'slide') continue;
		const text = markerFor(slideIndex);
		slideIndex += 1;

		if (deck.dialect === 'slide-call') {
			const m = card.content.match(/^[ \t]*#slide/);
			if (!m) continue;
			let q = m[0].length;
			for (;;) {
				while (card.content[q] === ' ' || card.content[q] === '\t') q += 1;
				if (card.content[q] === '(') q = skipBalanced(card.content, q);
				else break;
			}
			if (card.content[q] === '[') points.push({ offset: contentStart + q + 1, text });
			continue;
		}

		const delim = card.leadingDelimiter;
		const pb = delim.match(/#pagebreak\s*\([^)\n]*\)/);
		if (pb) {
			points.push({ offset: delimStart + pb.index! + pb[0].length, text });
			continue;
		}
		// 先頭のスライド: 区切りの中の最後の改行の手前（空行、または共通設定の最終行の末尾）
		const lastNl = delim.lastIndexOf('\n');
		if (lastNl === -1) continue;
		const before = source.slice(0, delimStart + lastNl);
		const lineStart = before.lastIndexOf('\n') + 1;
		// 行末コメントの中に入ってしまう場合は置かない
		const lineText = source.slice(lineStart, delimStart + lastNl);
		if (/\/\/|\/\*/.test(lineText)) continue;
		// 共通設定の最終行の末尾に続ける場合は、その式を ; で終わらせてから置く
		points.push({ offset: delimStart + lastNl, text: lineText.trim() === '' ? text : `;${text}` });
	}

	let out = '';
	let cursor = 0;
	const inserts: MarkerInsert[] = [];
	for (const p of points) {
		out += source.slice(cursor, p.offset);
		cursor = p.offset;
		const before = source.slice(0, p.offset);
		const line = before.split('\n').length;
		const col = p.offset - (before.lastIndexOf('\n') + 1) + 1;
		inserts.push({ line, col, length: p.text.length });
		out += p.text;
	}
	out += source.slice(cursor);
	return { source: out, inserts };
}

/**
 * 目印の問い合わせ結果（[スライド番号, 1 始まりのページ]）から、
 * 各スライドの開始ページ（0 始まり）を作る。目印が取れなかったカードは前のカードの次のページとみなす。
 */
export function slideStartPages(slideCount: number, found: unknown): number[] {
	const byIndex = new Map<number, number>();
	if (Array.isArray(found)) {
		for (const item of found) {
			if (!Array.isArray(item)) continue;
			const [idx, page] = item;
			if (typeof idx === 'number' && typeof page === 'number' && !byIndex.has(idx)) byIndex.set(idx, page - 1);
		}
	}
	const starts: number[] = [];
	for (let i = 0; i < slideCount; i += 1) {
		const prev = i > 0 ? starts[i - 1] : -1;
		starts.push(byIndex.get(i) ?? prev + 1);
	}
	return starts;
}
