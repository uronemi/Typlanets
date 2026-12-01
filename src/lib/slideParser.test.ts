import { describe, expect, it } from 'vitest';
import {
  createEmptySlideCard,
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
