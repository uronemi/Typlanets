<script lang="ts">
	/**
	 * typst.ts の SVG を Shadow DOM 内に描画する。
	 * 出力 SVG には `svg { fill: none }` などのグローバルな <style> が含まれており、
	 * そのまま {@html} で埋め込むとページ全体（アイコンなど）に影響するため隔離する。
	 */
	let { svg, shadow = false }: { svg: string; shadow?: boolean } = $props();

	let host = $state<HTMLDivElement>();
	let root: ShadowRoot | null = null;

	const baseCss = $derived(`
		:host { display: block; }
		svg { display: block; width: 100%; height: auto; }
		${shadow ? '.typst-page { filter: drop-shadow(0 1px 2px rgba(10,18,48,.14)); }' : ''}
	`);

	$effect(() => {
		if (!host) return;
		root ??= host.attachShadow({ mode: 'open' });
		root.innerHTML = `<style>${baseCss}</style>${svg}`;
	});
</script>

<div bind:this={host} class="svg-view"></div>

<style>
	.svg-view {
		display: block;
		width: 100%;
	}
</style>
