<script lang="ts">
	/**
	 * Typst の SVG（1 ページ分、または `pages` でページ配列）を Shadow DOM 内に描画する。
	 * 出力 SVG には `svg { fill: none }` などのグローバルな <style> が含まれており、
	 * そのまま {@html} で埋め込むとページ全体（アイコンなど）に影響するため隔離する。
	 *
	 * paper: ページを白い紙として縦に並べた見た目（PDF と同じ）にする。
	 */
	let {
		svg = '',
		pages,
		paper = false,
		onpick
	}: {
		svg?: string;
		pages?: string[];
		paper?: boolean;
		/** ページをダブルクリックしたときの位置（ページ番号は 1 始まり、座標は pt） */
		onpick?: (page: number, x: number, y: number) => void;
	} = $props();

	let host = $state<HTMLDivElement>();
	let root: ShadowRoot | null = null;

	const baseCss = $derived(`
		:host { display: block; color-scheme: light; }
		svg { display: block; width: 100%; height: auto; }
		.page { background: #fff; }
		${paper ? '.page { box-shadow: 0 1px 2px rgba(10,18,48,.18); } .page + .page { margin-top: 12px; }' : ''}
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

	/** SVG の viewBox（pt 単位のページサイズ） */
	function viewBoxOf(el: Element): { w: number; h: number } | null {
		const box = el.querySelector('svg')?.viewBox.baseVal;
		return box && box.width > 0 && box.height > 0 ? { w: box.width, h: box.height } : null;
	}

	function onDblClick(e: MouseEvent) {
		if (!onpick || !root) return;
		const els = [...root.querySelectorAll('.page')];
		const idx = els.findIndex((el) => {
			const r = el.getBoundingClientRect();
			return e.clientY >= r.top && e.clientY <= r.bottom;
		});
		if (idx < 0) return;
		const rect = els[idx].getBoundingClientRect();
		const box = viewBoxOf(els[idx]);
		if (!box) return;
		onpick(idx + 1, ((e.clientX - rect.left) / rect.width) * box.w, ((e.clientY - rect.top) / rect.height) * box.h);
	}

	/** 指定ページの y（pt）が見える位置までスクロールする */
	export function revealPoint(page: number, y: number) {
		const el = root?.querySelectorAll('.page')[page - 1];
		if (!el || !host) return;
		const box = viewBoxOf(el);
		const rect = el.getBoundingClientRect();
		const top = rect.top + (box ? (y / box.h) * rect.height : 0);
		// 最も近いスクロール可能な祖先を探して、その中央へ寄せる
		let scroller: HTMLElement | null = host.parentElement;
		while (scroller && getComputedStyle(scroller).overflowY === 'visible') scroller = scroller.parentElement;
		if (!scroller) return;
		const sRect = scroller.getBoundingClientRect();
		scroller.scrollTo({ top: scroller.scrollTop + (top - sRect.top) - sRect.height / 2, behavior: 'smooth' });
	}

	$effect(() => {
		if (!host) return;
		root ??= host.attachShadow({ mode: 'open' });
		const body = pages ? pages.map((p) => `<div class="page">${p}</div>`).join('') : `<div class="page">${svg}</div>`;
		root.innerHTML = `<style>${baseCss}</style>${body}`;
		sanitizeLinks(root);
	});
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div bind:this={host} class="svg-view" ondblclick={onDblClick}></div>

<style>
	.svg-view {
		display: block;
		width: 100%;
	}
</style>
