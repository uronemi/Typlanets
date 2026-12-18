import { describe, expect, it } from 'vitest';
import { buildSlideHtml, svgRatio } from '#lib/client/slideHtml.ts';

const svg = (w: number, h: number, body = '') => `<svg viewBox="0 0 ${w} ${h}" xmlns="http://www.w3.org/2000/svg">${body}</svg>`;

describe('svgRatio', () => {
	it('viewBox から縦横比を求める', () => {
		expect(svgRatio(svg(1600, 900))).toBeCloseTo(16 / 9);
		expect(svgRatio(svg(400, 300))).toBeCloseTo(4 / 3);
	});
	it('読めなければ 16:9', () => {
		expect(svgRatio('<svg></svg>')).toBeCloseTo(16 / 9);
	});
});

describe('buildSlideHtml', () => {
	it('ページごとに data URL の img を埋め込み、最初以外は隠す', () => {
		const html = buildSlideHtml('発表', [svg(16, 9), svg(16, 9)]);
		expect(html.match(/<div class="slide"/g)).toHaveLength(2);
		expect(html.match(/ hidden>/g)).toHaveLength(1);
		expect(html).toContain('data:image/svg+xml;base64,');
	});

	it('SVG の中身（日本語・スクリプト）は base64 に包まれ、HTML にそのまま出ない', () => {
		const html = buildSlideHtml('x', [svg(16, 9, '<text>日本語</text><script>alert(1)</script>')]);
		expect(html).not.toContain('alert(1)');
		const b64 = html.match(/base64,([A-Za-z0-9+/=]+)"/)![1];
		const decoded = new TextDecoder().decode(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)));
		expect(decoded).toContain('日本語');
	});

	it('タイトルは HTML エスケープする', () => {
		const html = buildSlideHtml('<b>"A" & B</b>', [svg(16, 9)]);
		expect(html).toContain('<title>&lt;b&gt;&quot;A&quot; &amp; B&lt;/b&gt;</title>');
	});

	it('ページがなければエラー', () => {
		expect(() => buildSlideHtml('x', [])).toThrow();
	});
});
