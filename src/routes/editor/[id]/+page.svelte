<script lang="ts">
	import { t } from '#lib/ui/i18n.svelte.ts';
	import { onMount, tick, untrack } from 'svelte';
	import { beforeNavigate, goto } from '$app/navigation';
	import { invoke } from '@tauri-apps/api/core';
	import { listen } from '@tauri-apps/api/event';
	import { getCurrentWindow } from '@tauri-apps/api/window';
	import { createIdeClient, type IdeDefinition } from '#lib/editor/ide.ts';
	import { Code, Copy, Download, Ellipsis, Eye, FileText, FileUp, Files, LayoutList, House, Presentation, Search, GitBranch } from '@lucide/svelte';
	import Editor from '#lib/components/Editor.svelte';
	import Button from '#lib/ui/Button.svelte';
	import Modal from '#lib/ui/Modal.svelte';
	import Menu, { type MenuItem } from '#lib/ui/Menu.svelte';
	import SegmentedControl from '#lib/ui/SegmentedControl.svelte';
	import Spinner from '#lib/ui/Spinner.svelte';
	import { toast } from '#lib/ui/toast.svelte.ts';
	import { compilePdf, compilePreview, type Diagnostic } from '#lib/compiler.ts';
	import { refreshRemote } from '#lib/remoteCache.ts';
	import { ProjectSession } from '#lib/editor/projectSession.svelte.ts';
	import EditorHeader from '#lib/editor/EditorHeader.svelte';
	import FileTree from '#lib/editor/FileTree.svelte';
	import SlideCardList from '#lib/editor/SlideCardList.svelte';
	import ProjectSearch from '#lib/editor/ProjectSearch.svelte';
	import GitPanel from '#lib/editor/GitPanel.svelte';
	import type { FileScope } from '#lib/editor/projectSession.svelte.ts';
	import PreviewPane from '#lib/editor/PreviewPane.svelte';
	import { basename } from '#lib/paths.ts';
	import { relativePath } from '#lib/editor/completion.ts';
	import { buildOutline } from '#lib/slideOutline.ts';
	import { getCardTitle } from '#lib/slideParser.ts';
	import { downloadBlob, pickSavePath, writeAbsolute } from '#lib/client/download.ts';
	import { buildSlideHtml } from '#lib/client/slideHtml.ts';
	import { isImagePath } from '#lib/fileTypes.ts';

	let { data }: { data: { id: string } } = $props();

	const project = new ProjectSession();

	/* ---------------- 表示状態 ---------------- */

	const SPLIT_KEY = 'typlanets-editor-split';
	const SIDEBAR_KEY = 'typlanets-editor-sidebar';

	let sidebarOpen = $state(true);
	let split = $state(0.5); // コード側の比率
	let mobileView = $state<'code' | 'preview'>('code');
	let isNarrow = $state(false);
	let workspace = $state<HTMLDivElement>();
	let codeEditor = $state<{ jumpTo: (line: number, col?: number, length?: number) => void; cursorOffset: () => number }>();
	let sidebarTab = $state<'files' | 'search' | 'git'>('files');
	let searchPanel = $state<{ focus: () => void }>();

	let pages = $state<string[]>([]);
	let error = $state('');
	let diagnostics = $state<Diagnostic[]>([]);
	let compiling = $state(false);
	// プロジェクト・プリロード・共通テンプレートのどこかが URL を参照しているか
	let usesUrls = $state(false);
	// 別タブで共通テンプレートが編集された場合に備え、タブに戻ったら再コンパイルする
	let refreshVersion = $state(0);
	// プレビューに表示しているページ（0 始まり）。カードとは 1 対 1 とは限らない
	let slideIndex = $state(0);
	// 各スライドカードの開始ページ（0 始まり）。表紙やはみ出しでページがずれても対応がとれる
	let slideStarts = $state<number[]>([]);

	let exportingPdf = $state(false);

	const p = $derived(project.project);
	const activeFile = $derived(project.activeFile);
	const isText = $derived(activeFile?.kind === 'text');
	// カード表示はスライドの本体（エントリファイル）だけ。テンプレートなどは通常のコードとして編集する
	const isEntry = $derived(project.active.scope === 'files' && project.active.path === project.entryFile);
	const showCards = $derived(project.mode === 'slide' && isText && isEntry && project.slideView === 'cards');
	const editorDiagnostics = $derived(
		diagnostics.filter((d) => (d.path ? d.path === project.active.path : project.active.path === project.entryFile))
	);
	const slidePages = $derived(project.mode === 'slide' ? pages : []);
	// 各カードが何ページ分になっているか（はみ出して自動で増えたページを含む）
	const slidePageSpans = $derived(
		slideStarts.map((start, i) => (i + 1 < slideStarts.length ? slideStarts[i + 1] : slidePages.length) - start)
	);

	function refetchUrls() {
		refreshRemote();
		refreshVersion += 1;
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

		let unlisten: (() => void) | null = null;
		let watchedRoot = '';
		let destroyed = false;
		project.load(data.id).then(async () => {
			if (project.notFound) return;
			project.refreshGlobalPreloadPaths();
			// 外部エディタ・git などによる変更を取り込む
			const root = project.project?.root;
			if (!root || destroyed) return;
			watchedRoot = root;
			unlisten = await listen<{ root: string }>('workspace-changed', (e) => {
				if (e.payload.root === root) project.applyExternalChanges();
			});
			if (destroyed) unlisten();
			else await invoke('watch_workspace', { root }).catch(() => {});
		});

		// 発表者ビューからのページ送り・終了
		const offPresent: (() => void)[] = [];
		listen<number>('present:index', (e) => changeSlideIndex(e.payload)).then((u) => (destroyed ? u() : offPresent.push(u)));
		listen('present:closed', () => (presenterOn = false)).then((u) => (destroyed ? u() : offPresent.push(u)));

		// ネイティブメニュー（フォーカス中のウィンドウにだけ届く）
		let unlistenMenu: (() => void) | null = null;
		listen<string>('menu', (e) => {
			if (e.payload === 'export-pdf') exportPdf();
			else if (e.payload === 'toggle-sidebar') toggleSidebar();
			else if (e.payload === 'jump-to-preview') jumpToPreview();
			else if (e.payload === 'new-project') handleHome().then(() => goto('/'));
		}).then((u) => (destroyed ? u() : (unlistenMenu = u)));

		// ウィンドウを閉じる前に保存を確定させる。保存できなければ閉じずに知らせる
		let unlistenClose: (() => void) | null = null;
		getCurrentWindow()
			.onCloseRequested(async (e) => {
				await project.flush().catch(() => {});
				if (project.saveStatus === 'error') {
					e.preventDefault();
					toast.error(t('保存に失敗したため、ウィンドウを閉じませんでした。'));
				}
			})
			.then((u) => (destroyed ? u() : (unlistenClose = u)));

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
			}
		};
		window.addEventListener('beforeunload', onBeforeUnload);
		document.addEventListener('visibilitychange', onVisibility);
		return () => {
			destroyed = true;
			unlisten?.();
			unlistenMenu?.();
			offPresent.forEach((off) => off());
			unlistenClose?.();
			if (watchedRoot) invoke('unwatch_workspace', { root: watchedRoot }).catch(() => {});
			mq.removeEventListener('change', onMq);
			window.removeEventListener('beforeunload', onBeforeUnload);
			document.removeEventListener('visibilitychange', onVisibility);
			project.flush();
		};
	});

	// アプリ内の遷移では保存を確定させる
	beforeNavigate(() => {
		project.flush();
	});

	/* ---------------- PDF の自動書き出し ---------------- */

	// プロジェクトごとの設定（このアプリ内だけで使うので localStorage に置く）
	const autoPdfKey = () => `typlanets-auto-pdf:${data.id}`;
	let autoPdf = $state(false);
	let lastAutoPdfKey = '';
	let autoPdfTimer: ReturnType<typeof setTimeout> | undefined;

	onMount(() => {
		try {
			autoPdf = localStorage.getItem(autoPdfKey()) === '1';
		} catch {}
		return () => clearTimeout(autoPdfTimer);
	});

	function setAutoPdf(on: boolean) {
		autoPdf = on;
		lastAutoPdfKey = '';
		try {
			localStorage.setItem(autoPdfKey(), on ? '1' : '0');
		} catch {}
		toast.success(on ? t('PDF の自動書き出しをオンにしました。') : t('PDF の自動書き出しをオフにしました。'));
	}

	/**
	 * プレビューのコンパイルが成功したら、プロジェクトのフォルダに PDF を書き出す。
	 * 出力した PDF 自体が外部変更として検知されて再コンパイル → 再出力のループにならないよう、
	 * テキストの内容が前回の出力時と変わったときだけ書き出す。
	 */
	function scheduleAutoPdf(input: ReturnType<typeof project.compileInput>) {
		clearTimeout(autoPdfTimer);
		if (!autoPdf || project.mode !== 'pdf' || !input.root) return;
		const key = input.files.map((f) => (f.kind === 'text' ? `${f.path}\0${f.content}` : `${f.path}\0${f.size}`)).join('\u0001') + `\u0002${input.entryFile}`;
		if (key === lastAutoPdfKey) return;
		autoPdfTimer = setTimeout(async () => {
			const name = basename(input.entryFile).replace(/\.typ$/i, '') || 'document';
			const res = await compilePdf(input, `${input.root}/${name}.pdf`);
			if (res.ok) lastAutoPdfKey = key;
			else toast.error(t('PDF の自動書き出しに失敗しました。'));
		}, 1500);
	}

	/* ---------------- コンパイル ---------------- */

	$effect(() => {
		if (!project.project) return;
		const input = project.compileInput(); // 依存: project / source / mode / aspect
		void refreshVersion;
		compiling = true;
		const timer = setTimeout(async () => {
			await project.settle();
			const result = await compilePreview(input);
			if (!result) return; // より新しい要求がある
			compiling = false;
			diagnostics = result.diagnostics;
			usesUrls = result.usesUrls ?? usesUrls;
			if (result.ok) {
				pages = result.pages;
				slideStarts = result.slideStarts ?? [];
				error = '';
				scheduleAutoPdf(input);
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

	/* ---------------- 発表者ビュー ---------------- */

	let presenterOn = $state(false);

	/** アウトライン（カードの見出し＋ページ範囲） */
	const outlineItems = $derived.by(() => {
		const cards = project.deck.cards.filter((c) => c.kind === 'slide');
		const titles = cards.map((c, i) => getCardTitle(c, i, project.deck.dialect));
		return buildOutline(
			titles,
			titles.map((_, i) => startPageOf(i)),
			slidePages.length
		);
	});

	async function startPresenter() {
		if (slidePages.length === 0) return;
		try {
			await invoke('present_start', { pages: slidePages, outline: outlineItems, index: slideIndex });
			presenterOn = true;
		} catch (e) {
			toast.error(String(e));
		}
	}

	// 発表中の編集（コンパイル成功時のページ更新）を発表者・聴衆のウィンドウへ反映する
	$effect(() => {
		if (!presenterOn) return;
		const deck = { pages: slidePages, outline: outlineItems };
		if (deck.pages.length === 0) return;
		untrack(() =>
			invoke('present_set_deck', { session: getCurrentWindow().label, pages: deck.pages, outline: deck.outline, index: slideIndex })
		);
	});

	// ページ送りは Rust を経由して 3 つのウィンドウで揃える（変化がなければ通知されないのでループしない）
	$effect(() => {
		const i = slideIndex;
		if (presenterOn) invoke('present_set_index', { session: getCurrentWindow().label, index: i });
	});

	/* ---------------- 操作 ---------------- */

	/** 現在のスライドを、単独で開ける HTML ファイルとして書き出す */
	async function exportSlideHtml() {
		if (!p || slidePages.length === 0) {
			toast.info(t('書き出せるスライドがありません。'));
			return;
		}
		const safeName = (p.name || 'slides').replace(/[\\/:*?"<>|]/g, '_');
		const outPath = await pickSavePath(`${safeName}.html`, ['html']);
		if (!outPath) return;
		try {
			await writeAbsolute(outPath, new TextEncoder().encode(buildSlideHtml(p.name || 'slides', slidePages)));
			toast.success(t('HTML を書き出しました。'));
		} catch (e) {
			toast.error(String(e));
		}
	}

	async function exportPdf() {
		if (!p || exportingPdf) return;
		exportingPdf = true;
		try {
			await project.flush();
			const safeName = (p.name || 'document').replace(/[\\/:*?"<>|]/g, '_');
			const outPath = await pickSavePath(`${safeName}.pdf`, ['pdf']);
			if (!outPath) return;
			const res = await compilePdf(project.compileInput(), outPath);
			if (!res.ok) {
				toast.error(t`PDF を生成できませんでした。\n${res.error}`);
				return;
			}
			toast.success(t('PDF を保存しました。'));
		} finally {
			exportingPdf = false;
		}
	}

	async function handleHome() {
		await project.flush();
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

	const ide = createIdeClient(
		() => project.compileInput(),
		() => project.active.path
	);

	/** 1 始まりの行・列へ変換する（列は UTF-16 単位で、エディタの位置と一致） */
	function lineColOf(text: string, offset: number): { line: number; col: number } {
		const before = text.slice(0, offset);
		const line = before.split('\n').length;
		return { line, col: offset - (before.lastIndexOf('\n') + 1) + 1 };
	}

	async function jumpToDefinition(target: IdeDefinition) {
		const scope = project.exists('files', target.path) ? 'files' : project.exists('preload', target.path) ? 'preload' : null;
		if (!scope) return;
		const file = project.list(scope).find((f) => f.path === target.path);
		const text = file?.kind === 'text' ? (target.path === project.active.path ? project.source : file.content) : '';
		const { line, col } = target.offset === null ? { line: 1, col: 1 } : lineColOf(text, target.offset);
		await openAt(scope, target.path, line, col);
	}

	const IMAGE_EXT: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp', 'image/svg+xml': 'svg' };

	/** 貼り付けた画像を images/ に保存し、現在のファイルからの相対パスで #image(...) を返す */
	async function pasteImage(file: File): Promise<string | null> {
		const ext = IMAGE_EXT[file.type];
		if (!ext) return null;
		const d = new Date();
		const pad = (n: number) => String(n).padStart(2, '0');
		const stamp = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
		let path = `images/pasted-${stamp}.${ext}`;
		for (let n = 2; project.exists('files', path); n++) path = `images/pasted-${stamp}-${n}.${ext}`;
		const content = new Uint8Array(await file.arrayBuffer());
		await project.addFiles('files', [{ kind: 'binary', path, size: content.length, content, mimeType: file.type, updatedAt: Date.now() }], false);
		return `#image("${relativePath(project.active.path, path)}")`;
	}

	let preview = $state<{ revealPoint: (page: number, y: number) => void }>();

	/** ソースのカーソル位置に対応するプレビュー上の位置へ移動する（ドキュメントモードのみ） */
	async function jumpToPreview() {
		if (project.mode !== 'pdf') return;
		const pos = await ide.jumpFromCursor(codeEditor?.cursorOffset() ?? 0);
		if (pos) preview?.revealPoint(pos.page, pos.y);
		else toast.info(t('この位置に対応するプレビューが見つかりません。'));
	}

	/** プレビューのダブルクリック位置に対応するソースへ移動する */
	async function jumpToSource(page: number, x: number, y: number) {
		const target = await ide.jumpFromClick(page, x, y);
		if (target) await jumpToDefinition(target);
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

	async function downloadActive() {
		const found = activeFile;
		if (!found) return;
		if (found.kind === 'text') {
			await downloadBlob(new Blob([project.source], { type: 'text/plain;charset=utf-8' }), basename(found.path));
		} else {
			const f = await project.withContent(found);
			await downloadBlob(new Blob([new Uint8Array(f.kind === 'binary' ? (f.content ?? []) : [])], { type: found.mimeType }), basename(f.path));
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
		...(project.mode === 'slide'
			? [{ separator: true } as const, { label: t('スタンドアロン HTML として書き出す'), icon: Download, onSelect: exportSlideHtml }]
			: []),
		...(project.mode === 'pdf'
			? [
					{ separator: true } as const,
					{ label: t('PDF を自動で書き出す'), hint: autoPdf ? t('オン') : t('オフ'), icon: FileText, onSelect: () => setAutoPdf(!autoPdf) }
				]
			: []),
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
		let url = '';
		let cancelled = false;
		project.withContent(f).then((loaded) => {
			if (cancelled || loaded.kind !== 'binary' || !loaded.content) return;
			url = URL.createObjectURL(new Blob([new Uint8Array(loaded.content)], { type: f.mimeType }));
			binaryUrl = url;
		});
		return () => {
			cancelled = true;
			if (url) URL.revokeObjectURL(url);
		};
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
		<p class="muted">{t('フォルダが移動・削除されたか、アプリの一覧から外れている可能性があります。')}</p>
		<Button variant="primary" href="/" icon={House}>{t('プロジェクト一覧へ')}</Button>
	</div>
{:else if !p}
	<div class="center-state"><Spinner size={20} label={t('読み込み中')} /></div>
{:else}
	<div class="editor-app">
		<EditorHeader
			session={project}
			{sidebarOpen}
			{exportingPdf}
			onHome={handleHome}
			onToggleSidebar={toggleSidebar}
			onExportPdf={exportPdf}
			onRefreshRemote={usesUrls ? refetchUrls : null}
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
						<button type="button" role="tab" class="sidebar-tab" aria-selected={sidebarTab === 'git'} onclick={() => (sidebarTab = 'git')}>
							<GitBranch size={14} aria-hidden={true} />{t('Git')}
						</button>
					</div>
					<div class="sidebar-body">
						{#if sidebarTab === 'files'}
							<FileTree session={project} />
						{:else if sidebarTab === 'git'}
							<GitPanel session={project} />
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
								<dd>{formatBytes(activeFile.size)}</dd>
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
							{ide}
							onjump={jumpToDefinition}
							onpasteimage={pasteImage}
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
					bind:this={preview}
					onPresenter={startPresenter}
					onPick={jumpToSource}
					{pages}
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
