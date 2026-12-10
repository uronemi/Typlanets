<script lang="ts">
	import { t, dateLocale } from '#lib/ui/i18n.svelte.ts';
	import {
		ChevronLeft,
		ChevronRight,
		Download,
		LayoutGrid,
		Minus,
		Plus,
		Presentation
	} from '@lucide/svelte';
	import Logo from '#lib/components/Logo.svelte';
	import SlideShow from '#lib/components/SlideShow.svelte';
	import IconButton from '#lib/ui/IconButton.svelte';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();

	const artifact = $derived(data.artifact);
	const pages = $derived(artifact.pages);
	const isSlide = $derived(artifact.mode === 'slide');

	let currentIndex = $state(0);
	let presenting = $state(false);
	let zoom = $state(100);
	let showThumbs = $state(false);
	let touchStartX = 0;

	const safeIndex = $derived(pages.length > 0 ? Math.min(Math.max(0, currentIndex), pages.length - 1) : 0);
	const currentPage = $derived(pages[safeIndex] ?? { page: 1, width: 841.89, height: 595.28 });
	const encodedSlug = $derived(encodeURIComponent(artifact.slug));
	// ページ画像と PDF はブラウザにキャッシュされるので、発行し直したら URL を変えて新しいものを取得させる
	const version = $derived(`v=${Date.parse(artifact.updatedAt) || 0}`);

	$effect(() => {
		void artifact.slug;
		currentIndex = 0;
	});

	// 次のスライド画像を先読みする
	$effect(() => {
		if (!isSlide) return;
		const next = pages[safeIndex + 1];
		if (next) new Image().src = pageUrl(next.page);
	});

	function pageUrl(num: number): string {
		return `/api/artifacts/${encodedSlug}/page/${num}?${version}`;
	}

	function go(index: number) {
		currentIndex = Math.max(0, Math.min(pages.length - 1, index));
	}

	function preload(index: number) {
		const p = pages[index];
		if (p) new Image().src = pageUrl(p.page);
	}

	function onKeydown(e: KeyboardEvent) {
		if (!isSlide || presenting || e.ctrlKey || e.metaKey || e.altKey) return;
		const t = e.target as HTMLElement | null;
		if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
		const actions: Record<string, () => void> = {
			ArrowRight: () => go(safeIndex + 1),
			ArrowDown: () => go(safeIndex + 1),
			PageDown: () => go(safeIndex + 1),
			' ': () => go(safeIndex + 1),
			ArrowLeft: () => go(safeIndex - 1),
			ArrowUp: () => go(safeIndex - 1),
			PageUp: () => go(safeIndex - 1),
			Home: () => go(0),
			End: () => go(pages.length - 1),
			f: () => (presenting = true),
			F: () => (presenting = true)
		};
		const action = actions[e.key];
		if (action) {
			e.preventDefault();
			action();
		}
	}

	function onTouchStart(e: TouchEvent) {
		touchStartX = e.touches[0]?.clientX ?? 0;
	}

	function onTouchEnd(e: TouchEvent) {
		const dx = (e.changedTouches[0]?.clientX ?? 0) - touchStartX;
		if (Math.abs(dx) > 50) go(safeIndex + (dx < 0 ? 1 : -1));
	}

	function formatDate(iso: string): string {
		const d = new Date(iso);
		return Number.isNaN(d.getTime())
			? ''
			: d.toLocaleDateString(dateLocale(), { year: 'numeric', month: 'short', day: 'numeric' });
	}
</script>

<svelte:head>
	<title>{artifact.title}</title>
	<meta name="robots" content="noindex, nofollow" />
</svelte:head>

<svelte:window onkeydown={onKeydown} />
<div class="viewer">
	<header class="bar">
		<div class="title-block">
			<h1 title={artifact.title}>{artifact.title}</h1>
			<span class="meta">
				{isSlide ? t('スライド') : t('ドキュメント')} · {t`${pages.length} ページ`}
				{#if artifact.updatedAt}· {t`${formatDate(artifact.updatedAt)} 更新`}{/if}
			</span>
		</div>

		<div class="tools">
			{#if isSlide}
				<IconButton
					icon={LayoutGrid}
					label={showThumbs ? t('ページ一覧を隠す') : t('ページ一覧を表示')}
					tone="on-sky"
					active={showThumbs}
					onclick={() => (showThumbs = !showThumbs)}
				/>
				<IconButton icon={Presentation} label={t('プレゼン（全画面） (F)')} tone="on-sky" onclick={() => (presenting = true)} />
			{:else}
				<div class="zoom">
					<IconButton icon={Minus} label={t('縮小')} tone="on-sky" size="sm" disabled={zoom <= 50} onclick={() => (zoom = Math.max(50, zoom - 25))} />
					<span class="zoom-value">{zoom}%</span>
					<IconButton icon={Plus} label={t('拡大')} tone="on-sky" size="sm" disabled={zoom >= 200} onclick={() => (zoom = Math.min(200, zoom + 25))} />
				</div>
			{/if}
			{#if artifact.allowPdfDownload}
				<a class="download" href="/api/artifacts/{encodedSlug}/pdf?{version}" download>
					<Download size={14} aria-hidden={true} /><span>PDF</span>
				</a>
			{/if}
		</div>
	</header>

	{#if isSlide}
		<div class="slide-area" style:--ratio={currentPage.width / currentPage.height}>
			<div class="stage" role="group" aria-label={t('スライド（左右にスワイプしてページ送り）')} ontouchstart={onTouchStart} ontouchend={onTouchEnd}>
				<button type="button" class="edge prev" aria-label={t('前のページ')} disabled={safeIndex <= 0} onclick={() => go(safeIndex - 1)}>
					<ChevronLeft size={28} aria-hidden={true} />
				</button>
				<div class="frame">
					<img src={pageUrl(currentPage.page)} alt={t`${artifact.title}（${currentPage.page} / ${pages.length} ページ）`} />
				</div>
				<button
					type="button"
					class="edge next"
					aria-label={t('次のページ')}
					disabled={safeIndex >= pages.length - 1}
					onclick={() => go(safeIndex + 1)}
				>
					<ChevronRight size={28} aria-hidden={true} />
				</button>
			</div>

			<div class="progress" aria-hidden="true">
				<div class="progress-fill" style:width="{((safeIndex + 1) / Math.max(1, pages.length)) * 100}%"></div>
			</div>
			<p class="counter" aria-live="polite">{safeIndex + 1} / {pages.length}</p>

			{#if showThumbs && pages.length > 1}
				<div class="thumbs" role="tablist" aria-label={t('ページ一覧')}>
					{#each pages as p, idx (p.page)}
						<button
							type="button"
							role="tab"
							class="thumb"
							class:active={idx === safeIndex}
							aria-selected={idx === safeIndex}
							aria-label={t`${p.page} ページ目`}
							onclick={() => go(idx)}
						>
							<span class="thumb-frame" style:aspect-ratio="{p.width} / {p.height}">
								<img src={pageUrl(p.page)} alt="" loading="lazy" />
							</span>
							<span class="thumb-num">{p.page}</span>
						</button>
					{/each}
				</div>
			{/if}
		</div>
	{:else}
		<div class="doc-area">
			<div class="column" style:width="min(100%, {Math.round(8.6 * zoom)}px)">
				{#each pages as p, idx (p.page)}
					<figure class="sheet">
						<div class="sheet-frame" style:aspect-ratio="{p.width} / {p.height}">
							<img
								src={pageUrl(p.page)}
								alt={t`${artifact.title}（${p.page} / ${pages.length} ページ）`}
								loading={idx < 2 ? 'eager' : 'lazy'}
							/>
						</div>
						<figcaption>{p.page} / {pages.length}</figcaption>
					</figure>
				{/each}
			</div>
		</div>
	{/if}

	<footer class="foot">
		<a href="/" class="made-with"><Logo size={14} wordmark={false} /> {t('Typlanets で作成')}</a>
	</footer>
</div>

{#if presenting && isSlide && pages.length > 0}
	<SlideShow
		count={pages.length}
		index={safeIndex}
		onIndexChange={go}
		aspect={(i) => (pages[i] ? pages[i].width / pages[i].height : 16 / 9)}
		{preload}
		label={artifact.title}
		onExit={() => (presenting = false)}
	>
		{#snippet page(i)}
			<img src={pageUrl(pages[i].page)} alt={t`${artifact.title}（${i + 1} / ${pages.length} ページ）`} />
		{/snippet}
	</SlideShow>
{/if}

<style>
	.viewer {
		min-height: 100dvh;
		display: flex;
		flex-direction: column;
		background: var(--paper-bg);
	}

	.bar {
		position: sticky;
		top: 0;
		z-index: 10;
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 16px;
		min-height: 52px;
		padding: 8px 16px;
		background: var(--grad-sky-glow), var(--grad-sky);
		color: var(--on-sky);
	}

	.title-block {
		min-width: 0;
		display: flex;
		flex-direction: column;
	}

	h1 {
		font-size: var(--fs-lg);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.meta {
		color: var(--on-sky-muted);
		font-size: var(--fs-xs);
	}

	.tools {
		display: flex;
		align-items: center;
		gap: 4px;
		flex: none;
	}

	.zoom {
		display: flex;
		align-items: center;
	}

	.zoom-value {
		min-width: 44px;
		text-align: center;
		font-size: var(--fs-sm);
		font-variant-numeric: tabular-nums;
		color: var(--on-sky-muted);
	}

	.download {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		height: var(--control-h);
		margin-left: 4px;
		padding: 0 12px;
		border-radius: var(--radius);
		background: #fff;
		color: #0f1c4d;
		font-weight: 600;
		text-decoration: none;
	}

	.download:hover {
		text-decoration: none;
		background: #eef2ff;
	}

	/* スライド */
	.slide-area {
		flex: 1;
		display: flex;
		flex-direction: column;
		align-items: center;
		padding: 20px 16px 12px;
		gap: 10px;
	}

	.stage {
		position: relative;
		display: flex;
		align-items: center;
		justify-content: center;
		width: 100%;
		flex: 1;
		min-height: 0;
	}

	/* ページの縦横比のまま、画面に収まる大きさにする（16:9 以外のスライドで余白が出ないように） */
	.frame {
		width: min(100%, calc((100dvh - 200px) * var(--ratio)), 1280px);
		aspect-ratio: var(--ratio);
		background: #fff;
		box-shadow:
			0 1px 3px rgba(10, 18, 48, 0.12),
			0 12px 40px rgba(10, 18, 48, 0.16);
	}

	.frame img,
	.sheet-frame img,
	.thumb-frame img {
		display: block;
		width: 100%;
		height: 100%;
		object-fit: contain;
	}

	.edge {
		position: absolute;
		top: 50%;
		transform: translateY(-50%);
		z-index: 2;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 44px;
		height: 64px;
		border: none;
		border-radius: var(--radius);
		background: color-mix(in srgb, var(--surface) 70%, transparent);
		color: var(--text-muted);
		opacity: 0;
		transition: opacity 0.15s;
	}

	.stage:hover .edge:not(:disabled),
	.edge:focus-visible {
		opacity: 1;
	}

	.edge:hover {
		color: var(--text);
	}

	.edge:disabled {
		display: none;
	}

	.prev {
		left: 0;
	}

	.next {
		right: 0;
	}

	@media (hover: none) {
		.edge:not(:disabled) {
			opacity: 0.85;
		}
	}

	.progress {
		width: min(100%, calc((100dvh - 200px) * var(--ratio)), 1280px);
		height: 2px;
		border-radius: 1px;
		background: var(--border);
		overflow: hidden;
	}

	.progress-fill {
		height: 100%;
		background: var(--accent);
		transition: width 0.2s;
	}

	.counter {
		color: var(--text-muted);
		font-size: var(--fs-sm);
		font-variant-numeric: tabular-nums;
	}

	.thumbs {
		display: flex;
		gap: 8px;
		max-width: 100%;
		padding: 4px 2px 8px;
		overflow-x: auto;
	}

	.thumb {
		position: relative;
		flex: none;
		width: 120px;
		padding: 0;
		border: 1px solid var(--border);
		border-radius: var(--radius-sm);
		background: #fff;
		overflow: hidden;
	}

	.thumb.active {
		border-color: var(--accent);
		box-shadow: 0 0 0 1px var(--accent);
	}

	.thumb-frame {
		display: block;
	}

	.thumb-num {
		position: absolute;
		left: 4px;
		bottom: 4px;
		padding: 0 4px;
		border-radius: 3px;
		background: rgba(10, 16, 40, 0.7);
		color: #fff;
		font-size: 10px;
		line-height: 15px;
	}

	/* 文書 */
	.doc-area {
		flex: 1;
		display: flex;
		justify-content: center;
		padding: 28px 16px 40px;
	}

	.column {
		display: flex;
		flex-direction: column;
		gap: 20px;
	}

	.sheet {
		margin: 0;
	}

	.sheet-frame {
		background: #fff;
		box-shadow:
			0 1px 3px rgba(10, 18, 48, 0.1),
			0 6px 20px rgba(10, 18, 48, 0.08);
	}

	figcaption {
		margin-top: 6px;
		text-align: center;
		color: var(--text-subtle);
		font-size: var(--fs-xs);
	}

	.foot {
		display: flex;
		justify-content: center;
		padding: 12px 16px 20px;
	}

	.made-with {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		color: var(--text-subtle);
		font-size: var(--fs-xs);
		text-decoration: none;
	}

	.made-with:hover {
		color: var(--text-muted);
		text-decoration: none;
	}

	@media (max-width: 560px) {
		.meta {
			display: none;
		}
	}
</style>
