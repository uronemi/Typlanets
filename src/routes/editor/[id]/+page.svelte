<script lang="ts">
	import { t } from '#lib/ui/i18n.svelte.ts';
	import { onMount, tick, untrack } from 'svelte';
	import { beforeNavigate, goto } from '$app/navigation';
	import { Code, Copy, Download, Ellipsis, Eye, FileText, FileUp, Files, LayoutList, House, Presentation, Search } from '@lucide/svelte';
	import Editor from '#lib/components/Editor.svelte';
	import Button from '#lib/ui/Button.svelte';
	import Modal from '#lib/ui/Modal.svelte';
	import Menu, { type MenuItem } from '#lib/ui/Menu.svelte';
	import SegmentedControl from '#lib/ui/SegmentedControl.svelte';
	import Spinner from '#lib/ui/Spinner.svelte';
	import { toast } from '#lib/ui/toast.svelte.ts';
	import { compilePdf, compilePreview, compileSvg, resetTypst, type Diagnostic } from '#lib/compiler.ts';
	import { refreshRemote } from '#lib/remoteCache.ts';
	import { session as auth } from '#lib/client/session.svelte.ts';
	import { sync as cloud } from '#lib/client/sync.svelte.ts';
	import { projectRepo } from '#lib/storage/index.ts';
	import { projectStamp } from '#lib/storage/indexedDbRepo.ts';
	import { ProjectSession } from '#lib/editor/projectSession.svelte.ts';
	import { GitHubSync } from '#lib/editor/githubSync.svelte.ts';
	import { extractPagesFromTypstSvg } from '#lib/editor/svgPages.ts';
	import EditorHeader from '#lib/editor/EditorHeader.svelte';
	import FileTree from '#lib/editor/FileTree.svelte';
	import SlideCardList from '#lib/editor/SlideCardList.svelte';
	import ProjectSearch from '#lib/editor/ProjectSearch.svelte';
	import type { FileScope } from '#lib/editor/projectSession.svelte.ts';
	import PreviewPane from '#lib/editor/PreviewPane.svelte';
	import FontManager from '#lib/components/FontManager.svelte';
	import PublishDialog from '#lib/components/PublishDialog.svelte';
	import PushConflictDialog from '#lib/components/PushConflictDialog.svelte';
	import GitHubLinkDialog from '#lib/components/GitHubLinkDialog.svelte';
	import { basename } from '#lib/paths.ts';
	import { downloadBlob } from '#lib/client/download.ts';
	import { isImagePath } from '#lib/fileTypes.ts';

	let { data }: { data: { id: string } } = $props();

	const project = new ProjectSession();
	const sync = new GitHubSync(project);
	project.onPushableChange = () => sync.notifyChange();

	/* ---------------- 表示状態 ---------------- */

	const SPLIT_KEY = 'typlanets-editor-split';
	const SIDEBAR_KEY = 'typlanets-editor-sidebar';

	let sidebarOpen = $state(true);
	let split = $state(0.5); // コード側の比率
	let mobileView = $state<'code' | 'preview'>('code');
	let isNarrow = $state(false);
	let workspace = $state<HTMLDivElement>();
	let codeEditor = $state<{ jumpTo: (line: number, col?: number, length?: number) => void }>();
	let sidebarTab = $state<'files' | 'search'>('files');
	let searchPanel = $state<{ focus: () => void }>();

	let svg = $state('');
	let error = $state('');
	let diagnostics = $state<Diagnostic[]>([]);
	let compiling = $state(false);
	// プロジェクト・プリロード・共通テンプレートのどこかが URL を参照しているか
	let usesUrls = $state(false);
	let fontVersion = $state(0);
	// 別タブで共通テンプレートが編集された場合に備え、タブに戻ったら再コンパイルする
	let refreshVersion = $state(0);
	// プレビューに表示しているページ（0 始まり）。カードとは 1 対 1 とは限らない
	let slideIndex = $state(0);
	// 各スライドカードの開始ページ（0 始まり）。表紙やはみ出しでページがずれても対応がとれる
	let slideStarts = $state<number[]>([]);

	let exportingPdf = $state(false);
	let publishOpen = $state(false);
	let fontsOpen = $state(false);
	let fontsChanged = false;
	let linkDialogOpen = $state(false);
	let githubOpen = $state(false);
	let leaveAfterPush = $state(false);

	const p = $derived(project.project);
	const activeFile = $derived(project.activeFile);
	const isText = $derived(activeFile?.kind === 'text');
	// カード表示はスライドの本体（エントリファイル）だけ。テンプレートなどは通常のコードとして編集する
	const isEntry = $derived(project.active.scope === 'files' && project.active.path === project.entryFile);
	const showCards = $derived(project.mode === 'slide' && isText && isEntry && project.slideView === 'cards');
	const editorDiagnostics = $derived(
		diagnostics.filter((d) => (d.path ? d.path === project.active.path : project.active.path === project.entryFile))
	);
	const slidePages = $derived(project.mode === 'slide' && svg ? splitPages(svg) : []);
	// 各カードが何ページ分になっているか（はみ出して自動で増えたページを含む）
	const slidePageSpans = $derived(
		slideStarts.map((start, i) => (i + 1 < slideStarts.length ? slideStarts[i + 1] : slidePages.length) - start)
	);

	function refetchUrls() {
		refreshRemote();
		refreshVersion += 1;
	}

	function splitPages(raw: string): string[] {
		try {
			return extractPagesFromTypstSvg(raw);
		} catch {
			return [];
		}
	}

	/* ---------------- 読み込み ---------------- */

	onMount(() => {
		try {
			sidebarOpen = localStorage.getItem(SIDEBAR_KEY) !== '0';
			const s = Number(localStorage.getItem(SPLIT_KEY));
			if (s > 0.15 && s < 0.85) split = s;
		} catch {}

		const mq = window.matchMedia('(max-width: 900px)');
		isNarrow = mq.matches;
		if (isNarrow) sidebarOpen = false;
		const onMq = (e: MediaQueryListEvent) => {
			isNarrow = e.matches;
			if (isNarrow) sidebarOpen = false;
		};
		mq.addEventListener('change', onMq);

		cloud.start();
		let destroyed = false;
		let release = () => {};

		(async () => {
			await pullBeforeOpen();
			if (destroyed) return;
			release = cloud.hold(data.id);
			await project.load(data.id);
			if (project.notFound) return;
			project.refreshGlobalPreloadPaths();
			try {
				await auth.load();
				await sync.load(data.id);
			} catch {
				// オフラインなどで GitHub 連携の状態が取れなくても、編集は続けられるようにする
			}
		})();

		const onBeforeUnload = (e: BeforeUnloadEvent) => {
			if (project.saveStatus === 'dirty' || project.saveStatus === 'saving') {
				project.flush();
				e.preventDefault();
			}
		};
		const onVisibility = () => {
			if (document.visibilityState === 'hidden') project.flush();
			else {
				refreshVersion += 1;
				project.refreshGlobalPreloadPaths();
				pullOnReturn();
			}
		};
		window.addEventListener('beforeunload', onBeforeUnload);
		document.addEventListener('visibilitychange', onVisibility);
		return () => {
			destroyed = true;
			release();
			mq.removeEventListener('change', onMq);
			window.removeEventListener('beforeunload', onBeforeUnload);
			document.removeEventListener('visibilitychange', onVisibility);
			project.flush();
		};
	});

	/* ---------------- 端末間の同期 ---------------- */

	const OPEN_SYNC_TIMEOUT_MS = 3000;

	/** 開く前に他の端末の変更を取り込む。通信が遅い・オフラインの場合は手元の内容で開く */
	async function pullBeforeOpen() {
		const options: { allow?: string } = { allow: data.id };
		const pulled = cloud.run(options);
		// この端末にないプロジェクトは、取得し終わるまで待つ
		if (!(await projectRepo.getProject(data.id))) return pulled;
		await Promise.race([pulled, new Promise((resolve) => setTimeout(resolve, OPEN_SYNC_TIMEOUT_MS))]);
		options.allow = undefined; // 開いたあとに、遅れて届いた版で差し替えない
	}

	/** タブに戻ったとき、未保存の編集がなければ新しい版を取り込んで読み直す */
	async function pullOnReturn() {
		if (project.saveStatus !== 'saved') return;
		const stamp = async () => {
			const saved = await projectRepo.getProject(data.id);
			return saved ? projectStamp(saved) : 0;
		};
		const before = await stamp();
		await cloud.run({ allow: data.id });
		if (project.saveStatus !== 'saved' || (await stamp()) === before) return;
		await project.reload();
		if (!project.notFound) await sync.load(data.id).catch(() => {});
	}

	// 同期で共通テンプレートが変わった場合は、補完とプレビューに反映する
	$effect(() => {
		if (!cloud.dataVersion) return;
		untrack(() => {
			refreshVersion += 1;
			project.refreshGlobalPreloadPaths();
		});
	});

	// アプリ内の遷移では保存を確定させる
	beforeNavigate(() => {
		project.flush();
	});

	/* ---------------- コンパイル ---------------- */

	$effect(() => {
		if (!project.project) return;
		const input = project.compileInput(); // 依存: project / source / mode / aspect
		void fontVersion;
		void refreshVersion;
		compiling = true;
		const timer = setTimeout(async () => {
			const result = await compilePreview(input);
			if (!result) return; // より新しい要求がある
			compiling = false;
			diagnostics = result.diagnostics;
			usesUrls = result.usesUrls ?? usesUrls;
			if (result.ok) {
				svg = result.svg;
				slideStarts = result.slideStarts ?? [];
				error = '';
			} else {
				error = result.error;
			}
		}, 250);
		return () => clearTimeout(timer);
	});

	/** カード番号 → 開始ページ */
	function startPageOf(cardIdx: number): number {
		return slideStarts[cardIdx] ?? cardIdx;
	}

	/** ページ → そのページを含むカード番号（最初のカードより前のページなら -1） */
	function cardOfPage(page: number): number {
		if (slideStarts.length === 0) return page;
		let found = -1;
		slideStarts.forEach((start, i) => {
			if (start <= page) found = i;
		});
		return found;
	}

	// カードを選んだら、そのスライドの先頭ページをプレビューに表示する。
	// すでにそのカードのページ（はみ出した続きのページを含む）を表示中なら動かさない。
	$effect(() => {
		const id = project.selectedCardId;
		void slideStarts;
		if (!id || !showCards) return;
		const idx = project.slideIndexOf(id);
		if (idx < 0) return;
		untrack(() => {
			const current = cardOfPage(slideIndex);
			if (current === idx || (idx === 0 && current === -1)) return;
			slideIndex = startPageOf(idx);
		});
	});

	function changeSlideIndex(page: number) {
		slideIndex = Math.max(0, page);
		if (showCards) {
			const idx = cardOfPage(slideIndex);
			const card = project.deck.cards.filter((c) => c.kind === 'slide')[Math.max(0, idx)];
			if (card) project.selectedCardId = card.id;
		}
	}

	/* ---------------- 操作 ---------------- */

	async function exportPdf() {
		if (!p || exportingPdf) return;
		exportingPdf = true;
		try {
			await project.flush();
			const res = await compilePdf(project.compileInput());
			if (!res.ok) {
				toast.error(t`PDF を生成できませんでした。\n${res.error}`);
				return;
			}
			const safeName = (p.name || 'document').replace(/[\\/:*?"<>|]/g, '_');
			downloadBlob(new Blob([new Uint8Array(res.pdf)], { type: 'application/pdf' }), `${safeName}.pdf`);
		} finally {
			exportingPdf = false;
		}
	}

	async function compileSvgPages(): Promise<string[]> {
		await project.flush();
		const result = await compileSvg(project.compileInput());
		if (!result.ok) {
			throw new Error(t('コンパイルエラーを直してから公開してください。'));
		}
		return extractPagesFromTypstSvg(result.svg);
	}

	async function compilePdfBytes(): Promise<Uint8Array> {
		const res = await compilePdf(project.compileInput());
		if (!res.ok) throw new Error(res.error || t('PDF の生成に失敗しました。'));
		return res.pdf;
	}

	async function push(force = false) {
		const result = await sync.push({ force });
		if (result.ok) {
			if (leaveAfterPush) {
				leaveAfterPush = false;
				await goto('/');
				return;
			}
			toast.success(
				result.noChanges ? 'リモートと差分はありませんでした。' : t('GitHub に Push しました。'),
				result.commitUrl ? { action: { label: t('コミットを見る'), href: result.commitUrl } } : undefined
			);
		} else if (!sync.conflict && sync.error) {
			leaveAfterPush = false;
			githubOpen = true;
		}
	}

	async function handleHome(e: MouseEvent) {
		await project.flush();
		if (!sync.link || !sync.autoPush || !sync.hasLocalChanges || !auth.state.connected) return;
		e.preventDefault();
		if (sync.pushing) return;
		leaveAfterPush = true;
		toast.info(t('変更を GitHub に Push しています…'));
		await push();
	}

	/** ファイルを開いて指定位置へ移動する（診断・検索結果から） */
	async function openAt(scope: FileScope, path: string, line: number, col: number, length = 0) {
		if (!project.exists(scope, path)) return;
		project.open({ scope, path });
		if (project.mode === 'slide') project.setSlideView('code');
		if (isNarrow) {
			mobileView = 'code';
			sidebarOpen = false;
		}
		await tick();
		codeEditor?.jumpTo(line, col, length);
	}

	function onDiagnosticClick(d: Diagnostic) {
		const path = d.path ?? project.entryFile;
		const scope = project.exists('files', path) ? 'files' : project.exists('preload', path) ? 'preload' : null;
		if (scope) openAt(scope, path, d.startLine, d.startCol);
	}

	async function openSearch() {
		sidebarOpen = true;
		sidebarTab = 'search';
		await tick();
		searchPanel?.focus();
	}

	async function closeFonts() {
		fontsOpen = false;
		if (fontsChanged) {
			fontsChanged = false;
			await resetTypst();
			fontVersion += 1;
		}
	}

	function toggleSidebar() {
		sidebarOpen = !sidebarOpen;
		try {
			localStorage.setItem(SIDEBAR_KEY, sidebarOpen ? '1' : '0');
		} catch {}
	}

	async function replaceFromFile() {
		const input = document.createElement('input');
		input.type = 'file';
		input.accept = '.typ,.txt,.md,.bib,.yml,.yaml,.json,.csv,.toml';
		input.onchange = async () => {
			const file = input.files?.[0];
			if (!file) return;
			project.replaceActiveContent(await file.text());
			toast.success(t`「${file.name}」の内容で置き換えました。`);
		};
		input.click();
	}

	function downloadActive() {
		const f = activeFile;
		if (!f) return;
		if (f.kind === 'text') {
			downloadBlob(new Blob([project.source], { type: 'text/plain;charset=utf-8' }), basename(f.path));
		} else {
			downloadBlob(new Blob([new Uint8Array(f.content)], { type: f.mimeType }), basename(f.path));
		}
	}

	// 狭い画面ではヘッダーのモード切替を出さないので、ここから切り替える
	const modeItems = $derived<MenuItem[]>(
		!isNarrow
			? []
			: project.mode === 'pdf'
				? [{ label: t('スライドに切り替え'), icon: Presentation, onSelect: () => project.setMode('slide') }]
				: [{ label: t('ドキュメントに切り替え'), icon: FileText, onSelect: () => project.setMode('pdf') }]
	);

	const fileMenu = $derived<MenuItem[]>([
		...modeItems,
		...(isText
			? [
					{ label: t('ファイルから読み込んで置き換え'), icon: FileUp, onSelect: replaceFromFile },
					{ label: t('ダウンロード'), icon: Download, onSelect: downloadActive }
				]
			: [{ label: t('ダウンロード'), icon: Download, onSelect: downloadActive }])
	]);

	// 狭い画面でファイルを選んだら、重なっているサイドバーを閉じる
	$effect(() => {
		activeFile?.path;
		untrack(() => {
			if (isNarrow) sidebarOpen = false;
		});
	});

	/* ---------------- バイナリプレビュー ---------------- */

	let binaryUrl = $state('');
	$effect(() => {
		const f = activeFile;
		if (!f || f.kind !== 'binary' || !isImagePath(f.path)) {
			binaryUrl = '';
			return;
		}
		const url = URL.createObjectURL(new Blob([new Uint8Array(f.content)], { type: f.mimeType }));
		binaryUrl = url;
		return () => URL.revokeObjectURL(url);
	});

	function formatBytes(bytes: number): string {
		if (bytes < 1024) return `${bytes} B`;
		if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
		return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
	}

	async function copySnippet(text: string) {
		try {
			await navigator.clipboard.writeText(text);
			toast.success(t('コードをコピーしました。'));
		} catch {
			toast.error(t('コピーできませんでした。'));
		}
	}

	/* ---------------- 分割バー ---------------- */

	function startResize(e: PointerEvent) {
		const el = workspace;
		if (!el) return;
		const handle = e.currentTarget as HTMLElement;
		handle.setPointerCapture(e.pointerId);
		const sidebarWidth = sidebarOpen ? 240 : 0;
		const rect = el.getBoundingClientRect();
		const onMove = (ev: PointerEvent) => {
			const usable = rect.width - sidebarWidth;
			const ratio = (ev.clientX - rect.left - sidebarWidth) / usable;
			split = Math.min(0.8, Math.max(0.2, ratio));
		};
		const onUp = () => {
			handle.removeEventListener('pointermove', onMove);
			handle.removeEventListener('pointerup', onUp);
			try {
				localStorage.setItem(SPLIT_KEY, String(split));
			} catch {}
		};
		handle.addEventListener('pointermove', onMove);
		handle.addEventListener('pointerup', onUp);
	}

	function onSplitKey(e: KeyboardEvent) {
		if (e.key === 'ArrowLeft') split = Math.max(0.2, split - 0.05);
		else if (e.key === 'ArrowRight') split = Math.min(0.8, split + 0.05);
		else return;
		e.preventDefault();
	}

	/* ---------------- ショートカット ---------------- */

	function onKeydown(e: KeyboardEvent) {
		const mod = e.metaKey || e.ctrlKey;
		if (!mod || document.querySelector('dialog[open]')) return;
		const key = e.key.toLowerCase();
		if (key === 's' && !e.shiftKey) {
			e.preventDefault();
			project.flush();
		} else if (key === 'e' && e.shiftKey) {
			e.preventDefault();
			exportPdf();
		} else if (key === 'b' && !e.shiftKey) {
			e.preventDefault();
			toggleSidebar();
		} else if (key === 'f' && e.shiftKey) {
			e.preventDefault();
			openSearch();
		}
	}
</script>

<svelte:window onkeydown={onKeydown} />
<svelte:head><title>{p ? `${p.name} - Typlanets` : 'Typlanets'}</title></svelte:head>

{#if project.notFound}
	<div class="center-state">
		<h1>{t('プロジェクトが見つかりません')}</h1>
		<p class="muted">{t('削除されたか、このブラウザには保存されていない可能性があります。')}</p>
		<Button variant="primary" href="/" icon={House}>{t('プロジェクト一覧へ')}</Button>
	</div>
{:else if !p}
	<div class="center-state"><Spinner size={20} label={t('読み込み中')} /></div>
{:else}
	<div class="editor-app">
		<EditorHeader
			session={project}
			{sync}
			{sidebarOpen}
			{exportingPdf}
			bind:githubOpen
			onHome={handleHome}
			onToggleSidebar={toggleSidebar}
			onExportPdf={exportPdf}
			onShare={() => (publishOpen = true)}
			onFonts={() => (fontsOpen = true)}
			onRefreshRemote={usesUrls ? refetchUrls : null}
			onPush={() => push()}
			onOpenLinkSettings={() => {
				githubOpen = false;
				linkDialogOpen = true;
			}}
		/>

		<div
			class="workspace"
			class:narrow={isNarrow}
			bind:this={workspace}
			style:--split={split}
			style:--sidebar={sidebarOpen && !isNarrow ? '240px' : '0px'}
		>
			{#if sidebarOpen}
				{#if isNarrow}
					<button type="button" class="scrim" aria-label={t('サイドバーを閉じる')} onclick={toggleSidebar}></button>
				{/if}
				<aside class="sidebar" class:drawer={isNarrow}>
					<div class="sidebar-tabs" role="tablist" aria-label={t('サイドバー')}>
						<button type="button" role="tab" class="sidebar-tab" aria-selected={sidebarTab === 'files'} onclick={() => (sidebarTab = 'files')}>
							<Files size={14} aria-hidden={true} />{t('ファイル')}
						</button>
						<button
							type="button"
							role="tab"
							class="sidebar-tab"
							aria-selected={sidebarTab === 'search'}
							title={t('プロジェクト内を検索（Ctrl+Shift+F）')}
							onclick={openSearch}
						>
							<Search size={14} aria-hidden={true} />{t('検索')}
						</button>
					</div>
					<div class="sidebar-body">
						{#if sidebarTab === 'files'}
							<FileTree session={project} />
						{:else}
							<ProjectSearch bind:this={searchPanel} session={project} onOpen={openAt} />
						{/if}
					</div>
				</aside>
			{/if}

			<section class="code-pane" class:hidden={isNarrow && mobileView !== 'code'} aria-label={t('エディタ')}>
				<div class="file-bar">
					<span class="file-path" title={project.active.path}>
						{#if project.active.scope === 'preload'}<span class="scope">{t('プリロード')}</span>{/if}
						{#each project.active.path.split('/') as seg, i (i)}
							{#if i > 0}<span class="sep">/</span>{/if}<span class:last={i === project.active.path.split('/').length - 1}>{seg}</span>
						{/each}
					</span>
					{#if project.mode === 'slide' && isText && isEntry}
						<SegmentedControl
							label={t('スライドの編集方法')}
							size="sm"
							value={project.slideView}
							onChange={(v) => project.setSlideView(v)}
							options={[
								{ value: 'cards', label: t('カード'), icon: LayoutList },
								{ value: 'code', label: t('コード'), icon: Code }
							]}
						/>
					{/if}
					<Menu items={fileMenu} label={t('ファイルの操作')}>
						{#snippet trigger(props)}
							<button type="button" class="file-menu" {...props}><Ellipsis size={15} aria-hidden={true} /></button>
						{/snippet}
					</Menu>
				</div>

				<div class="code-body">
					{#if activeFile?.kind === 'binary'}
						<div class="binary">
							{#if binaryUrl}
								<div class="binary-preview"><img src={binaryUrl} alt={activeFile.path} /></div>
							{/if}
							<dl class="binary-meta">
								<dt>{t('種類')}</dt>
								<dd>{activeFile.mimeType}</dd>
								<dt>{t('サイズ')}</dt>
								<dd>{formatBytes(activeFile.content.byteLength)}</dd>
							</dl>
							{#if isImagePath(activeFile.path)}
								{@const snippet = `#image("${activeFile.path}")`}
								<div class="snippet">
									<span class="field-label">{t('ドキュメントに挿入するには')}</span>
									<div class="snippet-row">
										<code>{snippet}</code>
										<Button size="sm" icon={Copy} onclick={() => copySnippet(snippet)}>{t('コピー')}</Button>
									</div>
								</div>
							{/if}
						</div>
					{:else if showCards}
						<SlideCardList session={project} pageSpans={slidePageSpans} />
					{:else if activeFile}
						<Editor
							bind:this={codeEditor}
							value={project.source}
							completion={() => project.completionData()}
							onchange={(v) => project.setSource(v)}
							diagnostics={editorDiagnostics}
							label={t`${project.active.path} のソースコード`}
						/>
					{/if}
				</div>
			</section>

			{#if !isNarrow}
				<!-- WAI-ARIA の Window Splitter パターン（フォーカス可能な separator を矢印キーで動かす） -->
				<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
				<div
					class="splitter"
					role="separator"
					aria-orientation="vertical"
					aria-label={t('エディタとプレビューの幅')}
					aria-valuenow={Math.round(split * 100)}
					aria-valuemin={20}
					aria-valuemax={80}
					tabindex="0"
					onpointerdown={startResize}
					onkeydown={onSplitKey}
				></div>
			{/if}

			<section class="preview-pane" class:hidden={isNarrow && mobileView !== 'preview'} aria-label={t('プレビュー')}>
				<PreviewPane
					{svg}
					{error}
					{diagnostics}
					{compiling}
					mode={project.mode}
					{slidePages}
					{slideIndex}
					aspect={project.slideAspect}
					onSlideIndexChange={changeSlideIndex}
					onAspectChange={(a) => project.setSlideAspect(a)}
					{onDiagnosticClick}
				/>
			</section>
		</div>

		{#if isNarrow}
			<nav class="mobile-tabs" aria-label={t('表示切り替え')}>
				<button type="button" class:active={mobileView === 'code'} onclick={() => (mobileView = 'code')}>
					<Code size={16} aria-hidden={true} /> {t('コード')}
				</button>
				<button type="button" class:active={mobileView === 'preview'} onclick={() => (mobileView = 'preview')}>
					<Eye size={16} aria-hidden={true} /> {t('プレビュー')}
					{#if diagnostics.some((d) => d.severity === 'error')}<span class="err-dot" aria-label={t('エラーあり')}></span>{/if}
				</button>
			</nav>
		{/if}
	</div>

	<Modal open={fontsOpen} title={t('フォント')} size="lg" onClose={closeFonts}>
		<FontManager onFontsChanged={() => (fontsChanged = true)} />
		{#snippet footer()}
			<Button variant="primary" onclick={closeFonts}>{t('完了')}</Button>
		{/snippet}
	</Modal>

	<PublishDialog
		open={publishOpen}
		defaultTitle={p.name}
		defaultMode={project.mode}
		existing={p.publishedArtifact}
		{compileSvgPages}
		{compilePdfBytes}
		onPublished={(r) => project.setPublished(r)}
		onClose={() => (publishOpen = false)}
	/>

	<PushConflictDialog
		conflict={sync.conflict}
		pushing={sync.pushing}
		leaveLabel={leaveAfterPush ? t('Push せずに一覧へ戻る') : undefined}
		onForce={() => push(true)}
		onLeave={() => {
			sync.dismissConflict();
			leaveAfterPush = false;
			goto('/');
		}}
		onClose={() => {
			sync.dismissConflict();
			leaveAfterPush = false;
		}}
	/>

	{#if auth.state.authenticated}
		<GitHubLinkDialog
			open={linkDialogOpen}
			projectId={p.id}
			projectName={p.name}
			existingLink={sync.link}
			defaultAutoPush={auth.state.defaultAutoPush}
			onClose={() => (linkDialogOpen = false)}
			onSaved={(link, message) => {
				sync.setLink(link);
				linkDialogOpen = false;
				toast.success(message);
			}}
			onUnlinked={(_, message) => {
				sync.setLink(null);
				linkDialogOpen = false;
				toast.success(message);
			}}
		/>
	{/if}
{/if}

<style>
	.center-state {
		height: 100%;
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		gap: 12px;
		padding: 24px;
		text-align: center;
	}

	.center-state h1 {
		font-size: var(--fs-xl);
	}

	.editor-app {
		height: 100dvh;
		display: flex;
		flex-direction: column;
	}

	.workspace {
		position: relative;
		flex: 1;
		min-height: 0;
		display: grid;
		grid-template-columns: var(--sidebar) calc((100% - var(--sidebar)) * var(--split)) 5px 1fr;
	}

	.workspace.narrow {
		grid-template-columns: 1fr;
	}

	/* サイドバーを閉じると要素自体がなくなるので、列を指定して左に詰まらないようにする */
	.workspace:not(.narrow) > .code-pane {
		grid-column: 2;
	}

	.workspace:not(.narrow) > .splitter {
		grid-column: 3;
	}

	.workspace:not(.narrow) > .preview-pane {
		grid-column: 4;
	}

	.sidebar {
		display: flex;
		flex-direction: column;
		min-width: 0;
		min-height: 0;
		border-right: 1px solid var(--border);
		overflow: hidden;
		background: var(--surface-2);
	}

	.sidebar-tabs {
		display: flex;
		gap: 2px;
		padding: 6px 6px 0;
		flex: none;
		border-bottom: 1px solid var(--border);
	}

	.sidebar-tab {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		height: 28px;
		padding: 0 10px;
		border: none;
		border-bottom: 2px solid transparent;
		background: none;
		color: var(--text-muted);
		font-size: var(--fs-sm);
	}

	.sidebar-tab:hover {
		color: var(--text);
	}

	.sidebar-tab[aria-selected='true'] {
		color: var(--text);
		border-bottom-color: var(--accent);
	}

	.sidebar-body {
		flex: 1;
		min-height: 0;
	}

	.sidebar.drawer {
		position: absolute;
		z-index: 30;
		top: 0;
		bottom: 0;
		left: 0;
		width: min(300px, 85vw);
		box-shadow: var(--shadow-pop);
	}

	.scrim {
		position: absolute;
		z-index: 20;
		inset: 0;
		border: none;
		background: var(--overlay);
	}

	.code-pane,
	.preview-pane {
		min-width: 0;
		min-height: 0;
		display: flex;
		flex-direction: column;
	}

	.hidden {
		display: none;
	}

	.file-bar {
		display: flex;
		align-items: center;
		gap: 8px;
		height: 40px;
		padding: 0 6px 0 12px;
		border-bottom: 1px solid var(--border);
		background: var(--surface);
		flex: none;
	}

	.file-path {
		flex: 1;
		min-width: 0;
		display: flex;
		align-items: center;
		gap: 4px;
		overflow: hidden;
		white-space: nowrap;
		color: var(--text-muted);
		font-size: var(--fs-sm);
	}

	.file-path .last {
		color: var(--text);
		font-weight: 500;
	}

	.sep {
		color: var(--text-subtle);
	}

	.scope {
		margin-right: 4px;
		padding: 0 6px;
		border-radius: var(--radius-sm);
		background: var(--warning-soft);
		color: var(--warning);
		font-size: var(--fs-xs);
		line-height: 18px;
	}

	.file-menu {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 28px;
		height: 28px;
		padding: 0;
		border: none;
		border-radius: var(--radius-sm);
		background: none;
		color: var(--text-muted);
	}

	.file-menu:hover {
		background: var(--surface-2);
		color: var(--text);
	}

	.code-body {
		flex: 1;
		min-height: 0;
		background: var(--surface);
	}

	.splitter {
		position: relative;
		cursor: col-resize;
		background: var(--border);
		background-clip: content-box;
		padding: 0 2px;
		touch-action: none;
	}

	.splitter:hover,
	.splitter:focus-visible {
		background: var(--accent);
		background-clip: content-box;
		padding: 0 1px;
		box-shadow: none;
	}

	.binary {
		height: 100%;
		overflow: auto;
		padding: 20px;
		display: flex;
		flex-direction: column;
		gap: 16px;
	}

	.binary-preview {
		display: flex;
		justify-content: center;
		padding: 16px;
		border: 1px solid var(--border);
		border-radius: var(--radius);
		background:
			repeating-conic-gradient(var(--surface-2) 0% 25%, var(--surface) 0% 50%) 50% / 16px 16px;
	}

	.binary-preview img {
		max-width: 100%;
		max-height: 50vh;
		object-fit: contain;
	}

	.binary-meta {
		display: grid;
		grid-template-columns: max-content 1fr;
		gap: 4px 16px;
		margin: 0;
		font-size: var(--fs-sm);
	}

	.binary-meta dt {
		color: var(--text-muted);
	}

	.binary-meta dd {
		margin: 0;
	}

	.snippet {
		display: flex;
		flex-direction: column;
		gap: 6px;
	}

	.snippet-row {
		display: flex;
		align-items: center;
		gap: 8px;
	}

	.snippet-row code {
		flex: 1;
		padding: 6px 10px;
		border: 1px solid var(--border);
		border-radius: var(--radius);
		background: var(--surface-2);
	}

	.mobile-tabs {
		display: flex;
		flex: none;
		border-top: 1px solid var(--border);
		background: var(--surface);
		padding-bottom: env(safe-area-inset-bottom);
	}

	.mobile-tabs button {
		flex: 1;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: 6px;
		height: 48px;
		border: none;
		background: none;
		color: var(--text-muted);
		font-weight: 500;
	}

	.mobile-tabs button.active {
		color: var(--accent);
		box-shadow: inset 0 2px 0 var(--accent);
	}

	.err-dot {
		width: 7px;
		height: 7px;
		border-radius: 50%;
		background: var(--danger);
	}
</style>
