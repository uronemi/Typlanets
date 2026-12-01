<script lang="ts">
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();

	const artifact = $derived(data.artifact);
	const pages = $derived(artifact.pages);
	const isSlideMode = $derived(artifact.mode === 'slide');

	let viewerRoot = $state<HTMLDivElement | null>(null);
	let currentIndex = $state(0);
	let isFullscreen = $state(false);
	let zoomPercent = $state(100);
	let showThumbs = $state(true);

	const safeIndex = $derived(
		pages.length > 0 ? Math.min(Math.max(0, currentIndex), pages.length - 1) : 0
	);
	const currentPage = $derived(pages[safeIndex] ?? { page: 1, width: 841.89, height: 595.28 });

	const encodedSlug = $derived(encodeURIComponent(artifact.slug));
	const pdfDownloadUrl = $derived(`/api/artifacts/${encodedSlug}/pdf`);

	$effect(() => {
		// スラッグが切り替わった際にページ位置を先頭へリセット
		void artifact.slug;
		currentIndex = 0;
	});

	function pageImageUrl(pageNum: number): string {
		return `/api/artifacts/${encodedSlug}/page/${pageNum}`;
	}

	function goPrev() {
		if (safeIndex > 0) {
			currentIndex = safeIndex - 1;
		}
	}

	function goNext() {
		if (safeIndex < pages.length - 1) {
			currentIndex = safeIndex + 1;
		}
	}

	function adjustZoom(delta: number) {
		zoomPercent = Math.min(200, Math.max(50, zoomPercent + delta));
	}

	async function toggleFullscreen() {
		if (typeof document === 'undefined' || !viewerRoot) return;
		try {
			if (document.fullscreenElement) {
				await document.exitFullscreen();
			} else {
				await viewerRoot.requestFullscreen();
			}
		} catch {
			// ブラウザポリシー等で拒否された場合は無視
		}
	}

	function handleFullscreenChange() {
		isFullscreen = typeof document !== 'undefined' && Boolean(document.fullscreenElement);
	}

	function handleKeydown(event: KeyboardEvent) {
		if (!isSlideMode) return;
		if (event.ctrlKey || event.metaKey || event.altKey) return;

		const target = event.target as HTMLElement | null;
		if (
			target &&
			(target.tagName === 'INPUT' ||
				target.tagName === 'TEXTAREA' ||
				target.tagName === 'SELECT' ||
				target.isContentEditable)
		) {
			return;
		}

		switch (event.key) {
			case 'ArrowRight':
			case 'ArrowDown':
			case 'PageDown':
			case ' ':
				event.preventDefault();
				goNext();
				break;
			case 'ArrowLeft':
			case 'ArrowUp':
			case 'PageUp':
				event.preventDefault();
				goPrev();
				break;
			case 'Home':
				event.preventDefault();
				currentIndex = 0;
				break;
			case 'End':
				event.preventDefault();
				currentIndex = Math.max(0, pages.length - 1);
				break;
			case 'f':
			case 'F':
				event.preventDefault();
				toggleFullscreen();
				break;
		}
	}

	function formatDate(iso: string): string {
		const date = new Date(iso);
		if (Number.isNaN(date.getTime())) return '';
		return date.toLocaleString('ja-JP', {
			year: 'numeric',
			month: '2-digit',
			day: '2-digit',
			hour: '2-digit',
			minute: '2-digit'
		});
	}
</script>

<svelte:head>
	<title>{artifact.title} - typlanets</title>
</svelte:head>

<svelte:window onkeydown={handleKeydown} />
<svelte:document onfullscreenchange={handleFullscreenChange} />

<div class="viewer-shell" class:fullscreen={isFullscreen} bind:this={viewerRoot}>
	<header class="viewer-header">
		<div class="header-left">
			<span class="mode-badge">{isSlideMode ? 'SLIDE' : 'DOCUMENT'}</span>
			<h1 class="doc-title" title={artifact.title}>{artifact.title}</h1>
			{#if artifact.updatedAt}
				<span class="meta-text">更新: {formatDate(artifact.updatedAt)}</span>
			{/if}
		</div>

		<div class="header-actions">
			{#if isSlideMode}
				<button
					type="button"
					class="tool-btn"
					onclick={() => (showThumbs = !showThumbs)}
					title="サムネイル一覧の表示切替"
				>
					{showThumbs ? '一覧を隠す' : 'ページ一覧'}
				</button>
				<button
					type="button"
					class="tool-btn"
					onclick={toggleFullscreen}
					title="全画面表示の切替 (F)"
				>
					{isFullscreen ? '全画面終了' : '全画面表示'}
				</button>
			{:else}
				<div class="zoom-group" role="group" aria-label="表示倍率">
					<button
						type="button"
						class="tool-btn"
						disabled={zoomPercent <= 50}
						onclick={() => adjustZoom(-15)}
					>
						-
					</button>
					<span class="zoom-label">{zoomPercent}%</span>
					<button
						type="button"
						class="tool-btn"
						disabled={zoomPercent >= 200}
						onclick={() => adjustZoom(15)}
					>
						+
					</button>
				</div>
			{/if}

			{#if artifact.allowPdfDownload}
				<a href={pdfDownloadUrl} download class="download-btn">
					PDF ダウンロード
				</a>
			{/if}
		</div>
	</header>

	{#if isSlideMode}
		<div class="slide-workspace">
			<div class="slide-stage">
				<div
					class="slide-frame"
					style="aspect-ratio: {currentPage.width} / {currentPage.height};"
				>
					<img
						src={pageImageUrl(currentPage.page)}
						alt="{artifact.title} - {currentPage.page} / {pages.length} ページ"
						class="page-img"
					/>
				</div>
			</div>

			<div class="slide-controls">
				<button
					type="button"
					class="nav-btn"
					disabled={safeIndex <= 0}
					onclick={goPrev}
					aria-label="前のページ"
				>
					◀ 前へ
				</button>
				<span class="page-indicator">
					{safeIndex + 1} / {pages.length}
				</span>
				<button
					type="button"
					class="nav-btn"
					disabled={safeIndex >= pages.length - 1}
					onclick={goNext}
					aria-label="次のページ"
				>
					次へ ▶
				</button>
			</div>

			{#if showThumbs && pages.length > 1}
				<div class="thumb-bar" role="listbox" aria-label="スライドページ一覧">
					{#each pages as p, idx (p.page)}
						<button
							type="button"
							class="thumb-card"
							class:active={idx === safeIndex}
							onclick={() => (currentIndex = idx)}
							aria-pressed={idx === safeIndex}
						>
							<span class="thumb-num">{p.page}</span>
							<div
								class="thumb-frame"
								style="aspect-ratio: {p.width} / {p.height};"
							>
								<img
									src={pageImageUrl(p.page)}
									alt="{p.page} ページ目サムネイル"
									loading="lazy"
									class="page-img"
								/>
							</div>
						</button>
					{/each}
				</div>
			{/if}
		</div>
	{:else}
		<div class="pdf-scroll-area">
			<div class="pdf-pages-column" style="width: min(100%, {Math.round((860 * zoomPercent) / 100)}px);">
				{#each pages as p, idx (p.page)}
					<figure class="pdf-page-sheet">
						<div
							class="pdf-page-frame"
							style="aspect-ratio: {p.width} / {p.height};"
						>
							<img
								src={pageImageUrl(p.page)}
								alt="{artifact.title} - {p.page} / {pages.length} ページ"
								loading={idx === 0 ? 'eager' : 'lazy'}
								class="page-img"
							/>
						</div>
						<figcaption class="pdf-page-caption">
							{p.page} / {pages.length}
						</figcaption>
					</figure>
				{/each}
			</div>
		</div>
	{/if}
</div>

<style>
	.viewer-shell {
		display: flex;
		flex-direction: column;
		height: 100%;
		min-height: 100%;
		background: #e4e4e7;
		color: #18181b;
		font-family: system-ui, -apple-system, sans-serif;
		overflow: hidden;
	}

	.viewer-shell.fullscreen {
		background: #09090b;
		color: #fafafa;
	}

	.viewer-header {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
		padding: 10px 16px;
		background: #ffffff;
		border-bottom: 1px solid #d4d4d8;
		flex-shrink: 0;
	}

	.viewer-shell.fullscreen .viewer-header {
		background: #18181b;
		border-bottom-color: #27272a;
	}

	.header-left {
		display: flex;
		align-items: center;
		gap: 10px;
		min-width: 0;
		flex: 1;
	}

	.mode-badge {
		padding: 2px 7px;
		font-size: 10px;
		font-weight: 700;
		letter-spacing: 0.04em;
		color: #1d4ed8;
		background: #eff6ff;
		border: 1px solid #bfdbfe;
		border-radius: 4px;
		flex-shrink: 0;
	}

	.viewer-shell.fullscreen .mode-badge {
		color: #93c5fd;
		background: #1e3a8a;
		border-color: #1d4ed8;
	}

	.doc-title {
		margin: 0;
		font-size: 15px;
		font-weight: 700;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.meta-text {
		font-size: 12px;
		color: #71717a;
		white-space: nowrap;
		flex-shrink: 0;
	}

	.header-actions {
		display: flex;
		align-items: center;
		gap: 8px;
		flex-shrink: 0;
	}

	.zoom-group {
		display: inline-flex;
		align-items: center;
		gap: 6px;
	}

	.zoom-label {
		min-width: 44px;
		text-align: center;
		font-size: 12px;
		font-variant-numeric: tabular-nums;
		font-weight: 600;
	}

	.tool-btn,
	.nav-btn {
		padding: 5px 10px;
		font-size: 12px;
		font-weight: 600;
		color: #18181b;
		background: #ffffff;
		border: 1px solid #d4d4d8;
		border-radius: 5px;
		cursor: pointer;
	}

	.tool-btn:hover:not(:disabled),
	.nav-btn:hover:not(:disabled) {
		background: #f4f4f5;
	}

	.tool-btn:disabled,
	.nav-btn:disabled {
		opacity: 0.45;
		cursor: not-allowed;
	}

	.viewer-shell.fullscreen .tool-btn,
	.viewer-shell.fullscreen .nav-btn {
		color: #fafafa;
		background: #27272a;
		border-color: #3f3f46;
	}

	.viewer-shell.fullscreen .tool-btn:hover:not(:disabled),
	.viewer-shell.fullscreen .nav-btn:hover:not(:disabled) {
		background: #3f3f46;
	}

	.download-btn {
		padding: 5px 12px;
		font-size: 12px;
		font-weight: 600;
		color: #ffffff;
		background: #18181b;
		border: 1px solid #18181b;
		border-radius: 5px;
		text-decoration: none;
		white-space: nowrap;
	}

	.download-btn:hover {
		background: #27272a;
	}

	.viewer-shell.fullscreen .download-btn {
		background: #2563eb;
		border-color: #2563eb;
	}

	/* スライドモードレイアウト */
	.slide-workspace {
		flex: 1;
		min-height: 0;
		display: flex;
		flex-direction: column;
	}

	.slide-stage {
		flex: 1;
		min-height: 0;
		display: flex;
		align-items: center;
		justify-content: center;
		padding: 20px;
		overflow: hidden;
	}

	.slide-frame {
		max-width: 100%;
		max-height: 100%;
		height: 100%;
		width: auto;
		background: #ffffff;
		box-shadow: 0 8px 28px rgba(0, 0, 0, 0.22);
		display: flex;
		align-items: center;
		justify-content: center;
	}

	.page-img {
		display: block;
		width: 100%;
		height: 100%;
		object-fit: contain;
	}

	.slide-controls {
		display: flex;
		align-items: center;
		justify-content: center;
		gap: 16px;
		padding: 8px 16px;
		background: #f4f4f5;
		border-top: 1px solid #d4d4d8;
		flex-shrink: 0;
	}

	.viewer-shell.fullscreen .slide-controls {
		background: #18181b;
		border-top-color: #27272a;
	}

	.page-indicator {
		font-size: 13px;
		font-weight: 700;
		font-variant-numeric: tabular-nums;
		min-width: 72px;
		text-align: center;
	}

	.thumb-bar {
		display: flex;
		gap: 10px;
		padding: 10px 16px;
		overflow-x: auto;
		background: #d4d4d8;
		border-top: 1px solid #a1a1aa;
		flex-shrink: 0;
	}

	.viewer-shell.fullscreen .thumb-bar {
		background: #121215;
		border-top-color: #27272a;
	}

	.thumb-card {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 4px;
		padding: 5px;
		background: #ffffff;
		border: 2px solid transparent;
		border-radius: 6px;
		cursor: pointer;
		flex-shrink: 0;
	}

	.viewer-shell.fullscreen .thumb-card {
		background: #27272a;
	}

	.thumb-card.active {
		border-color: #2563eb;
		background: #eff6ff;
	}

	.viewer-shell.fullscreen .thumb-card.active {
		background: #1e3a8a;
	}

	.thumb-num {
		font-size: 10px;
		font-weight: 700;
		color: #52525b;
	}

	.viewer-shell.fullscreen .thumb-num {
		color: #d4d4d8;
	}

	.thumb-frame {
		height: 62px;
		width: auto;
		background: #ffffff;
		border: 1px solid #e4e4e7;
		overflow: hidden;
	}

	/* PDF 縦スクロールモードレイアウト */
	.pdf-scroll-area {
		flex: 1;
		min-height: 0;
		overflow-y: auto;
		padding: 24px 16px 40px;
	}

	.pdf-pages-column {
		margin: 0 auto;
		display: flex;
		flex-direction: column;
		gap: 20px;
	}

	.pdf-page-sheet {
		margin: 0;
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 6px;
	}

	.pdf-page-frame {
		width: 100%;
		background: #ffffff;
		box-shadow: 0 4px 18px rgba(0, 0, 0, 0.2);
	}

	.pdf-page-caption {
		font-size: 11px;
		font-variant-numeric: tabular-nums;
		color: #52525b;
	}
</style>