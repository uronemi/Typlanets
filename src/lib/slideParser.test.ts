import { describe, expect, it } from 'vitest';
import {
  createEmptySlideCard,
  ensurePreambleCard,
  getCardName,
  getCardTitle,
  setCardName,
  insertSlideMarkers,
  slideStartPages,
  normalizeDeck,
  parseSlides,
  serializeSlides,
  skipBalanced,
  type ParsedDeck
} from './slideParser';

const roundTrip = (src: string) => serializeSlides(parseSlides(src));

function move(deck: ParsedDeck, from: number, to: number): ParsedDeck {
  const cards = [...deck.cards];
  const [c] = cards.splice(from, 1);
  cards.splice(to, 0, c);
  return normalizeDeck({ ...deck, cards });
}

describe('skipBalanced', () => {
  it('ignores brackets inside code strings', () => {
    const src = '("a)b") rest';
    expect(src.slice(0, skipBalanced(src, 0))).toBe('("a)b")');
  });

  it('treats quotes in markup as plain text', () => {
    const src = '[He said "hi] tail';
    expect(src.slice(0, skipBalanced(src, 0))).toBe('[He said "hi]');
  });

  it('does not treat URL slashes in markup as a comment', () => {
    const src = '[see https://typst.app] x';
    expect(src.slice(0, skipBalanced(src, 0))).toBe('[see https://typst.app]');
  });

  it('handles code strings nested inside markup', () => {
    const src = '[#f("a]") ok] x';
    expect(src.slice(0, skipBalanced(src, 0))).toBe('[#f("a]") ok]');
  });

  it('skips raw blocks in markup', () => {
    const src = '[`]` done] x';
    expect(src.slice(0, skipBalanced(src, 0))).toBe('[`]` done]');
  });
});

describe('round trip', () => {
  const samples = [
    '= A\n\nbody\n\n#pagebreak()\n\n= B\n\nmore',
    '#set text(lang: "ja")\n#import "@preview/x:0.1.0": *\n\n= A\n\n#pagebreak()\n= B\n',
    '#import "t.typ": slide\n\n#slide[\n  = One\n]\n\n#slide(title: "Two")[\n  body\n]\n',
    '#slide[A] <lbl>\n#slide[B] // note\n',
    'plain text only'
  ];
  for (const src of samples) {
    it(`preserves: ${JSON.stringify(src.slice(0, 30))}`, () => {
      expect(roundTrip(src)).toBe(src);
    });
  }

  it('keeps trailing text after a slide call on the same line', () => {
    const deck = parseSlides('#slide[A] <lbl>\n#slide[B]');
    expect(deck.dialect).toBe('slide-call');
    expect(deck.cards.map((c) => c.content)).toEqual(['#slide[A] <lbl>', '#slide[B]']);
  });

  it('does not treat #slide-number as a slide call', () => {
    const deck = parseSlides('#slide-number()\n\n= A');
    expect(deck.dialect).toBe('pagebreak');
  });

  it('normalizeDeck is a no-op on a freshly parsed deck', () => {
    const src = '#set page(width: 10cm)\n\n= A\n\n#pagebreak()\n\n= B';
    expect(serializeSlides(normalizeDeck(parseSlides(src)))).toBe(src);
  });
});

describe('structural edits (pagebreak dialect)', () => {
  const src = '#set text(size: 20pt)\n\n= S1\n\n#pagebreak()\n\n= S2\n\n#pagebreak()\n\n= S3';

  it('moving the first slide down keeps one break between every slide', () => {
    const deck = parseSlides(src);
    // cards: [preamble, S1, S2, S3]
    const out = serializeSlides(move(deck, 1, 2));
    expect(out).toBe('#set text(size: 20pt)\n\n= S2\n\n#pagebreak()\n\n= S1\n\n#pagebreak()\n\n= S3');
  });

  it('moving the last slide to the top does not leave a break after the preamble', () => {
    const out = serializeSlides(move(parseSlides(src), 3, 1));
    expect(out.startsWith('#set text(size: 20pt)\n\n= S3\n\n#pagebreak()')).toBe(true);
    expect(out.match(/#pagebreak/g)?.length).toBe(2);
  });

  it('deleting the first slide removes the break that preceded the new first slide', () => {
    const deck = parseSlides(src);
    const cards = deck.cards.filter((_, i) => i !== 1);
    const out = serializeSlides(normalizeDeck({ ...deck, cards }));
    expect(out).toBe('#set text(size: 20pt)\n\n= S2\n\n#pagebreak()\n\n= S3');
  });

  it('inserting a slide right after the preamble adds exactly one break', () => {
    const deck = parseSlides(src);
    const cards = [...deck.cards];
    cards.splice(1, 0, createEmptySlideCard('pagebreak', 1, false));
    const out = serializeSlides(normalizeDeck({ ...deck, cards }));
    expect(out.match(/#pagebreak/g)?.length).toBe(3);
    expect(out.startsWith('#set text(size: 20pt)\n\n= スライド 1')).toBe(true);
  });
});

describe('insertSlideMarkers', () => {
	const strip = (s: string) => s.replace(/#context \[#metadata\(\(\d+, here\(\)\.page\(\)\)\)<__typlanets_card>\]/g, '');

	it('pagebreak 方言: 行数を変えずに各スライドへ目印を入れる', () => {
		const src = '#import "template.typ": *\n#show: project.with(title: "T")\n\n= A\na\n\n#pagebreak()\n\n= B\nb\n';
		const { source, inserts } = insertSlideMarkers(src);
		expect(inserts).toHaveLength(2);
		expect(source.split('\n')).toHaveLength(src.split('\n').length);
		expect(strip(source)).toBe(src);
		// 2 枚目は #pagebreak() の直後
		expect(source).toContain('#pagebreak()#context [#metadata((1, here().page()))<__typlanets_card>]');
		// 1 枚目は共通設定の後の空行
		expect(source.split('\n')[2]).toBe('#context [#metadata((0, here().page()))<__typlanets_card>]');
	});

	it('共通設定の直後に空行がなければ ; で式を終わらせてから置く', () => {
		const src = '#show: project\n= A\n';
		const { source } = insertSlideMarkers(src);
		expect(source.split('\n')[0]).toBe('#show: project;#context [#metadata((0, here().page()))<__typlanets_card>]');
	});

	it('slide-call 方言: 本文ブロックの先頭に入れる', () => {
		const src = '#import "@preview/x:0.1.0": *\n\n#slide(title: "a")[\n  A\n]\n\n#slide[B]\n';
		const { source, inserts } = insertSlideMarkers(src);
		expect(inserts).toHaveLength(2);
		expect(source).toContain('#slide(title: "a")[#context');
		expect(source).toContain('#slide[#context');
		expect(strip(source)).toBe(src);
	});
});

describe('slideStartPages', () => {
	it('目印のページから開始ページを作り、欠けた分は前の次のページで補う', () => {
		expect(slideStartPages(4, [[0, 2], [1, 3], [3, 6]])).toEqual([1, 2, 3, 5]);
		expect(slideStartPages(2, null)).toEqual([0, 1]);
	});
});

describe('スライド名と共通設定カード', () => {
  const pb = '= A\n\n#pagebreak()\n\n= B';
  const sc = '#slide[= A]\n\n#slide[\n  = B\n]';

  it('pagebreak 方言: 名前を付けても外しても元のソースに戻る', () => {
    const deck = parseSlides(pb);
    const named = setCardName(deck.cards[1], deck.dialect, '導入');
    expect(getCardName(named, deck.dialect)).toBe('導入');
    expect(named.content.startsWith('// @name: 導入\n')).toBe(true);
    const back = setCardName(named, deck.dialect, '');
    expect(back.content).toBe(deck.cards[1].content);
    expect(serializeSlides(parseSlides(serializeSlides({ ...deck, cards: [deck.cards[0], named] })))).toContain('// @name: 導入');
  });

  it('slide-call 方言: 末尾行のコメントに名前を持ち、付け替えできる', () => {
    const deck = parseSlides(sc);
    const [a, b] = deck.cards;
    const named = setCardName(a, deck.dialect, 'x\ny');
    expect(named.content).toBe('#slide[= A] // @name: x y');
    expect(getCardName(setCardName(named, deck.dialect, 'z'), deck.dialect)).toBe('z');
    expect(setCardName(setCardName(b, deck.dialect, 'n'), deck.dialect, '').content).toBe(b.content);
    // 名前付きでも再パースで同じカード構成になる
    const src = serializeSlides({ ...deck, cards: [named, b] });
    expect(parseSlides(src).cards.map((c) => c.kind)).toEqual(['slide', 'slide']);
  });

  it('見出しより名前をタイトルに優先する', () => {
    const deck = parseSlides(pb);
    const named = setCardName(deck.cards[0], deck.dialect, '表紙');
    expect(getCardTitle(named, 0)).toBe('表紙');
  });

  it('共通設定カードは空でも先頭に置かれ、再結合結果は変わらない', () => {
    for (const src of [pb, sc]) {
      const deck = ensurePreambleCard(parseSlides(src));
      expect(deck.cards[0]).toMatchObject({ kind: 'raw', content: '' });
      expect(serializeSlides(deck)).toBe(src);
      expect(ensurePreambleCard(deck)).toBe(deck);
    }
  });
});
