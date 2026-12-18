<script lang="ts">
	import { t } from '#lib/ui/i18n.svelte.ts';
	/**
	 * 発表者ビュー / 聴衆ビュー（別ウィンドウ）。ページと位置は Rust 側のセッションが持ち、ここは取得して表示するだけ。
	 * 操作: → ↓ Space Enter PageDown で次へ、← ↑ PageUp Backspace で前へ、Home / End。聴衆側は F で全画面。
	 */
	import { onMount } from 'svelte';
	import { page as routePage } from '$app/state';
	import { invoke } from '@tauri-apps/api/core';
	import { listen } from '@tauri-apps/api/event';
	import { Pause, Play, RotateCcw } from '@lucide/svelte';
	import SvgView from '#lib/editor/SvgView.svelte';
	import IconButton from '#lib/ui/IconButton.svelte';
	import { outlineIndexOf, type OutlineItem } from '#lib/slideOutline.ts';

	type Snapshot = { revision: number; pages: string[]; outline: OutlineItem[]; index: number };

	const role = $derived(routePage.url.searchParams.get('role') === 'audience' ? 'audience' : 'presenter');
	const session = $derived(routePage.url.searchParams.get('session') ?? '');

	let pages = $state<string[]>([]);
	let outline = $state<OutlineItem[]>([]);
	let index = $state(0);
	let loaded = $state(false);

	const count = $derived(pages.length);
	const safeIndex = $derived(Math.min(Math.max(0, index), Math.max(0, count - 1)));
	const outlineIdx = $derived(outlineIndexOf(outline, safeIndex));

	function ratioOf(svg: string | undefined): number {
		const m = svg?.match(/<svg[^>]*\sviewBox=["']\s*[-\d.]+[\s,]+[-\d.]+[\s,]+([\d.]+)[\s,]+([\d.]+)/);
		return m ? Number(m[1]) / Number(m[2]) : 16 / 9;
	}

	async function load() {
		const snap = await invoke<Snapshot | null>('present_get_snapshot', { session });
		if (!snap) return;
		pages = snap.pages;
		outline = snap.outline;
		index = snap.index;
		loaded = true;
	}

	function go(next: number) {
		const clamped = Math.max(0, Math.min(count - 1, next));
		// 自分の表示は Rust からの通知で更新する（3 つのウィンドウの位置を常に同じにするため）
		if (clamped !== safeIndex) invoke('present_set_index', { session, index: clamped });
	}

	function onKeydown(e: KeyboardEvent) {
		if (e.metaKey || e.ctrlKey || e.altKey) return;
		const k = e.key;
		if (['ArrowRight', 'ArrowDown', ' ', 'Enter', 'PageDown'].includes(k)) go(safeIndex + 1);
		else if (['ArrowLeft', 'ArrowUp', 'PageUp', 'Backspace'].includes(k)) go(safeIndex - 1);
		else if (k === 'Home') go(0);
		else if (k === 'End') go(count - 1);
		else if (k === 'f' || k === 'F') invoke('present_toggle_fullscreen');
		else return;
		e.preventDefault();
	}

	/* ---- 経過時間（開始時刻との差で求める。バックグラウンドでタイマーが間引かれてもずれない） ---- */
	let now = $state(Date.now());
	let startedAt = $state(Date.now());
	let pausedAt = $state<number | null>(null);
	const elapsedMs = $derived((pausedAt ?? now) - startedAt);

	function togglePause() {
		if (pausedAt === null) pausedAt = Date.now();
		else {
			startedAt += Date.now() - pausedAt;
			pausedAt = null;
		}
	}
	function resetTimer() {
		startedAt = Date.now();
		pausedAt = null;
		now = startedAt;
	}
	const pad = (n: number) => String(n).padStart(2, '0');
	function formatElapsed(ms: number): string {
		const s = Math.max(0, Math.floor(ms / 1000));
		const h = Math.floor(s / 3600);
		return `${h > 0 ? `${h}:` : ''}${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)}`;
	}
	const clock = $derived(new Date(now).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));

	// アウトラインの現在位置が見えるようにスクロールする
	$effect(() => {
		void outlineIdx;
		document.querySelector('.outline .item.active')?.scrollIntoView({ block: 'nearest' });
	});

	onMount(() => {
		load();
		const timer = setInterval(() => (now = Date.now()), 500);
		const offs: (() => void)[] = [];
		let gone = false;
		const reg = async <T,>(name: string, fn: (p: T) => void) => {
			const off = await listen<T>(name, (e) => fn(e.payload));
			if (gone) off();
			else offs.push(off);
		};
		reg<number>('present:index', (i) => (index = i));
		reg<number>('present:deck-updated', () => load());
		return () => {
			gone = true;
			clearInterval(timer);
			offs.forEach((off) => off());
		};
	});
</script>

<svelte:window onkeydown={onKeydown} />
<svelte:head><title>{role === 'presenter' ? t('発表者ビュー') : t('スライドショー')}</title></svelte:head>

{#if !loaded}
	<div class="wait">{t('読み込み中…')}</div>
{:else if role === 'audience'}
	<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
	<div class="audience" onclick={(e) => go(e.clientX < window.innerWidth / 3 ? safeIndex - 1 : safeIndex + 1)}>
		<div class="stage" style:aspect-ratio={ratioOf(pages[safeIndex])} style:--r={ratioOf(pages[safeIndex])}>
			<SvgView svg={pages[safeIndex]} />
		</div>
	</div>
{:else}
	<div class="presenter">
		<nav class="outline" aria-label={t('アウトライン')}>
			<h2>{t('アウトライン')}</h2>
			<ol>
				{#each outline as item, i (i)}
					<li>
						<button
							type="button"
							class="item"
							class:active={i === outlineIdx}
							aria-current={i === outlineIdx ? 'step' : undefined}
							onclick={() => go(item.start)}
						>
							<span class="range">{item.start === item.end ? item.start + 1 : `${item.start + 1}–${item.end + 1}`}</span>
							<span class="title">{item.title}</span>
						</button>
					</li>
				{/each}
			</ol>
		</nav>

		<main class="current">
			<div class="slide" style:aspect-ratio={ratioOf(pages[safeIndex])}>
				<SvgView svg={pages[safeIndex]} />
			</div>
			<div class="nav">
				<button type="button" onclick={() => go(safeIndex - 1)} disabled={safeIndex <= 0}>{t('前へ')}</button>
				<span class="counter">{safeIndex + 1} / {count}</span>
				<button type="button" onclick={() => go(safeIndex + 1)} disabled={safeIndex >= count - 1}>{t('次へ')}</button>
			</div>
		</main>

		<aside class="side">
			<h2>{t('次のスライド')}</h2>
			{#if safeIndex + 1 < count}
				<div class="slide next" style:aspect-ratio={ratioOf(pages[safeIndex + 1])}>
					<SvgView svg={pages[safeIndex + 1]} />
				</div>
			{:else}
				<div class="end">{t('最後のスライドです')}</div>
			{/if}
			<div class="time">
				<div class="elapsed" aria-label={t('経過時間')}>{formatElapsed(elapsedMs)}</div>
				<div class="timer-actions">
					<IconButton icon={pausedAt === null ? Pause : Play} label={pausedAt === null ? t('一時停止') : t('再開')} size="sm" onclick={togglePause} />
					<IconButton icon={RotateCcw} label={t('リセット')} size="sm" onclick={resetTimer} />
				</div>
				<div class="clock">{clock}</div>
			</div>
		</aside>
	</div>
{/if}

<style>
	:global(html, body) {
		height: 100%;
		margin: 0;
		overflow: hidden;
	}
	.wait {
		display: grid;
		place-items: center;
		height: 100vh;
		color: var(--text-muted);
		background: var(--bg);
	}

	/* 聴衆 */
	.audience {
		display: grid;
		place-items: center;
		height: 100vh;
		background: #000;
		cursor: none;
	}
	.audience .stage {
		width: min(100vw, calc(100vh * var(--r)));
		background: #fff;
	}

	/* 発表者 */
	.presenter {
		display: grid;
		grid-template-columns: 260px minmax(0, 1fr) 320px;
		height: 100vh;
		background: var(--bg);
		color: var(--text);
	}
	h2 {
		margin: 0 0 8px;
		font-size: 11px;
		letter-spacing: 0.06em;
		color: var(--text-muted);
	}
	.outline {
		padding: 14px 10px;
		overflow-y: auto;
		border-right: 1px solid var(--border);
		background: var(--surface);
	}
	.outline ol {
		list-style: none;
		margin: 0;
		padding: 0;
	}
	.item {
		display: flex;
		gap: 8px;
		align-items: baseline;
		width: 100%;
		padding: 6px 8px;
		border: 0;
		border-radius: var(--radius);
		background: transparent;
		color: var(--text);
		font: inherit;
		font-size: 13px;
		text-align: left;
		cursor: pointer;
	}
	.item:hover {
		background: var(--surface-2);
	}
	.item.active {
		background: var(--accent-soft);
		color: var(--accent-soft-text);
		font-weight: 600;
	}
	.range {
		min-width: 34px;
		font-variant-numeric: tabular-nums;
		color: var(--text-muted);
		font-size: 11px;
	}
	.item.active .range {
		color: inherit;
	}
	.title {
		flex: 1;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.current {
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		gap: 14px;
		padding: 20px;
		min-width: 0;
	}
	.slide {
		width: 100%;
		max-height: calc(100vh - 110px);
		background: #fff;
		box-shadow: var(--shadow-pop);
		overflow: hidden;
	}
	.nav {
		display: flex;
		align-items: center;
		gap: 16px;
	}
	.nav button {
		padding: 6px 14px;
		border: 1px solid var(--border);
		border-radius: var(--radius);
		background: var(--surface);
		color: var(--text);
		cursor: pointer;
	}
	.nav button:disabled {
		opacity: 0.4;
		cursor: default;
	}
	.counter {
		font-variant-numeric: tabular-nums;
		color: var(--text-muted);
	}

	.side {
		display: flex;
		flex-direction: column;
		gap: 10px;
		padding: 14px;
		border-left: 1px solid var(--border);
		background: var(--surface);
	}
	.next {
		box-shadow: var(--shadow-pop);
	}
	.end {
		display: grid;
		place-items: center;
		aspect-ratio: 16 / 9;
		border: 1px dashed var(--border);
		border-radius: var(--radius);
		color: var(--text-muted);
		font-size: 12px;
	}
	.time {
		margin-top: auto;
		text-align: center;
	}
	.elapsed {
		font-size: 44px;
		font-weight: 600;
		font-variant-numeric: tabular-nums;
	}
	.timer-actions {
		display: flex;
		justify-content: center;
		gap: 6px;
	}
	.clock {
		margin-top: 6px;
		color: var(--text-muted);
		font-variant-numeric: tabular-nums;
	}
</style>
