<script lang="ts">
	import { t } from '#lib/ui/i18n.svelte.ts';
	/**
	 * スライドの全画面プレゼン表示（エディタのプレビューと共有ビューアで共用）。
	 * 表示中だけマウントする。Fullscreen API が使えない環境（iOS Safari など）では画面全体を覆う表示になる。
	 *
	 * 操作: → ↓ Space Enter PageDown で次へ、← ↑ PageUp Backspace で前へ、Home / End、Esc で終了。
	 * 画面の右 2/3 をクリックで次へ、左 1/3 で前へ。左右のスワイプにも対応。
	 */
	import { onMount, type Snippet } from 'svelte';
	import { ChevronLeft, ChevronRight, X } from '@lucide/svelte';

	let {
		count,
		index,
		onIndexChange,
		aspect,
		onExit,
		page,
		preload,
		label = t('スライドショー')
	}: {
		count: number;
		index: number;
		onIndexChange: (index: number) => void;
		/** ページの縦横比（幅 / 高さ） */
		aspect: (index: number) => number;
		onExit: () => void;
		page: Snippet<[number]>;
		/** 前後のページを先読みする（画像で表示する場合） */
		preload?: (index: number) => void;
		label?: string;
	} = $props();

	const IDLE_MS = 2500;

	let root = $state<HTMLDivElement>();
	let idle = $state(false);
	let idleTimer: ReturnType<typeof setTimeout> | null = null;
	let touchStartX = 0;
	let touchStartY = 0;
	let usedFullscreen = false;

	const safeIndex = $derived(count > 0 ? Math.min(Math.max(0, index), count - 1) : 0);
	const ratio = $derived.by(() => {
		const r = aspect(safeIndex);
		return Number.isFinite(r) && r > 0 ? r : 16 / 9;
	});

	function go(next: number) {
		const clamped = Math.max(0, Math.min(count - 1, next));
		if (clamped !== safeIndex) onIndexChange(clamped);
	}

	function wake() {
		idle = false;
		if (idleTimer) clearTimeout(idleTimer);
		idleTimer = setTimeout(() => (idle = true), IDLE_MS);
	}

	function exit() {
		if (usedFullscreen && document.fullscreenElement === root) {
			document.exitFullscreen().catch(() => {});
		}
		onExit();
	}

	function onKeydown(e: KeyboardEvent) {
		if (e.ctrlKey || e.metaKey || e.altKey) return;
		const actions: Record<string, () => void> = {
			ArrowRight: () => go(safeIndex + 1),
			ArrowDown: () => go(safeIndex + 1),
			PageDown: () => go(safeIndex + 1),
			' ': () => go(safeIndex + (e.shiftKey ? -1 : 1)),
			Enter: () => go(safeIndex + 1),
			ArrowLeft: () => go(safeIndex - 1),
			ArrowUp: () => go(safeIndex - 1),
			PageUp: () => go(safeIndex - 1),
			Backspace: () => go(safeIndex - 1),
			Home: () => go(0),
			End: () => go(count - 1),
			Escape: exit
		};
		const action = actions[e.key];
		if (!action) return;
		e.preventDefault();
		e.stopPropagation();
		action();
	}

	function onStageClick(e: MouseEvent) {
		const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
		go(safeIndex + (e.clientX - rect.left < rect.width / 3 ? -1 : 1));
	}

	function onTouchStart(e: TouchEvent) {
		wake();
		touchStartX = e.touches[0]?.clientX ?? 0;
		touchStartY = e.touches[0]?.clientY ?? 0;
	}

	function onTouchEnd(e: TouchEvent) {
		const dx = (e.changedTouches[0]?.clientX ?? 0) - touchStartX;
		const dy = (e.changedTouches[0]?.clientY ?? 0) - touchStartY;
		if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy)) go(safeIndex + (dx < 0 ? 1 : -1));
	}

	// 全画面を Esc などで抜けたら、表示も終える
	function onFullscreenChange() {
		if (usedFullscreen && document.fullscreenElement !== root) onExit();
	}

	$effect(() => {
		if (!preload) return;
		if (safeIndex + 1 < count) preload(safeIndex + 1);
		if (safeIndex > 0) preload(safeIndex - 1);
	});

	onMount(() => {
		root?.focus();
		wake();
		if (root?.requestFullscreen && document.fullscreenEnabled) {
			root
				.requestFullscreen()
				.then(() => (usedFullscreen = true))
				.catch(() => {});
		}
		const prevOverflow = document.body.style.overflow;
		document.body.style.overflow = 'hidden';
		return () => {
			if (idleTimer) clearTimeout(idleTimer);
			document.body.style.overflow = prevOverflow;
			if (document.fullscreenElement === root) document.exitFullscreen().catch(() => {});
		};
	});
</script>

<svelte:document onfullscreenchange={onFullscreenChange} />

<div
	bind:this={root}
	class="show"
	class:idle
	role="dialog"
	aria-modal="true"
	aria-label={label}
	tabindex="-1"
	onkeydown={onKeydown}
	onmousemove={wake}
	ontouchstart={onTouchStart}
	ontouchend={onTouchEnd}
>
	<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
	<div class="stage" onclick={onStageClick}>
		<div class="frame" style:--ratio={ratio}>
			{#if count > 0}{@render page(safeIndex)}{/if}
		</div>
	</div>

	<div class="controls" role="toolbar" aria-label={t('スライドの操作')}>
		<button type="button" class="ctl" aria-label={t('前のスライド')} disabled={safeIndex <= 0} onclick={() => go(safeIndex - 1)}>
			<ChevronLeft size={18} aria-hidden={true} />
		</button>
		<span class="counter" aria-live="polite">{count > 0 ? safeIndex + 1 : 0} / {count}</span>
		<button type="button" class="ctl" aria-label={t('次のスライド')} disabled={safeIndex >= count - 1} onclick={() => go(safeIndex + 1)}>
			<ChevronRight size={18} aria-hidden={true} />
		</button>
		<span class="sep" aria-hidden="true"></span>
		<button type="button" class="ctl" aria-label={t('プレゼンを終了 (Esc)')} title={t('プレゼンを終了 (Esc)')} onclick={exit}>
			<X size={18} aria-hidden={true} />
		</button>
	</div>

	<div class="progress" aria-hidden="true">
		<div class="progress-fill" style:width="{((safeIndex + 1) / Math.max(1, count)) * 100}%"></div>
	</div>
</div>

<style>
	.show {
		position: fixed;
		inset: 0;
		z-index: 1000;
		background: #000;
		color: #eef2ff;
		outline: none;
		user-select: none;
		-webkit-user-select: none;
	}

	.show.idle {
		cursor: none;
	}

	.stage {
		position: absolute;
		inset: 0;
		display: grid;
		place-items: center;
		overflow: hidden;
	}

	/* 画面に収まる最大の大きさで、ページの縦横比を保つ */
	.frame {
		width: min(100vw, calc(100dvh * var(--ratio)));
		aspect-ratio: var(--ratio);
		background: #fff;
		overflow: hidden;
	}

	.frame :global(img) {
		display: block;
		width: 100%;
		height: 100%;
		object-fit: contain;
	}

	.controls {
		position: absolute;
		left: 50%;
		bottom: 20px;
		transform: translateX(-50%);
		display: flex;
		align-items: center;
		gap: 4px;
		padding: 4px 6px;
		border-radius: 999px;
		background: rgba(10, 14, 30, 0.72);
		backdrop-filter: blur(6px);
		box-shadow: 0 4px 18px rgba(0, 0, 0, 0.4);
		transition: opacity 0.25s;
	}

	.idle .controls {
		opacity: 0;
		pointer-events: none;
	}

	.ctl {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 34px;
		height: 34px;
		border: none;
		border-radius: 999px;
		background: none;
		color: inherit;
	}

	.ctl:hover:not(:disabled) {
		background: rgba(255, 255, 255, 0.14);
	}

	.ctl:disabled {
		opacity: 0.35;
	}

	.ctl:focus-visible {
		outline: 2px solid #7ea4ff;
		outline-offset: 1px;
	}

	.counter {
		min-width: 56px;
		text-align: center;
		font-size: 13px;
		font-variant-numeric: tabular-nums;
		color: rgba(226, 233, 255, 0.85);
	}

	.sep {
		width: 1px;
		height: 18px;
		margin: 0 2px;
		background: rgba(255, 255, 255, 0.2);
	}

	.progress {
		position: absolute;
		left: 0;
		right: 0;
		bottom: 0;
		height: 3px;
		background: rgba(255, 255, 255, 0.08);
		transition: opacity 0.25s;
	}

	.idle .progress {
		opacity: 0.5;
	}

	.progress-fill {
		height: 100%;
		background: #7ea4ff;
		transition: width 0.2s;
	}
</style>
