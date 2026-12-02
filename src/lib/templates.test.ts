import { describe, expect, it } from 'vitest';
import { PROJECT_TEMPLATES, templatesFor } from './templates.ts';
import { parseSlides, serializeSlides } from './slideParser.ts';

describe('PROJECT_TEMPLATES', () => {
	it('ドキュメント・スライドそれぞれに空白テンプレートが先頭にある', () => {
		expect(templatesFor('pdf')[0].label).toBe('空白');
		expect(templatesFor('slide')[0].label).toBe('空白');
	});

	it('どのテンプレートも main.typ を持ち、既定フォントを先頭行に反映する', () => {
		for (const t of PROJECT_TEMPLATES) {
			const main = t.files('Noto Serif JP').find((f) => f.path === 'main.typ');
			expect(main?.kind).toBe('text');
			expect(main?.kind === 'text' && main.content).toContain('"Noto Serif JP"');
		}
	});

	it('スライドのテンプレートはカードに 2 枚以上に分かれ、元に戻せる', () => {
		for (const t of templatesFor('slide')) {
			const main = t.files(null).find((f) => f.path === 'main.typ');
			const src = main?.kind === 'text' ? main.content : '';
			const deck = parseSlides(src);
			expect(deck.cards.filter((c) => c.kind === 'slide').length).toBeGreaterThanOrEqual(2);
			expect(serializeSlides(deck)).toBe(src);
		}
	});
});
