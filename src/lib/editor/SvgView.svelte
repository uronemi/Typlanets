<script lang="ts">
	/**
	 * typst.ts の SVG を Shadow DOM 内に描画する。
	 * 出力 SVG には `svg { fill: none }` などのグローバルな <style> が含まれており、
	 * そのまま {@html} で埋め込むとページ全体（アイコンなど）に影響するため隔離する。
	 *
	 * paper: 全ページ入りの SVG を、白い紙を並べた見た目（PDF と同じ）に整える。
	 */
	import { paginateInPlace } from './svgPages.ts';

	let { svg, paper = false }: { svg: string; paper?: boolean } = $props();

	let host = $state<HTMLDivElement>();
	let root: ShadowRoot | null = null;

	const baseCss = $derived(`
		:host { display: block; color-scheme: light; }
		svg { display: block; width: 100%; height: auto; }
		${paper ? '.typst-page { filter: drop-shadow(0 1px 2px rgba(10,18,48,.18)); }' : ''}
	`);

	const SAFE_LINK = /^(https?:|mailto:|#)/i;

	/**
	 * リンク先を http(s) / mailto / ページ内リンクに限る。
	 * `#link("javascript:...")` は typst.ts の出力にそのまま残り、クリックするとこのアプリの権限で
	 * スクリプトが動いてしまう（他人のリポジトリを読み込んだ場合などに危険）。
	 */
	function sanitizeLinks(container: ParentNode) {
		for (const a of container.querySelectorAll('a')) {
			for (const name of ['href', 'xlink:href']) {
				const value = a.getAttribute(name);
				if (value !== null && !SAFE_LINK.test(value.trim())) a.removeAttribute(name);
			}
			a.setAttribute('rel', 'noopener noreferrer');
		}
	}

	$effect(() => {
		if (!host) return;
		root ??= host.attachShadow({ mode: 'open' });
		root.innerHTML = `<style>${baseCss}</style>${svg}`;
		sanitizeLinks(root);
		if (paper) {
			const el = root.querySelector('svg');
			if (el) paginateInPlace(el);
		}
	});
</script>

<div bind:this={host} class="svg-view"></div>

<style>
	.svg-view {
		display: block;
		width: 100%;
	}
</style>
