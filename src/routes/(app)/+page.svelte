<script lang="ts">
	import { onMount, untrack } from 'svelte';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import {
		ArrowDownUp,
		ChevronDown,
		ChevronRight,
		Download,
		Ellipsis,
		FileArchive,
		FileText,
		FileUp,
		Folder,
		FolderInput,
		FolderOpen,
		FolderPlus,
		FolderUp,
		Pencil,
		Plus,
		Presentation,
		Search,
		Settings2,
		Trash2,
		Upload
	} from '@lucide/svelte';
	import Github from '#lib/ui/GitHubIcon.svelte';
	import Button from '#lib/ui/Button.svelte';
	import IconButton from '#lib/ui/IconButton.svelte';
	import Banner from '#lib/ui/Banner.svelte';
	import Modal from '#lib/ui/Modal.svelte';
	import Logo from '#lib/components/Logo.svelte';
	import Menu, { type MenuItem } from '#lib/ui/Menu.svelte';
	import SegmentedControl from '#lib/ui/SegmentedControl.svelte';
	import Spinner from '#lib/ui/Spinner.svelte';
	import { dialogs } from '#lib/ui/dialogs.svelte.ts';
	import { toast } from '#lib/ui/toast.svelte.ts';
	import { projectRepo, type EditorMode, type ProjectFile, type ProjectSummary } from '#lib/storage/index.ts';
	import { buildFontPreamble } from '#lib/fontCatalog.ts';
	import { session } from '#lib/client/session.svelte.ts';
	import { sync } from '#lib/client/sync.svelte.ts';
	import { buildFolderTree, liftOut, normalizeFolderPath, type FolderNode } from '#lib/client/folderPaths.ts';
	import { projectFolders } from '#lib/client/projectFolders.svelte.ts';
	import { preferences } from '#lib/client/preferences.svelte.ts';
	import { fetchAndCreateProjectFromGitHub } from '#lib/client/importGitHubProject.ts';
	import {
		deleteLink,
		fetchLinks,
		pushProject,
		syncStatusLabel,
		type GitHubLinkInfo,
		type PushConflictInfo
	} from '#lib/client/github.ts';
	import { browserFileToProjectFile } from '#lib/preloadFiles.ts';
	import { basename, isInside, normalizeProjectPath, reparent } from '#lib/paths.ts';
	import { buildProjectZip, buildProjectsZip, parseProjectZip, safeFileName } from '#lib/client/projectZip.ts';
	import { downloadBytes } from '#lib/client/download.ts';
	import GitHubLinkDialog from '#lib/components/GitHubLinkDialog.svelte';
	import PushConflictDialog from '#lib/components/PushConflictDialog.svelte';
	import HomeAbout from '#lib/components/HomeAbout.svelte';

	const INTRO_KEY = 'typlanets-intro-dismissed';
	const HAS_PROJECTS_KEY = 'typlanets-has-projects';

	const TITLE = 'Typlanets - ブラウザで使える Typst エディタ';
	const DESCRIPTION =
		'Typlanets は、Typst のドキュメントとスライドをブラウザだけで書けるエディタです。インストールもアカウント登録も不要。日本語フォントに対応し、オフラインでも編集できます。';
	const jsonLd = (origin: string) =>
		JSON.stringify([
			{ '@context': 'https://schema.org', '@type': 'WebSite', name: 'Typlanets', url: `${origin}/`, inLanguage: 'ja' },
			{
				'@context': 'https://schema.org',
				'@type': 'WebApplication',
				name: 'Typlanets',
				url: `${origin}/`,
				description: DESCRIPTION,
				applicationCategory: 'DesignApplication',
				operatingSystem: 'Web',
				inLanguage: 'ja',
				offers: { '@type': 'Offer', price: '0', priceCurrency: 'JPY' }
			}
		]).replace(/</g, '\\u003c');

	let projects = $state<ProjectSummary[]>([]);
	let loading = $state(true);
	let links = $state<Record<string, GitHubLinkInfo>>({});
	let query = $state('');
	let sort = $state<'updated' | 'name'>('updated');
	let introDismissed = $state(true);
	let authError = $state<string | null>(null);

	let createOpen = $state(false);
	let createName = $state('');
	let createMode = $state<EditorMode>('pdf');
	let createFolder = $state('');
	let creating = $state(false);

	let moving = $state<ProjectSummary | null>(null);
	let moveTarget = $state('');
	/** プロジェクトをドラッグ中に重なっているフォルダ（'' はフォルダの外） */
	let dropTarget = $state<string | null>(null);

	let importOpen = $state(false);
	let importUrl = $state('');
	let importing = $state(false);
	let importError = $state<string | null>(null);

	let linkingProject = $state<ProjectSummary | null>(null);
	let pushingId = $state<string | null>(null);
	let conflict = $state<{ project: ProjectSummary; info: PushConflictInfo } | null>(null);

	let fileInput = $state<HTMLInputElement>();
	let folderInput = $state<HTMLInputElement>();
	let zipInput = $state<HTMLInputElement>();

	const visible = $derived.by(() => {
		const q = query.trim().toLowerCase();
		const list = q ? projects.filter((p) => `${p.name}\n${p.projectFolder ?? ''}`.toLowerCase().includes(q)) : [...projects];
		return sort === 'name'
			? list.sort((a, b) => a.name.localeCompare(b.name, 'ja'))
			: list.sort((a, b) => b.updatedAt - a.updatedAt);
	});

	const searching = $derived(query.trim() !== '');
	/** 検索中は、一致するプロジェクトのあるフォルダだけを開いた状態で見せる */
	const folderTree = $derived(buildFolderTree(projectFolders.list, visible));
	const shownFolders = (nodes: FolderNode<ProjectSummary>[]) => (searching ? nodes.filter((n) => n.total > 0) : nodes);
	const ungrouped = $derived(visible.filter((p) => !p.projectFolder));

	const AUTH_ERRORS: Record<string, string> = {
		denied: 'GitHub でのサインインがキャンセルされました。',
		invalid_state: 'サインインの検証に失敗しました。もう一度お試しください。',
		token_exchange_failed: 'GitHub からの認証情報の取得に失敗しました。',
		user_fetch_failed: 'GitHub のユーザー情報を取得できませんでした。',
		failed: 'サインインに失敗しました。'
	};

	async function refresh() {
		const list = (await projectRepo.listProjects()).map((p) => ({
			...p,
			projectFolder: normalizeFolderPath(p.projectFolder)
		}));
		projectFolders.load(list.flatMap((p) => (p.projectFolder ? [p.projectFolder] : [])));
		projects = list;
		// 紹介を出すかどうかを、次回の読み込み前（app.html）に判断できるよう覚えておく
		const has = list.length > 0 || projectFolders.list.length > 0;
		document.documentElement.toggleAttribute('data-has-projects', has);
		try {
			if (has) localStorage.setItem(HAS_PROJECTS_KEY, '1');
			else localStorage.removeItem(HAS_PROJECTS_KEY);
		} catch {}
	}

	// 紹介はプロジェクトが無い人（と、検索エンジン）向け。読み込み中も出して SSR の HTML に含める
	const showAbout = $derived(loading || (projects.length === 0 && projectFolders.list.length === 0));

	async function loadLinks() {
		await session.load();
		if (!session.state.authenticated) return;
		const list = await fetchLinks();
		links = Object.fromEntries(list.map((l) => [l.resourceId, l]));
	}

	onMount(() => {
		try {
			introDismissed = localStorage.getItem(INTRO_KEY) === '1';
		} catch {
			introDismissed = false;
		}
		const code = page.url.searchParams.get('auth_error');
		if (code) {
			authError = AUTH_ERRORS[code] ?? AUTH_ERRORS.failed;
			goto('/', { replaceState: true });
		}
		(async () => {
			try {
				await refresh();
			} finally {
				loading = false;
			}
		})();
		loadLinks();
		preferences.load();
		sync.run({ prompt: true });
	});

	// 同期で他の端末の変更が届いたら読み直す
	$effect(() => {
		if (!sync.dataVersion) return;
		untrack(() => {
			refresh();
			loadLinks();
		});
	});

	function dismissIntro() {
		introDismissed = true;
		try {
			localStorage.setItem(INTRO_KEY, '1');
		} catch {}
	}

	async function requestPersistence() {
		try {
			if (navigator.storage?.persist && !(await navigator.storage.persisted())) {
				await navigator.storage.persist();
			}
		} catch {}
	}

	/* ---------------- 作成・インポート ---------------- */

	function openCreate(mode: EditorMode = 'pdf', folder = '') {
		createName = '';
		createMode = mode;
		createFolder = folder;
		createOpen = true;
	}

	async function create(e: SubmitEvent) {
		e.preventDefault();
		if (creating) return;
		creating = true;
		try {
			// main.typ には既定フォントの指定だけを書く（すべて「指定しない」なら空）
			const preamble = buildFontPreamble(preferences.defaultFonts);
			const created = await projectRepo.createProject(
				createName.trim() || '無題のプロジェクト',
				[{ path: 'main.typ', kind: 'text', content: preamble ? `${preamble}\n` : '', updatedAt: Date.now() }],
				{
					mode: createMode,
					slideAspect: createMode === 'slide' ? '16:9' : undefined,
					entryFile: 'main.typ',
					projectFolder: createFolder || undefined
				}
			);
			requestPersistence();
			await goto(`/editor/${created.id}`);
		} finally {
			creating = false;
		}
	}

	async function openTypFile(e: Event) {
		const input = e.currentTarget as HTMLInputElement;
		const file = input.files?.[0];
		input.value = '';
		if (!file) return;
		const path = normalizeProjectPath(file.name) ?? 'main.typ';
		const created = await projectRepo.createProject(file.name.replace(/\.typ$/i, '') || '読み込んだドキュメント', [
			{ path, kind: 'text', content: await file.text(), updatedAt: Date.now() }
		]);
		requestPersistence();
		await goto(`/editor/${created.id}`);
	}

	async function openFolder(e: Event) {
		const input = e.currentTarget as HTMLInputElement;
		const list = Array.from(input.files ?? []);
		input.value = '';
		if (list.length === 0) return;

		let folderName = '読み込んだフォルダ';
		const files: ProjectFile[] = [];
		for (const file of list) {
			const rel = file.webkitRelativePath || file.name;
			const parts = rel.split('/');
			if (parts.length > 1) folderName = parts[0];
			const inner = parts.length > 1 ? parts.slice(1).join('/') : file.name;
			// .git などの隠しファイル・フォルダは読み込まない
			if (inner.split('/').some((seg) => seg.startsWith('.'))) continue;
			const path = normalizeProjectPath(inner);
			if (!path) continue;
			files.push(await browserFileToProjectFile(file, path));
		}
		if (files.length === 0) {
			toast.error('読み込めるファイルがありませんでした。');
			return;
		}
		const created = await projectRepo.createProject(folderName, files);
		requestPersistence();
		await goto(`/editor/${created.id}`);
	}

	async function importFromGitHub(e: SubmitEvent) {
		e.preventDefault();
		if (!importUrl.trim() || importing) return;
		importing = true;
		importError = null;
		try {
			const id = await fetchAndCreateProjectFromGitHub({ repo: importUrl });
			requestPersistence();
			importOpen = false;
			await goto(`/editor/${id}`);
		} catch (err) {
			importError = err instanceof Error ? err.message : 'インポートに失敗しました。';
		} finally {
			importing = false;
		}
	}

	async function importZip(e: Event) {
		const input = e.currentTarget as HTMLInputElement;
		const file = input.files?.[0];
		input.value = '';
		if (!file) return;
		try {
			const imported = parseProjectZip(new Uint8Array(await file.arrayBuffer()), file.name.replace(/\.zip$/i, ''));
			const created = [];
			for (const p of imported) {
				created.push(
					await projectRepo.createProject(p.name, p.files, {
						mode: p.mode,
						slideAspect: p.slideAspect,
						entryFile: p.entryFile,
						preloadFiles: p.preloadFiles,
						folders: p.folders,
						preloadFolders: p.preloadFolders,
						projectFolder: p.projectFolder
					})
				);
			}
			requestPersistence();
			if (created.length === 1) {
				await goto(`/editor/${created[0].id}`);
			} else {
				await refresh();
				toast.success(`${created.length} 件のプロジェクトを読み込みました。`);
			}
		} catch (err) {
			toast.error(err instanceof Error ? err.message : 'zip を読み込めませんでした。');
		}
	}

	async function exportZip(p: ProjectSummary) {
		const full = await projectRepo.getProject(p.id);
		if (!full) return;
		downloadBytes(buildProjectZip(full), `${safeFileName(full.name)}.zip`, 'application/zip');
	}

	let exportingAll = $state(false);

	async function exportAll() {
		if (exportingAll) return;
		exportingAll = true;
		try {
			const all = (await Promise.all(projects.map((p) => projectRepo.getProject(p.id)))).filter((p) => p !== null);
			if (all.length === 0) return;
			const date = new Date().toLocaleDateString('sv-SE'); // YYYY-MM-DD
			downloadBytes(buildProjectsZip(all), `typlanets-backup-${date}.zip`, 'application/zip');
			toast.success(`${all.length} 件のプロジェクトを書き出しました。`);
		} catch (err) {
			toast.error(err instanceof Error ? err.message : '書き出しに失敗しました。');
		} finally {
			exportingAll = false;
		}
	}

	const createMenu: MenuItem[] = [
		{ label: 'ドキュメント', icon: FileText, onSelect: () => openCreate('pdf') },
		{ label: 'スライド', icon: Presentation, onSelect: () => openCreate('slide') },
		{ separator: true },
		{ label: 'フォルダ', icon: FolderPlus, onSelect: () => newFolder() }
	];

	const importMenu: MenuItem[] = [
		{ label: '.typ ファイルを開く', icon: FileUp, onSelect: () => fileInput?.click() },
		{ label: 'フォルダを開く', icon: FolderUp, onSelect: () => folderInput?.click() },
		{ label: 'zip から読み込む', icon: FileArchive, onSelect: () => zipInput?.click() },
		{
			label: 'GitHub リポジトリから',
			icon: Github,
			onSelect: () => {
				importUrl = '';
				importError = null;
				importOpen = true;
			}
		}
	];

	/* ---------------- フォルダ ---------------- */

	function validateFolder({ parent = '', current }: { parent?: string; current?: string } = {}) {
		return (raw: string) => {
			const name = normalizeFolderPath(raw);
			if (!name) return '名前を入力してください。';
			if (name.split('/').some((part) => part.length > 100)) return '100 文字以内で入力してください。';
			const path = parent ? `${parent}/${name}` : name;
			if (path === current) return null;
			if (current && isInside(path, current)) return 'フォルダを自分自身の中には移動できません。';
			if (projectFolders.list.includes(path)) return '同じ名前のフォルダがすでにあります。';
			return null;
		};
	}

	async function newFolder(parent = '') {
		const name = await dialogs.prompt({
			title: '新しいフォルダ',
			message: parent ? `「${parent}」の中に作成します。` : 'プロジェクトを整理するためのフォルダです。',
			label: 'フォルダ名',
			confirmLabel: '作成',
			validate: validateFolder({ parent })
		});
		const path = normalizeFolderPath(`${parent}/${name ?? ''}`);
		if (name === null || !path) return;
		query = '';
		projectFolders.add(path);
	}

	async function renameFolder(from: string) {
		const raw = await dialogs.prompt({
			title: 'フォルダの名前を変更',
			label: 'フォルダ名（「/」で場所も変更できます）',
			defaultValue: from,
			selectRange: [from.length - basename(from).length, from.length],
			confirmLabel: '変更',
			validate: validateFolder({ current: from })
		});
		const to = normalizeFolderPath(raw ?? '');
		if (!to || to === from) return;
		await relocateProjects(from, (folder) => reparent(folder, from, to));
		projectFolders.rename(from, to);
		await refresh();
	}

	async function removeFolder(path: string) {
		const count = projects.filter((p) => p.projectFolder && isInside(p.projectFolder, path)).length;
		const hasChildren = projectFolders.list.some((f) => f !== path && isInside(f, path));
		const parent = liftOut(path, path);
		const contents = [count > 0 && `${count} 件のプロジェクト`, hasChildren && 'サブフォルダ'].filter(Boolean).join('と');
		const ok = await dialogs.confirm({
			title: `フォルダ「${basename(path)}」を削除しますか？`,
			message: contents ? `中の${contents}は削除されず、${parent ? `「${parent}」` : 'フォルダの外'}に移ります。` : '空のフォルダです。',
			confirmLabel: '削除',
			danger: true
		});
		if (!ok) return;
		await relocateProjects(path, (folder) => liftOut(folder, path));
		projectFolders.remove(path);
		await refresh();
	}

	/** dir 以下（サブフォルダも含む）にあるプロジェクトのフォルダを付け替える */
	async function relocateProjects(dir: string, to: (folder: string) => string) {
		for (const folder of projectFolders.list.filter((f) => isInside(f, dir))) {
			const ids = projects.filter((p) => p.projectFolder === folder).map((p) => p.id);
			if (ids.length > 0) await projectRepo.setProjectFolder(ids, to(folder) || undefined);
		}
	}

	async function moveTo(id: string, folder: string) {
		const target = projects.find((p) => p.id === id);
		if (!target || (target.projectFolder ?? '') === folder) return;
		await projectRepo.setProjectFolder([id], folder || undefined);
		if (folder) projectFolders.expand(folder);
		await refresh();
	}

	async function submitMove(e: SubmitEvent) {
		e.preventDefault();
		if (!moving) return;
		const id = moving.id;
		moving = null;
		await moveTo(id, moveTarget);
	}

	function folderMenu(name: string): MenuItem[] {
		return [
			{ label: 'このフォルダに新規プロジェクト', icon: Plus, onSelect: () => openCreate('pdf', name) },
			{ label: 'このフォルダにフォルダを作成', icon: FolderPlus, onSelect: () => newFolder(name) },
			{ label: '名前を変更', icon: Pencil, onSelect: () => renameFolder(name) },
			{ separator: true },
			{ label: '削除', icon: Trash2, danger: true, onSelect: () => removeFolder(name) }
		];
	}

	const DRAG_TYPE = 'application/x-typlanets-project';

	function onProjectDragStart(e: DragEvent, id: string) {
		if (!e.dataTransfer) return;
		e.dataTransfer.setData(DRAG_TYPE, id);
		e.dataTransfer.effectAllowed = 'move'; // リンクの既定は「コピー／リンク」なので明示する
	}

	function onProjectDragOver(e: DragEvent, folder: string) {
		if (!e.dataTransfer?.types.includes(DRAG_TYPE)) return;
		e.preventDefault();
		e.stopPropagation();
		e.dataTransfer.dropEffect = 'move';
		dropTarget = folder;
	}

	function onProjectDrop(e: DragEvent, folder: string) {
		const id = e.dataTransfer?.getData(DRAG_TYPE);
		if (!id) return;
		e.preventDefault();
		e.stopPropagation();
		dropTarget = null;
		moveTo(id, folder);
	}

	/* ---------------- プロジェクト操作 ---------------- */

	async function rename(p: ProjectSummary) {
		const next = await dialogs.prompt({
			title: 'プロジェクト名を変更',
			label: 'プロジェクト名',
			defaultValue: p.name,
			confirmLabel: '変更',
			validate: (v) => (v.trim() ? null : '名前を入力してください。')
		});
		if (next === null || next.trim() === p.name) return;
		await projectRepo.renameProject(p.id, next);
		await refresh();
	}

	async function remove(p: ProjectSummary) {
		const ok = await dialogs.confirm({
			title: `「${p.name}」を削除しますか？`,
			message: `${sync.active ? '同期している他の端末からも削除されます。' : ''}取り消せません。GitHub リポジトリと公開中のリンクは残ります。`,
			confirmLabel: '削除',
			danger: true
		});
		if (!ok) return;
		await projectRepo.deleteProject(p.id);
		if (links[p.id]) {
			deleteLink(p.id).catch(() => {});
			const next = { ...links };
			delete next[p.id];
			links = next;
		}
		await refresh();
		toast.info(`「${p.name}」を削除しました。`);
	}

	async function push(p: ProjectSummary, force = false) {
		if (pushingId) return;
		const full = await projectRepo.getProject(p.id);
		if (!full) return;
		pushingId = p.id;
		try {
			const outcome = await pushProject(full, { force });
			if (outcome.kind === 'conflict') {
				conflict = { project: p, info: outcome.conflict };
				if (outcome.link) links = { ...links, [p.id]: outcome.link };
				return;
			}
			conflict = null;
			if (outcome.kind === 'error') {
				toast.error(outcome.message);
				return;
			}
			if (outcome.link) links = { ...links, [p.id]: outcome.link };
			toast.success(
				outcome.kind === 'no_changes' ? 'リモートと差分はありませんでした。' : `「${p.name}」を Push しました。`,
				outcome.commitUrl ? { action: { label: 'コミットを見る', href: outcome.commitUrl } } : undefined
			);
		} finally {
			pushingId = null;
		}
	}

	function menuFor(p: ProjectSummary): MenuItem[] {
		const link = links[p.id];
		const items: MenuItem[] = [
			{ label: '名前を変更', icon: Pencil, onSelect: () => rename(p) },
			{ label: 'zip で書き出し', icon: Download, onSelect: () => exportZip(p) }
		];
		if (projectFolders.list.length > 0) {
			items.push({
				label: 'フォルダに移動',
				icon: FolderInput,
				onSelect: () => {
					moveTarget = p.projectFolder ?? '';
					moving = p;
				}
			});
		}
		if (session.state.authenticated) {
			if (link) items.push({ label: 'GitHub に Push', icon: Upload, onSelect: () => push(p) });
			items.push({
				label: link ? 'GitHub 連携の設定' : 'GitHub リポジトリに紐づける',
				icon: link ? Settings2 : Github,
				onSelect: () => (linkingProject = p)
			});
		}
		items.push({ separator: true }, { label: '削除', icon: Trash2, danger: true, onSelect: () => remove(p) });
		return items;
	}

	function relativeTime(ts: number): string {
		const diff = (Date.now() - ts) / 1000;
		if (diff < 60) return 'たった今';
		if (diff < 3600) return `${Math.floor(diff / 60)} 分前`;
		if (diff < 86400) return `${Math.floor(diff / 3600)} 時間前`;
		if (diff < 86400 * 7) return `${Math.floor(diff / 86400)} 日前`;
		return new Date(ts).toLocaleDateString('ja-JP', { year: 'numeric', month: 'short', day: 'numeric' });
	}
</script>

<svelte:head>
	<title>{TITLE}</title>
	<meta name="google-site-verification" content="5Ge6SWHqQO9RsCd11xvae-dXlHbaOxZdNcGyuUrFnBQ" />
	<meta name="description" content={DESCRIPTION} />
	<link rel="canonical" href="{page.url.origin}/" />
	<meta property="og:type" content="website" />
	<meta property="og:site_name" content="Typlanets" />
	<meta property="og:locale" content="ja_JP" />
	<meta property="og:title" content={TITLE} />
	<meta property="og:description" content={DESCRIPTION} />
	<meta property="og:url" content="{page.url.origin}/" />
	<meta property="og:image" content="{page.url.origin}/icons/og.png" />
	<meta name="twitter:card" content="summary_large_image" />
	{@html `<script type="application/ld+json">${jsonLd(page.url.origin)}</script>`}
</svelte:head>

<input bind:this={fileInput} type="file" accept=".typ,.txt" hidden onchange={openTypFile} />
<input bind:this={folderInput} type="file" webkitdirectory multiple hidden onchange={openFolder} />
<input bind:this={zipInput} type="file" accept=".zip,application/zip" hidden onchange={importZip} />

{#snippet projectRow(p: ProjectSummary)}
	{@const link = links[p.id]}
	{@const status = pushingId === p.id ? 'syncing' : link?.syncStatus}
	<li
		class="row"
		ondragstart={(e) => onProjectDragStart(e, p.id)}
		ondragend={() => (dropTarget = null)}
	>
		<a class="row-link" href="/editor/{p.id}">
			<span class="type-icon" class:slide={p.mode === 'slide'}>
				{#if p.mode === 'slide'}<Presentation size={16} aria-label="スライド" />{:else}<FileText size={16} aria-label="ドキュメント" />{/if}
			</span>
			<span class="row-main">
				<span class="row-name">{p.name}</span>
				<span class="row-meta">
					{p.mode === 'slide' ? 'スライド' : 'ドキュメント'} · {p.fileCount} ファイル
					{#if link}
						<span class="repo" title="{link.owner}/{link.repoName} ({link.branch})">
							<Github size={11} aria-hidden={true} />{link.repoName}
							{#if status}<span class="dot {status}" title={syncStatusLabel[status]}></span>{/if}
						</span>
					{/if}
				</span>
			</span>
			<span class="row-time">{relativeTime(p.updatedAt)}</span>
		</a>
		<div class="row-actions">
			{#if link && (status === 'dirty' || status === 'error' || status === 'conflict' || pushingId === p.id)}
				<Button
					variant="ghost"
					size="sm"
					icon={Upload}
					loading={pushingId === p.id}
					disabled={pushingId !== null}
					onclick={() => push(p)}
				>
					Push
				</Button>
			{/if}
			<Menu items={menuFor(p)} label="{p.name} の操作">
				{#snippet trigger(props)}
					<button type="button" class="row-menu" {...props}><Ellipsis size={16} aria-hidden={true} /></button>
				{/snippet}
			</Menu>
		</div>
	</li>
{/snippet}

{#snippet folderRow(node: FolderNode<ProjectSummary>)}
	{@const open = searching || !projectFolders.collapsed.includes(node.path)}
	<li
		class="folder"
		class:drop={dropTarget === node.path}
		ondragover={(e) => onProjectDragOver(e, node.path)}
		ondrop={(e) => onProjectDrop(e, node.path)}
	>
		<div class="folder-head">
			<button
				type="button"
				class="folder-toggle"
				aria-expanded={open}
				disabled={searching}
				onclick={() => projectFolders.setCollapsed(node.path, open)}
			>
				<span class="chev" class:open={open}><ChevronRight size={14} aria-hidden={true} /></span>
				{#if open}<FolderOpen size={16} aria-hidden={true} />{:else}<Folder size={16} aria-hidden={true} />{/if}
				<span class="row-name">{node.name}</span>
				<span class="folder-count">{node.total}</span>
			</button>
			<div class="row-actions">
				<Menu items={folderMenu(node.path)} label="フォルダ {node.path} の操作">
					{#snippet trigger(props)}
						<button type="button" class="row-menu" {...props}><Ellipsis size={16} aria-hidden={true} /></button>
					{/snippet}
				</Menu>
			</div>
		</div>
		{#if open}
			<ul class="folder-items">
				{#each shownFolders(node.children) as child (child.path)}
					{@render folderRow(child)}
				{/each}
				{#each node.items as p (p.id)}
					{@render projectRow(p)}
				{/each}
				{#if node.items.length === 0 && node.children.length === 0}
					<li class="folder-empty">空のフォルダです。プロジェクトをここにドラッグして移動できます。</li>
				{/if}
			</ul>
		{/if}
	</li>
{/snippet}

<div class="page">
	{#if authError}
		<Banner tone="danger" onDismiss={() => (authError = null)}>{authError}</Banner>
	{/if}

	{#if showAbout}
		<HomeAbout />
	{/if}

	{#if session.loaded && !session.state.authenticated && !introDismissed && !showAbout}
		<section class="intro" aria-label="はじめに">
			<div class="intro-text">
				<h2>ブラウザだけで Typst を書く</h2>
				<p>
					プロジェクトはこのブラウザに保存されます。サインインすると端末間の同期、GitHub への Push、リンク共有が使えます。
				</p>
			</div>
			<div class="intro-actions">
				<a class="intro-signin" href={session.loginUrl('/')}><Github size={15} aria-hidden={true} />GitHub でサインイン</a>
				<button type="button" class="intro-dismiss" onclick={dismissIntro}>閉じる</button>
			</div>
		</section>
	{/if}

	<div class="head">
		<svelte:element this={showAbout ? 'h2' : 'h1'} class="head-title">プロジェクト</svelte:element>
		<div class="head-actions">
			{#if projects.length > 0}
				<IconButton
					icon={Download}
					label="すべてのプロジェクトを zip で書き出す（バックアップ）"
					onclick={exportAll}
					disabled={exportingAll}
				/>
			{/if}
			<Menu items={importMenu} label="読み込む">
				{#snippet trigger(props)}
					<button type="button" class="import-btn" {...props}>
						<FileUp size={15} aria-hidden={true} />読み込む<ChevronDown size={14} aria-hidden={true} />
					</button>
				{/snippet}
			</Menu>
			<Menu items={createMenu} label="新規作成">
				{#snippet trigger(props)}
					<Button variant="primary" icon={Plus} iconRight={ChevronDown} {...props}>新規作成</Button>
				{/snippet}
			</Menu>
		</div>
	</div>

	{#if loading}
		<div class="state"><Spinner /> 読み込み中…</div>
	{:else if projects.length === 0 && projectFolders.list.length === 0}
		<div class="empty">
			<div class="empty-mark" aria-hidden="true">
				<Logo size={64} wordmark={false} />
			</div>
			<h2>最初のプロジェクトを作りましょう</h2>
			<p class="muted">ドキュメントでもスライドでも、すぐに書き始められます。</p>
			<div class="empty-actions">
				<Button variant="primary" icon={Plus} onclick={() => openCreate()}>新規プロジェクト</Button>
				<Button icon={FileUp} onclick={() => fileInput?.click()}>.typ ファイルを開く</Button>
			</div>
		</div>
	{:else}
		<div class="toolbar">
			<div class="search">
				<Search size={14} aria-hidden={true} />
				<input class="input" type="search" placeholder="プロジェクトを検索" aria-label="プロジェクトを検索" bind:value={query} />
			</div>
			<label class="sort">
				<ArrowDownUp size={14} aria-hidden={true} />
				<select class="select" bind:value={sort} aria-label="並び順">
					<option value="updated">更新日順</option>
					<option value="name">名前順</option>
				</select>
			</label>
		</div>

		{#if searching && visible.length === 0}
			<p class="state">「{query}」に一致するプロジェクトはありません。</p>
		{:else}
			<ul
				class="list"
				class:drop={dropTarget === ''}
				ondragover={(e) => onProjectDragOver(e, '')}
				ondrop={(e) => onProjectDrop(e, '')}
			>
				{#each shownFolders(folderTree) as node (node.path)}
					{@render folderRow(node)}
				{/each}
				{#each ungrouped as p (p.id)}
					{@render projectRow(p)}
				{/each}
			</ul>
		{/if}

		{#if !session.state.authenticated && session.loaded}
			<p class="footnote">
				ブラウザのデータを消去するとプロジェクトも消えます。大切なものは GitHub に Push しておいてください。
			</p>
		{/if}
	{/if}

	{#if session.state.authenticated}
		<p class="footnote" role="status">
			{#if sync.error}
				<span class="sync-error">同期エラー: {sync.error}</span>
			{:else if sync.running}
				同期中…
			{:else if sync.enabled === false}
				この端末の同期はオフです。
			{:else if sync.active}
				他の端末と同期しています。
			{/if}
			<a href="/settings#sync">同期の設定</a>
		</p>
	{/if}
</div>

{#snippet folderSelect(value: string, onChange: (value: string) => void)}
	<select class="select" {value} onchange={(e) => onChange(e.currentTarget.value)}>
		<option value="">なし</option>
		{#each projectFolders.list as name (name)}
			<option value={name}>{name}</option>
		{/each}
	</select>
{/snippet}

<Modal open={moving !== null} title="フォルダに移動" description={moving?.name} onClose={() => (moving = null)}>
	<form id="move-form" class="form" onsubmit={submitMove}>
		<label class="field">
			<span class="field-label">移動先</span>
			{@render folderSelect(moveTarget, (v) => (moveTarget = v))}
		</label>
	</form>
	{#snippet footer()}
		<Button onclick={() => (moving = null)}>キャンセル</Button>
		<Button variant="primary" type="submit" form="move-form">移動</Button>
	{/snippet}
</Modal>

<Modal open={createOpen} title="新規プロジェクト" onClose={() => (createOpen = false)}>
	<form id="create-form" class="form" onsubmit={create}>
		<label class="field">
			<span class="field-label">プロジェクト名</span>
			<!-- svelte-ignore a11y_autofocus -->
			<input class="input" bind:value={createName} placeholder="無題のプロジェクト" autofocus />
		</label>
		<div class="field">
			<span class="field-label">種類</span>
			<SegmentedControl
				label="プロジェクトの種類"
				value={createMode}
				onChange={(mode) => (createMode = mode)}
				options={[
					{ value: 'pdf', label: 'ドキュメント', icon: FileText },
					{ value: 'slide', label: 'スライド', icon: Presentation }
				]}
			/>
			<span class="field-hint">
				{createMode === 'slide' ? 'スライドをカード形式で編集できます。' : 'レポートや論文などのドキュメントです。'}
				あとから切り替えることもできます。
			</span>
		</div>
		{#if projectFolders.list.length > 0}
			<label class="field">
				<span class="field-label">フォルダ</span>
				{@render folderSelect(createFolder, (v) => (createFolder = v))}
			</label>
		{/if}
	</form>
	{#snippet footer()}
		<Button onclick={() => (createOpen = false)}>キャンセル</Button>
		<Button variant="primary" type="submit" form="create-form" loading={creating}>作成</Button>
	{/snippet}
</Modal>

<Modal
	open={importOpen}
	title="GitHub リポジトリから読み込む"
	description="公開リポジトリの URL または owner/repo"
	dismissible={!importing}
	onClose={() => (importOpen = false)}
>
	<form id="import-form" class="form" onsubmit={importFromGitHub}>
		{#if importError}<Banner tone="danger">{importError}</Banner>{/if}
		<label class="field">
			<span class="field-label">リポジトリ</span>
			<!-- svelte-ignore a11y_autofocus -->
			<input
				class="input mono"
				bind:value={importUrl}
				placeholder="https://github.com/owner/repo/tree/main/docs"
				disabled={importing}
				autofocus
			/>
			<span class="field-hint">
				ブランチやフォルダを含む URL も使えます。{session.state.authenticated
					? '連携中のアカウントで見られる非公開リポジトリも読み込めます。'
					: '非公開リポジトリを読み込むにはサインインしてください。'}
			</span>
		</label>
	</form>
	{#snippet footer()}
		<Button onclick={() => (importOpen = false)} disabled={importing}>キャンセル</Button>
		<Button variant="primary" type="submit" form="import-form" loading={importing} disabled={!importUrl.trim()}>
			読み込む
		</Button>
	{/snippet}
</Modal>

{#if linkingProject}
	<GitHubLinkDialog
		open={Boolean(linkingProject)}
		projectId={linkingProject.id}
		projectName={linkingProject.name}
		existingLink={links[linkingProject.id] ?? null}
		defaultAutoPush={session.state.defaultAutoPush}
		onClose={() => (linkingProject = null)}
		onSaved={(link, message) => {
			links = { ...links, [link.resourceId]: link };
			linkingProject = null;
			toast.success(message);
		}}
		onUnlinked={(resourceId, message) => {
			const next = { ...links };
			delete next[resourceId];
			links = next;
			linkingProject = null;
			toast.success(message);
		}}
	/>
{/if}

<PushConflictDialog
	conflict={conflict?.info ?? null}
	pushing={pushingId !== null}
	onForce={() => conflict && push(conflict.project, true)}
	onClose={() => (conflict = null)}
/>

<style>
	.page {
		width: min(960px, calc(100% - 32px));
		margin: 0 auto;
		padding: 28px 0 64px;
		display: flex;
		flex-direction: column;
		gap: 20px;
	}

	.intro {
		position: relative;
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 24px;
		padding: 20px 24px;
		border-radius: 8px;
		background: var(--grad-sky-glow), var(--grad-sky);
		color: var(--on-sky);
		overflow: hidden;
	}

	.intro h2 {
		font-size: 18px;
		margin-bottom: 6px;
	}

	.intro p {
		color: var(--on-sky-muted);
		max-width: 560px;
	}

	.intro-actions {
		display: flex;
		align-items: center;
		gap: 8px;
		flex: none;
	}

	.intro-signin {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		height: var(--control-h);
		padding: 0 14px;
		border-radius: var(--radius);
		background: #fff;
		color: #0f1c4d;
		font-weight: 600;
		text-decoration: none;
	}

	.intro-signin:hover {
		text-decoration: none;
		background: #eef2ff;
	}

	.intro-dismiss {
		height: var(--control-h);
		padding: 0 10px;
		border: none;
		border-radius: var(--radius);
		background: none;
		color: var(--on-sky-muted);
	}

	.intro-dismiss:hover {
		color: var(--on-sky);
		background: rgba(255, 255, 255, 0.1);
	}

	@media (max-width: 680px) {
		.intro {
			flex-direction: column;
			align-items: flex-start;
		}
	}

	.head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
		flex-wrap: wrap;
	}

	.head-title {
		font-size: var(--fs-xl);
	}

	.head-actions {
		display: flex;
		gap: 8px;
	}

	.import-btn {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		height: var(--control-h);
		padding: 0 10px 0 12px;
		border: 1px solid var(--border);
		border-radius: var(--radius);
		background: var(--surface);
		box-shadow: var(--shadow-sm);
		font-weight: 500;
	}

	.import-btn:hover {
		background: var(--surface-2);
		border-color: var(--border-strong);
	}

	.toolbar {
		display: flex;
		gap: 8px;
	}

	.search {
		position: relative;
		flex: 1;
		display: flex;
		align-items: center;
		max-width: 360px;
	}

	.search :global(svg) {
		position: absolute;
		left: 10px;
		color: var(--text-subtle);
	}

	.search .input {
		width: 100%;
		padding-left: 30px;
	}

	.sort {
		position: relative;
		display: flex;
		align-items: center;
	}

	.sort :global(svg) {
		position: absolute;
		left: 10px;
		color: var(--text-subtle);
		pointer-events: none;
	}

	.sort .select {
		padding-left: 30px;
	}

	.list {
		margin: 0;
		padding: 0;
		list-style: none;
		border: 1px solid var(--border);
		border-radius: var(--radius);
		background: var(--surface);
		overflow: hidden;
	}

	.list.drop,
	.folder.drop {
		background: var(--accent-soft);
	}

	.folder {
		border-bottom: 1px solid var(--border);
	}

	.folder:last-child {
		border-bottom: none;
	}

	.folder-head {
		display: flex;
		align-items: center;
	}

	.folder-head:hover {
		background: var(--surface-2);
	}

	.folder-toggle {
		flex: 1;
		min-width: 0;
		display: flex;
		align-items: center;
		gap: 8px;
		padding: 12px 8px 12px 14px;
		border: none;
		background: none;
		color: var(--text);
		text-align: left;
	}

	.folder-toggle :global(svg) {
		flex: none;
		color: var(--text-muted);
	}

	.folder-toggle:focus-visible {
		box-shadow: inset var(--focus-ring);
	}

	.chev {
		display: inline-flex;
		transition: transform 0.12s;
	}

	.chev.open {
		transform: rotate(90deg);
	}

	.folder-count {
		color: var(--text-subtle);
		font-size: var(--fs-sm);
	}

	.folder-items {
		margin: 0;
		padding: 0 0 0 22px;
		list-style: none;
		border-top: 1px solid var(--border);
	}

	.folder-empty {
		padding: 12px 16px;
		color: var(--text-subtle);
		font-size: var(--fs-sm);
	}

	.row {
		display: flex;
		align-items: center;
		border-bottom: 1px solid var(--border);
	}

	.row:last-child {
		border-bottom: none;
	}

	.row:hover {
		background: var(--surface-2);
	}

	.row-link {
		flex: 1;
		min-width: 0;
		display: flex;
		align-items: center;
		gap: 12px;
		padding: 12px 8px 12px 16px;
		color: var(--text);
		text-decoration: none;
	}

	.row-link:hover {
		text-decoration: none;
	}

	.row-link:focus-visible {
		box-shadow: inset var(--focus-ring);
		border-radius: 0;
	}

	.type-icon {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		flex: none;
		width: 32px;
		height: 32px;
		border-radius: var(--radius);
		background: var(--surface-3);
		color: var(--text-muted);
	}

	.type-icon.slide {
		background: var(--accent-soft);
		color: var(--accent-soft-text);
	}

	.row-main {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 2px;
	}

	.row-name {
		font-weight: 600;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.row-meta {
		display: flex;
		align-items: center;
		gap: 8px;
		color: var(--text-muted);
		font-size: var(--fs-sm);
		white-space: nowrap;
		overflow: hidden;
	}

	.repo {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		padding-left: 8px;
		border-left: 1px solid var(--border);
		overflow: hidden;
		text-overflow: ellipsis;
	}

	.dot {
		width: 6px;
		height: 6px;
		border-radius: 50%;
		background: var(--success);
	}

	.dot.dirty {
		background: var(--warning);
	}

	.dot.syncing {
		background: var(--accent);
	}

	.dot.conflict,
	.dot.error {
		background: var(--danger);
	}

	.row-time {
		flex: none;
		color: var(--text-subtle);
		font-size: var(--fs-sm);
		white-space: nowrap;
	}

	.row-actions {
		display: flex;
		align-items: center;
		gap: 2px;
		padding-right: 10px;
	}

	.row-menu {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 30px;
		height: 30px;
		padding: 0;
		border: none;
		border-radius: var(--radius);
		background: none;
		color: var(--text-muted);
	}

	.row-menu:hover,
	.row-menu[aria-expanded='true'] {
		background: var(--surface-3);
		color: var(--text);
	}

	@media (max-width: 560px) {
		.row-time {
			display: none;
		}
	}

	.state {
		display: flex;
		align-items: center;
		gap: 8px;
		color: var(--text-muted);
		padding: 24px 0;
	}

	.empty {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 8px;
		padding: 56px 24px;
		border: 1px dashed var(--border-strong);
		border-radius: 8px;
		text-align: center;
	}

	.empty-mark {
		color: var(--accent);
		margin-bottom: 8px;
	}

	.empty h2 {
		font-size: var(--fs-lg);
	}

	.empty-actions {
		display: flex;
		gap: 8px;
		margin-top: 12px;
		flex-wrap: wrap;
		justify-content: center;
	}

	.sync-error {
		color: var(--danger);
	}

	.footnote {
		color: var(--text-subtle);
		font-size: var(--fs-sm);
	}

	.form {
		display: flex;
		flex-direction: column;
		gap: 16px;
	}

	.form .input {
		width: 100%;
	}

</style>
