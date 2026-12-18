<script lang="ts">
	import { t } from '#lib/ui/i18n.svelte.ts';
	import {
		ChevronDown,
		ChevronLeft,
		ChevronRight,
		CircleAlert,
		Copy,
		Minus,
		Plus,
		Presentation,
		MonitorPlay,
		TriangleAlert,
	} from '@lucide/svelte';
	import IconButton from '#lib/ui/IconButton.svelte';
	import SegmentedControl from '#lib/ui/SegmentedControl.svelte';
	import Spinner from '#lib/ui/Spinner.svelte';
	import { toast } from '#lib/ui/toast.svelte.ts';
	import SvgView from './SvgView.svelte';
	import SlideShow from '#lib/components/SlideShow.svelte';
	import type { Diagnostic } from '#lib/compiler.ts';
	import type { SlideAspect } from '#lib/slideParser.ts';

	let {
		pages,
		error,
		diagnostics,
		compiling,
		mode,
		slidePages,
		slideIndex,
		aspect,
		onSlideIndexChange,
		onAspectChange,
		onDiagnosticClick,
		onPick,
		onPresenter
	}: {
		pages: string[];
		error: string;
		diagnostics: Diagnostic[];
		compiling: boolean;
		mode: 'pdf' | 'slide';
		slidePages: string[];
		slideIndex: number;
		aspect: SlideAspect;
		onSlideIndexChange: (index: number) => void;
		onAspectChange: (aspect: SlideAspect) => void;
		onDiagnosticClick: (d: Diagnostic) => void;
		/** ドキュメントのページをダブルクリックした位置（ソースへ戻るために使う） */
		onPick?: (page: number, x: number, y: number) => void;
		/** 発表者ビュー（別ウィンドウ）を開く */
		onPresenter?: () => void;
	} = $props();

	let docView = $state<{ revealPoint: (page: number, y: number) => void }>();

	/** プレビュー上の位置（ページ番号は 1 始まり、y は pt）へスクロールする */
	export function revealPoint(page: number, y: number) {
		docView?.revealPoint(page, y);
	}

	const ZOOM_STEPS = [50, 67, 75, 90, 100, 110, 125, 150, 175, 200, 250, 300];
	const ZOOM_KEY = 'typlanets-preview-zoom';

	function readZoom(): number {
		try {
			const v = Number(localStorage.getItem(ZOOM_KEY));
			return ZOOM_STEPS.includes(v) ? v : 100;
		} catch {
			return 100;
		}
	}

	let zoom = $state(typeof localStorage === 'undefined' ? 100 : readZoom());
	let diagOpen = $state(true);
	let presenting = $state(false);

	/** ページ SVG の viewBox から縦横比を読む */
	function ratioOf(pageSvg: string | undefined): number {
		const m = pageSvg?.match(/<svg[^>]*\sviewBox=["']\s*[-\d.]+[\s,]+[-\d.]+[\s,]+([\d.]+)[\s,]+([\d.]+)/);
		return m ? Number(m[1]) / Number(m[2]) : aspect === '4:3' ? 4 / 3 : 16 / 9;
	}

	function setZoom(next: number) {
		zoom = next;
		try {
			localStorage.setItem(ZOOM_KEY, String(next));
		} catch {}
	}

	function stepZoom(dir: 1 | -1) {
		const idx = ZOOM_STEPS.findIndex((z) => z >= zoom);
		const cur = idx === -1 ? ZOOM_STEPS.length - 1 : idx;
		const next = ZOOM_STEPS[Math.max(0, Math.min(ZOOM_STEPS.length - 1, cur + dir))];
		setZoom(next);
	}

	const errorCount = $derived(diagnostics.filter((d) => d.severity === 'error').length);
	const warningCount = $derived(diagnostics.length - errorCount);
	const pageCount = $derived(slidePages.length);
	const safeIndex = $derived(pageCount > 0 ? Math.min(slideIndex, pageCount - 1) : 0);
	const showSingle = $derived(mode === 'slide' && pageCount > 0);

	// エラーが新たに出たら診断パネルを開く
	$effect(() => {
		if (errorCount > 0) diagOpen = true;
	});

	function onStageKeydown(e: KeyboardEvent) {
		if (mode !== 'slide') return;
		if (e.key === 'ArrowRight' || e.key === 'PageDown') {
			e.preventDefault();
			onSlideIndexChange(Math.min(pageCount - 1, safeIndex + 1));
		} else if (e.key === 'ArrowLeft' || e.key === 'PageUp') {
			e.preventDefault();
			onSlideIndexChange(Math.max(0, safeIndex - 1));
		}
	}

	function locationOf(d: Diagnostic): string {
		return `${d.path ? `${d.path}:` : ''}${d.startLine}:${d.startCol}`;
	}

	function formatDiagnostic(d: Diagnostic): string {
		return `${d.severity === 'error' ? 'error' : 'warning'}: ${d.message} (${locationOf(d)})`;
	}

	async function copyText(text: string) {
		try {
			await navigator.clipboard.writeText(text);
			toast.success(t('コピーしました。'));
		} catch {
			toast.error(t('コピーできませんでした。'));
		}
	}
</script>

<div class="preview-pane">
	<div class="toolbar">
		{#if mode === 'slide'}
			<div class="group">
				<IconButton icon={ChevronLeft} label={t('前のスライド')} size="sm" disabled={safeIndex <= 0} onclick={() => onSlideIndexChange(safeIndex - 1)} />
				<span class="counter" aria-live="polite">{pageCount > 0 ? safeIndex + 1 : 0} / {pageCount}</span>
				<IconButton
					icon={ChevronRight}
					label={t('次のスライド')}
					size="sm"
					disabled={safeIndex >= pageCount - 1}
					onclick={() => onSlideIndexChange(safeIndex + 1)}
				/>
				<IconButton
					icon={Presentation}
					label={t('このスライドからプレゼン')}
					size="sm"
					disabled={pageCount === 0}
					onclick={() => (presenting = true)}
				/>
				{#if onPresenter}
					<IconButton icon={MonitorPlay} label={t('発表者ビューを開く')} size="sm" disabled={pageCount === 0} onclick={onPresenter} />
				{/if}
			</div>
			<SegmentedControl
				label={t('スライドの比率')}
				size="sm"
				value={aspect}
				onChange={onAspectChange}
				options={[
					{ value: '16:9', label: '16:9' },
					{ value: '4:3', label: '4:3' },
					{ value: 'custom', label: t('指定なし'), title: t('ソースの #set page(...) に従う') }
				]}
			/>
		{/if}

		<div class="spacer"></div>

		{#if compiling}
			<span class="status"><Spinner size={12} /> {t('更新中')}</span>
		{/if}

		<div class="group zoom">
			<IconButton icon={Minus} label={t('縮小')} size="sm" disabled={zoom <= ZOOM_STEPS[0]} onclick={() => stepZoom(-1)} />
			<button type="button" class="zoom-value" title={t('100% に戻す')} onclick={() => setZoom(100)}>{zoom}%</button>
			<IconButton
				icon={Plus}
				label={t('拡大')}
				size="sm"
				disabled={zoom >= ZOOM_STEPS[ZOOM_STEPS.length - 1]}
				onclick={() => stepZoom(1)}
			/>
		</div>
	</div>

	<!-- スクロール可能な領域はキーボードで操作できるようフォーカス可能にする（スライドは矢印キーで送る） -->
	<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
	<div
		class="stage"
		class:slide={mode === 'slide'}
		tabindex="0"
		role="region"
		aria-label={t('プレビュー')}
		onkeydown={onStageKeydown}
	>
		{#if pages.length === 0 && (!error || diagnostics.length > 0)}
			<div class="placeholder">
				{#if compiling}<Spinner size={18} /> {t('コンパイルしています…')}{:else if errorCount > 0}{t('エラーを修正するとプレビューが表示されます')}{:else}{t('プレビューはここに表示されます')}{/if}
			</div>
		{:else}
			<div class="paper" class:stale={errorCount > 0} style:width="{zoom}%" style:max-width="{Math.round(9 * zoom)}px">
				{#if showSingle}
					<SvgView svg={slidePages[safeIndex]} />
				{:else}
					<SvgView bind:this={docView} {pages} paper onpick={onPick} />
				{/if}
			</div>
		{/if}
		{#if error && diagnostics.length === 0}
			<pre class="fatal">{error}</pre>
		{/if}
	</div>

	{#if mode === 'slide' && pageCount > 1}
		<div class="thumbs" role="tablist" aria-label={t('スライド一覧')}>
			{#each slidePages as page, idx (idx)}
				<button
					type="button"
					role="tab"
					aria-selected={idx === safeIndex}
					aria-label={t`スライド ${idx + 1}`}
					class="thumb"
					class:active={idx === safeIndex}
					onclick={() => onSlideIndexChange(idx)}
				>
					<span class="thumb-img"><SvgView svg={page} /></span>
					<span class="thumb-num">{idx + 1}</span>
				</button>
			{/each}
		</div>
	{/if}

	{#if diagnostics.length > 0}
		<section class="diagnostics" class:open={diagOpen} aria-label={t('問題')}>
			<div class="diag-bar">
			<button type="button" class="diag-head" aria-expanded={diagOpen} onclick={() => (diagOpen = !diagOpen)}>
				<span class="diag-chev" class:open={diagOpen}><ChevronDown size={14} aria-hidden={true} /></span>
				<span class="diag-title">{t('問題')}</span>
				{#if errorCount > 0}
					<span class="count error"><CircleAlert size={12} aria-hidden={true} />{errorCount}</span>
				{/if}
				{#if warningCount > 0}
					<span class="count warning"><TriangleAlert size={12} aria-hidden={true} />{warningCount}</span>
				{/if}
				{#if errorCount > 0 && pages.length > 0}
					<span class="diag-note">{t('直前に成功したプレビューを表示しています')}</span>
				{/if}
			</button>
			<IconButton icon={Copy} label={t('すべてコピー')} size="sm" onclick={() => copyText(diagnostics.map(formatDiagnostic).join('\n'))} />
			</div>
			{#if diagOpen}
				<ul class="diag-list">
					{#each diagnostics as d, i (i)}
						<li class="diag-item">
							{#if d.severity === 'error'}
								<CircleAlert size={14} class="ic-error" aria-label={t('エラー')} />
							{:else}
								<TriangleAlert size={14} class="ic-warning" aria-label={t('警告')} />
							{/if}
							<span class="diag-msg">{d.message}</span>
							<button type="button" class="diag-loc" title={t('この位置へ移動')} onclick={() => onDiagnosticClick(d)}>
								{locationOf(d)}
							</button>
							<IconButton icon={Copy} label={t('コピー')} size="sm" class="diag-copy" onclick={() => copyText(formatDiagnostic(d))} />
						</li>
					{/each}
				</ul>
			{/if}
		</section>
	{/if}
</div>

{#if presenting && pageCount > 0}
	<SlideShow
		count={pageCount}
		index={safeIndex}
		onIndexChange={onSlideIndexChange}
		aspect={(i) => ratioOf(slidePages[i])}
		onExit={() => (presenting = false)}
	>
		{#snippet page(i)}
			<SvgView svg={slidePages[i]} />
		{/snippet}
	</SlideShow>
{/if}

<style>
	.preview-pane {
		display: flex;
		flex-direction: column;
		height: 100%;
		min-height: 0;
		background: var(--paper-bg);
	}

	.toolbar {
		display: flex;
		align-items: center;
		gap: 10px;
		flex-wrap: wrap;
		min-height: 40px;
		padding: 4px 8px 4px 10px;
		border-bottom: 1px solid var(--border);
		background: var(--surface);
		flex: none;
	}

	.group {
		display: flex;
		align-items: center;
		gap: 2px;
	}

	.counter {
		min-width: 52px;
		text-align: center;
		font-size: var(--fs-sm);
		font-variant-numeric: tabular-nums;
		color: var(--text-muted);
	}

	.spacer {
		flex: 1;
	}

	.status {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		color: var(--text-subtle);
		font-size: var(--fs-sm);
		white-space: nowrap;
	}

	.zoom-value {
		min-width: 48px;
		height: var(--control-h-sm);
		padding: 0 4px;
		border: none;
		border-radius: var(--radius-sm);
		background: none;
		color: var(--text-muted);
		font-size: var(--fs-sm);
		font-variant-numeric: tabular-nums;
	}

	.zoom-value:hover {
		background: var(--surface-3);
		color: var(--text);
	}

	.stage {
		flex: 1;
		min-height: 0;
		overflow: auto;
		padding: 24px;
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 16px;
	}

	.stage:focus-visible {
		box-shadow: inset var(--focus-ring);
		border-radius: 0;
	}

	.stage.slide {
		justify-content: center;
	}

	.paper {
		flex: none;
		transition: opacity 0.15s;
	}

	.paper.stale {
		opacity: 0.55;
	}

	.stage.slide .paper :global(.svg-view) {
		box-shadow:
			0 1px 3px rgba(10, 18, 48, 0.12),
			0 8px 24px rgba(10, 18, 48, 0.1);
		background: #fff;
	}

	.placeholder {
		margin: auto;
		display: flex;
		align-items: center;
		gap: 8px;
		color: var(--text-subtle);
	}

	.fatal {
		align-self: stretch;
		margin: 0;
		padding: 12px;
		border: 1px solid color-mix(in srgb, var(--danger) 30%, transparent);
		border-radius: var(--radius);
		background: var(--danger-soft);
		color: var(--danger);
		white-space: pre-wrap;
		font-size: var(--fs-sm);
		user-select: text;
	}

	.thumbs {
		display: flex;
		gap: 8px;
		padding: 8px 10px;
		border-top: 1px solid var(--border);
		background: var(--surface);
		overflow-x: auto;
		flex: none;
	}

	.thumb {
		position: relative;
		flex: none;
		width: 112px;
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

	.thumb-img {
		display: block;
		pointer-events: none;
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

	.diagnostics {
		flex: none;
		max-height: 40%;
		display: flex;
		flex-direction: column;
		border-top: 1px solid var(--border);
		background: var(--surface);
	}

	.diag-bar {
		display: flex;
		align-items: center;
		padding-right: 6px;
		flex: none;
	}

	.diag-head {
		flex: 1;
		min-width: 0;
		display: flex;
		align-items: center;
		gap: 8px;
		height: 32px;
		padding: 0 10px;
		border: none;
		background: none;
		color: var(--text);
		text-align: left;
		flex: none;
	}

	.diag-chev {
		display: inline-flex;
		color: var(--text-subtle);
		transform: rotate(-90deg);
		transition: transform 0.12s;
	}

	.diag-chev.open {
		transform: none;
	}

	.diag-title {
		font-size: var(--fs-sm);
		font-weight: 600;
	}

	.count {
		display: inline-flex;
		align-items: center;
		gap: 3px;
		font-size: var(--fs-sm);
		font-variant-numeric: tabular-nums;
	}

	.count.error {
		color: var(--danger);
	}

	.count.warning {
		color: var(--warning);
	}

	.diag-note {
		margin-left: auto;
		color: var(--text-subtle);
		font-size: var(--fs-xs);
	}

	.diag-list {
		margin: 0;
		padding: 0 0 6px;
		list-style: none;
		overflow-y: auto;
	}

	.diag-item {
		display: flex;
		align-items: flex-start;
		gap: 8px;
		padding: 3px 6px 3px 12px;
		color: var(--text);
		font-size: var(--fs-sm);
	}

	.diag-item:hover {
		background: var(--surface-2);
	}

	.diag-item > :global(svg) {
		flex: none;
		margin-top: 4px;
	}

	.diag-item :global(.diag-copy) {
		flex: none;
		opacity: 0;
	}

	.diag-item:hover :global(.diag-copy),
	.diag-item :global(.diag-copy:focus-visible) {
		opacity: 1;
	}

	.diag-item :global(.ic-error) {
		color: var(--danger);
	}

	.diag-item :global(.ic-warning) {
		color: var(--warning);
	}

	.diag-msg {
		flex: 1;
		min-width: 0;
		padding-top: 2px;
		word-break: break-word;
		user-select: text;
		cursor: text;
	}

	.diag-loc {
		flex: none;
		padding: 2px 4px;
		border: none;
		border-radius: var(--radius-sm);
		background: none;
		color: var(--text-subtle);
		font-family: var(--font-mono);
		font-size: var(--fs-xs);
	}

	.diag-loc:hover {
		color: var(--accent);
		text-decoration: underline;
	}
</style>
