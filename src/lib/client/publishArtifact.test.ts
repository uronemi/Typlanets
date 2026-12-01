import { describe, expect, it } from 'vitest';
import { extractSvgDimensions } from './publishArtifact.ts';

describe('extractSvgDimensions', () => {
	it('data-width / data-height（文書全体の寸法）を無視してページの寸法を返す', () => {
		const svg =
			'<svg class="typst-doc" viewBox="0 842 596 842" width="596" height="842" data-width="596" data-height="1684" xmlns="http://www.w3.org/2000/svg"><g/></svg>';
		expect(extractSvgDimensions(svg, 2)).toEqual({ page: 2, width: 596, height: 842 });
	});

	it('viewBox がなければ width / height 属性を使う', () => {
		const svg = '<svg data-height="9999" width="842" height="596"><g/></svg>';
		expect(extractSvgDimensions(svg, 1)).toEqual({ page: 1, width: 842, height: 596 });
	});
});
