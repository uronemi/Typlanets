<script lang="ts">
	import { t, dateLocale } from '#lib/ui/i18n.svelte.ts';
	import { onMount, untrack } from 'svelte';
	import { listen } from '@tauri-apps/api/event';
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
	import Button from '#lib/ui/Button.svelte';
	import IconButton from '#lib/ui/IconButton.svelte';
	import Banner from '#lib/ui/Banner.svelte';
	import Logo from '#lib/components/Logo.svelte';
	import Menu, { type MenuItem } from '#lib/ui/Menu.svelte';
	import Spinner from '#lib/ui/Spinner.svelte';
	import { dialogs } from '#lib/ui/dialogs.svelte.ts';
	import { toast } from '#lib/ui/toast.svelte.ts';
	import { projectRepo, type EditorMode, type ProjectSummary } from '#lib/storage/index.ts';
	import { buildFolderTree, normalizeFolderPath, type FolderNode } from '#lib/client/folderPaths.ts';
	import { projectFolders } from '#lib/client/projectFolders.svelte.ts';
	import { preferences } from '#lib/client/preferences.svelte.ts';
	import {
		confirmRemoveFolder,
		moveProjectToFolder,
		promptNewFolder,
		promptRenameFolder
	} from '#lib/client/projectFolderOps.ts';
	import {
		createProjectsFromZip,
		exportAllProjectsZip,
		exportProjectZip,
		openFolderProject,
		openTypFileProject
	} from '#lib/client/projectIO.ts';
	import CreateProjectDialog from '#lib/home/CreateProjectDialog.svelte';
	import MoveProjectDialog from '#lib/home/MoveProjectDialog.svelte';

	const TITLE = 'Typlanets';

	let projects = $state<ProjectSummary[]>([]);
	let loading = $state(true);
	let query = $state('');
	let sort = $state<'updated' | 'name'>('updated');

	let createOpen = $state(false);
	let createInit = $state<{ mode: EditorMode; folder: string }>({ mode: 'pdf', folder: '' });

	let moving = $state<ProjectSummary | null>(null);
	/** プロジェクトをドラッグ中に重なっているフォルダ（'' はフォルダの外） */
	let dropTarget = $state<string | null>(null);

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

	async function refresh() {
		const list = (await projectRepo.listProjects()).map((p) => ({
			...p,
			projectFolder: normalizeFolderPath(p.projectFolder)
		}));
		projectFolders.load(list.flatMap((p) => (p.projectFolder ? [p.projectFolder] : [])));
		projects = list;
	}

	onMount(() => {
		(async () => {
			try {
				await refresh();
			} finally {
				loading = false;
			}
		})();
		preferences.load();
		// ネイティブメニューの「新規プロジェクト」
		let unlisten: (() => void) | null = null;
		let gone = false;
		listen<string>('menu', (e) => {
			if (e.payload === 'new-project') openCreate();
		}).then((u) => (gone ? u() : (unlisten = u)));
		return () => {
			gone = true;
			unlisten?.();
		};
	});

	/* ---------------- 作成・インポート ---------------- */

	function openCreate(mode: EditorMode = 'pdf', folder = '') {
		createInit = { mode, folder };
		createOpen = true;
	}

	/** 入力の value を空にして、選ばれたファイルを返す（同じファイルをもう一度選べるように） */
	function takeFiles(e: Event): File[] {
		const input = e.currentTarget as HTMLInputElement;
		const files = Array.from(input.files ?? []);
		input.value = '';
		return files;
	}

	async function openTypFile() {
		const id = await openTypFileProject().catch((err) => {
			toast.error(err instanceof Error ? err.message : String(err));
			return null;
		});
		if (id) await goto(`/editor/${id}`);
	}

	async function openFolder() {
		const id = await openFolderProject().catch((err) => {
			toast.error(err instanceof Error ? err.message : String(err));
			return null;
		});
		if (id) await goto(`/editor/${id}`);
	}

	async function importZip(e: Event) {
		const [file] = takeFiles(e);
		if (!file) return;
		try {
			const ids = await createProjectsFromZip(file);
			if (ids.length === 1) {
				await goto(`/editor/${ids[0]}`);
			} else {
				await refresh();
				toast.success(t`${ids.length} 件のプロジェクトを読み込みました。`);
			}
		} catch (err) {
			toast.error(err instanceof Error ? err.message : t('zip を読み込めませんでした。'));
		}
	}

	let exportingAll = $state(false);

	async function exportAll() {
		if (exportingAll) return;
		exportingAll = true;
		try {
			const count = await exportAllProjectsZip(projects.map((p) => p.id));
			if (count > 0) toast.success(t`${count} 件のプロジェクトを書き出しました。`);
		} catch (err) {
			toast.error(err instanceof Error ? err.message : t('書き出しに失敗しました。'));
		} finally {
			exportingAll = false;
		}
	}

	const createMenu = $derived<MenuItem[]>([
		{ label: t('ドキュメント'), icon: FileText, onSelect: () => openCreate('pdf') },
		{ label: t('スライド'), icon: Presentation, onSelect: () => openCreate('slide') },
		{ separator: true },
		{ label: t('フォルダ'), icon: FolderPlus, onSelect: () => newFolder() }
	]);

	const importMenu = $derived<MenuItem[]>([
		{ label: t('.typ ファイルを開く'), icon: FileUp, onSelect: () => openTypFile() },
		{ label: t('フォルダを開く'), icon: FolderUp, onSelect: () => openFolder() },
		{ label: t('zip から読み込む'), icon: FileArchive, onSelect: () => zipInput?.click() }
	]);

	/* ---------------- フォルダ ---------------- */

	async function newFolder(parent = '') {
		if (await promptNewFolder(parent)) query = '';
	}

	async function renameFolder(from: string) {
		if (await promptRenameFolder(from, projects)) await refresh();
	}

	async function removeFolder(path: string) {
		if (await confirmRemoveFolder(path, projects)) await refresh();
	}

	async function moveTo(id: string, folder: string) {
		if (await moveProjectToFolder(id, folder, projects)) await refresh();
	}

	async function submitMove(id: string, folder: string) {
		moving = null;
		await moveTo(id, folder);
	}

	function folderMenu(name: string): MenuItem[] {
		return [
			{ label: t('このフォルダに新規プロジェクト'), icon: Plus, onSelect: () => openCreate('pdf', name) },
			{ label: t('このフォルダにフォルダを作成'), icon: FolderPlus, onSelect: () => newFolder(name) },
			{ label: t('名前を変更'), icon: Pencil, onSelect: () => renameFolder(name) },
			{ separator: true },
			{ label: t('削除'), icon: Trash2, danger: true, onSelect: () => removeFolder(name) }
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
			title: t('プロジェクト名を変更'),
			label: t('プロジェクト名'),
			defaultValue: p.name,
			confirmLabel: t('変更'),
			validate: (v) => (v.trim() ? null : t('名前を入力してください。'))
		});
		if (next === null || next.trim() === p.name) return;
		await projectRepo.renameProject(p.id, next);
		await refresh();
	}

	async function remove(p: ProjectSummary) {
		const ok = await dialogs.confirm({
			title: t`「${p.name}」を削除しますか？`,
			message: t('フォルダは OS のごみ箱に移動します。'),
			confirmLabel: t('削除'),
			danger: true
		});
		if (!ok) return;
		await projectRepo.deleteProject(p.id);
		await refresh();
		toast.info(t`「${p.name}」を削除しました。`);
	}

	function menuFor(p: ProjectSummary): MenuItem[] {
		const items: MenuItem[] = [
			{ label: t('名前を変更'), icon: Pencil, onSelect: () => rename(p) },
			{ label: t('zip で書き出し'), icon: Download, onSelect: () => exportProjectZip(p.id) }
		];
		if (projectFolders.list.length > 0) {
			items.push({
				label: t('フォルダに移動'),
				icon: FolderInput,
				onSelect: () => (moving = p)
			});
		}
		items.push({ separator: true }, { label: t('削除'), icon: Trash2, danger: true, onSelect: () => remove(p) });
		return items;
	}

	function relativeTime(ts: number): string {
		const diff = (Date.now() - ts) / 1000;
		if (diff < 60) return t('たった今');
		if (diff < 3600) return t`${Math.floor(diff / 60)} 分前`;
		if (diff < 86400) return t`${Math.floor(diff / 3600)} 時間前`;
		if (diff < 86400 * 7) return t`${Math.floor(diff / 86400)} 日前`;
		return new Date(ts).toLocaleDateString(dateLocale(), { year: 'numeric', month: 'short', day: 'numeric' });
	}
</script>

<svelte:head>
	<title>{TITLE}</title>
</svelte:head>

<input bind:this={zipInput} type="file" accept=".zip,application/zip" hidden onchange={importZip} />

{#snippet projectRow(p: ProjectSummary)}
	<li
		class="row"
		ondragstart={(e) => onProjectDragStart(e, p.id)}
		ondragend={() => (dropTarget = null)}
	>
		<a class="row-link" href="/editor/{p.id}">
			<span class="type-icon" class:slide={p.mode === 'slide'}>
				{#if p.mode === 'slide'}<Presentation size={16} aria-label={t('スライド')} />{:else}<FileText size={16} aria-label={t('ドキュメント')} />{/if}
			</span>
			<span class="row-main">
				<span class="row-name">{p.name}</span>
				<span class="row-meta">
					{p.mode === 'slide' ? t('スライド') : t('ドキュメント')} · {t`${p.fileCount} ファイル`}
				</span>
			</span>
			<span class="row-time">{relativeTime(p.updatedAt)}</span>
		</a>
		<div class="row-actions">
			<Menu items={menuFor(p)} label={t`${p.name} の操作`}>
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
				<Menu items={folderMenu(node.path)} label={t`フォルダ ${node.path} の操作`}>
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
					<li class="folder-empty">{t('空のフォルダです。プロジェクトをここにドラッグして移動できます。')}</li>
				{/if}
			</ul>
		{/if}
	</li>
{/snippet}

<div class="page">
	<div class="head">
		<h1>{t('プロジェクト')}</h1>
		<div class="head-actions">
			{#if projects.length > 0}
				<IconButton
					icon={Download}
					label={t('すべてのプロジェクトを zip で書き出す（バックアップ）')}
					onclick={exportAll}
					disabled={exportingAll}
				/>
			{/if}
			<Menu items={importMenu} label={t('読み込む')}>
				{#snippet trigger(props)}
					<button type="button" class="import-btn" {...props}>
						<FileUp size={15} aria-hidden={true} />{t('読み込む')}<ChevronDown size={14} aria-hidden={true} />
					</button>
				{/snippet}
			</Menu>
			<Menu items={createMenu} label={t('新規作成')}>
				{#snippet trigger(props)}
					<Button variant="primary" icon={Plus} iconRight={ChevronDown} {...props}>{t('新規作成')}</Button>
				{/snippet}
			</Menu>
		</div>
	</div>

	{#if loading}
		<div class="state"><Spinner /> {t('読み込み中…')}</div>
	{:else if projects.length === 0 && projectFolders.list.length === 0}
		<div class="empty">
			<div class="empty-mark" aria-hidden="true">
				<Logo size={64} wordmark={false} />
			</div>
			<h2>{t('最初のプロジェクトを作りましょう')}</h2>
			<p class="muted">{t('ドキュメントでもスライドでも、すぐに書き始められます。')}</p>
			<div class="empty-actions">
				<Button variant="primary" icon={Plus} onclick={() => openCreate()}>{t('新規プロジェクト')}</Button>
				<Button icon={FileUp} onclick={openTypFile}>{t('.typ ファイルを開く')}</Button>
			</div>
		</div>
	{:else}
		<div class="toolbar">
			<div class="search">
				<Search size={14} aria-hidden={true} />
				<input class="input" type="search" placeholder={t('プロジェクトを検索')} aria-label={t('プロジェクトを検索')} bind:value={query} />
			</div>
			<label class="sort">
				<ArrowDownUp size={14} aria-hidden={true} />
				<select class="select" bind:value={sort} aria-label={t('並び順')}>
					<option value="updated">{t('更新日順')}</option>
					<option value="name">{t('名前順')}</option>
				</select>
			</label>
		</div>

		{#if searching && visible.length === 0}
			<p class="state">{t`「${query}」に一致するプロジェクトはありません。`}</p>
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

	{/if}
</div>

<MoveProjectDialog project={moving} onMove={submitMove} onClose={() => (moving = null)} />

<CreateProjectDialog
	open={createOpen}
	initialMode={createInit.mode}
	initialFolder={createInit.folder}
	onClose={() => (createOpen = false)}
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

	.intro-actions {
		display: flex;
		align-items: center;
		gap: 8px;
		flex: none;
	}

	.intro-signin {
		white-space: nowrap;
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
		white-space: nowrap;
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

	h1 {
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

</style>
