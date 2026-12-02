<script lang="ts">
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import {
		ArrowDownUp,
		ChevronDown,
		Download,
		Ellipsis,
		FileArchive,
		FileText,
		FileUp,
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
	import Menu, { type MenuItem } from '#lib/ui/Menu.svelte';
	import SegmentedControl from '#lib/ui/SegmentedControl.svelte';
	import Spinner from '#lib/ui/Spinner.svelte';
	import { dialogs } from '#lib/ui/dialogs.svelte.ts';
	import { toast } from '#lib/ui/toast.svelte.ts';
	import { projectRepo, type EditorMode, type ProjectFile, type ProjectSummary } from '#lib/storage/index.ts';
	import { templatesFor } from '#lib/templates.ts';
	import { session } from '#lib/client/session.svelte.ts';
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
	import { normalizeProjectPath } from '#lib/paths.ts';
	import { buildProjectZip, buildProjectsZip, parseProjectZip, safeFileName } from '#lib/client/projectZip.ts';
	import { downloadBytes } from '#lib/client/download.ts';
	import GitHubLinkDialog from '#lib/components/GitHubLinkDialog.svelte';
	import PushConflictDialog from '#lib/components/PushConflictDialog.svelte';

	const INTRO_KEY = 'typlanets-intro-dismissed';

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
	let createTemplateId = $state('blank');
	let creating = $state(false);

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
		const list = q ? projects.filter((p) => p.name.toLowerCase().includes(q)) : [...projects];
		return sort === 'name'
			? list.sort((a, b) => a.name.localeCompare(b.name, 'ja'))
			: list.sort((a, b) => b.updatedAt - a.updatedAt);
	});

	const AUTH_ERRORS: Record<string, string> = {
		denied: 'GitHub でのサインインがキャンセルされました。',
		invalid_state: 'サインインの検証に失敗しました。もう一度お試しください。',
		token_exchange_failed: 'GitHub からの認証情報の取得に失敗しました。',
		user_fetch_failed: 'GitHub のユーザー情報を取得できませんでした。',
		failed: 'サインインに失敗しました。'
	};

	async function refresh() {
		projects = await projectRepo.listProjects();
	}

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

	const createTemplates = $derived(templatesFor(createMode));

	function setCreateMode(mode: EditorMode) {
		createMode = mode;
		createTemplateId = templatesFor(mode)[0].id;
	}

	function openCreate(mode: EditorMode = 'pdf') {
		createName = '';
		setCreateMode(mode);
		createOpen = true;
	}

	async function create(e: SubmitEvent) {
		e.preventDefault();
		if (creating) return;
		creating = true;
		try {
			const template = createTemplates.find((t) => t.id === createTemplateId) ?? createTemplates[0];
			const created = await projectRepo.createProject(
				createName.trim() || '無題のプロジェクト',
				template.files(preferences.defaultFontFamily),
				{ mode: template.mode, slideAspect: template.slideAspect, entryFile: 'main.typ' }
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
						preloadFiles: p.preloadFiles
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
			message: '取り消せません。GitHub リポジトリと公開中のリンクは残ります。',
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

<svelte:head><title>プロジェクト - Typlanets</title></svelte:head>

<input bind:this={fileInput} type="file" accept=".typ,.txt" hidden onchange={openTypFile} />
<input bind:this={folderInput} type="file" webkitdirectory multiple hidden onchange={openFolder} />
<input bind:this={zipInput} type="file" accept=".zip,application/zip" hidden onchange={importZip} />

<div class="page">
	{#if authError}
		<Banner tone="danger" onDismiss={() => (authError = null)}>{authError}</Banner>
	{/if}

	{#if session.loaded && !session.state.authenticated && !introDismissed}
		<section class="intro" aria-label="はじめに">
			<div class="intro-text">
				<h2>ブラウザだけで Typst を書く</h2>
				<p>
					プロジェクトはこのブラウザに保存されます。サインインすると GitHub への Push とリンク共有が使えます。
				</p>
			</div>
			<div class="intro-actions">
				<a class="intro-signin" href={session.loginUrl('/')}><Github size={15} aria-hidden={true} />GitHub でサインイン</a>
				<button type="button" class="intro-dismiss" onclick={dismissIntro}>閉じる</button>
			</div>
		</section>
	{/if}

	<div class="head">
		<h1>プロジェクト</h1>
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
			<Button variant="primary" icon={Plus} onclick={() => openCreate()}>新規プロジェクト</Button>
		</div>
	</div>

	{#if loading}
		<div class="state"><Spinner /> 読み込み中…</div>
	{:else if projects.length === 0}
		<div class="empty">
			<div class="empty-mark" aria-hidden="true">
				<svg viewBox="0 0 64 64" width="56" height="56">
					<circle cx="32" cy="32" r="13" fill="currentColor" opacity="0.9" />
					<ellipse cx="32" cy="32" rx="27" ry="9" fill="none" stroke="currentColor" stroke-width="2" opacity="0.45" transform="rotate(-22 32 32)" />
				</svg>
			</div>
			<h2>最初のプロジェクトを作りましょう</h2>
			<p class="muted">ドキュメントでもスライドでも、テンプレートからすぐに書き始められます。</p>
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

		{#if visible.length === 0}
			<p class="state">「{query}」に一致するプロジェクトはありません。</p>
		{:else}
			<ul class="list">
				{#each visible as p (p.id)}
					{@const link = links[p.id]}
					{@const status = pushingId === p.id ? 'syncing' : link?.syncStatus}
					<li class="row">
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
				{/each}
			</ul>
		{/if}

		{#if !session.state.authenticated && session.loaded}
			<p class="footnote">
				ブラウザのデータを消去するとプロジェクトも消えます。大切なものは GitHub に Push しておいてください。
			</p>
		{/if}
	{/if}
</div>

<Modal open={createOpen} title="新規プロジェクト" size="md" onClose={() => (createOpen = false)}>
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
				onChange={setCreateMode}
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
		<fieldset class="field templates">
			<legend class="field-label">テンプレート</legend>
			<div class="template-grid">
				{#each createTemplates as t (t.id)}
					<label class="template" class:selected={createTemplateId === t.id}>
						<input type="radio" name="template" value={t.id} bind:group={createTemplateId} />
						<span class="template-name">{t.label}</span>
						<span class="template-desc">{t.description}</span>
					</label>
				{/each}
			</div>
		</fieldset>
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

	.templates {
		margin: 0;
		padding: 0;
		border: none;
		min-width: 0;
	}

	.template-grid {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(150px, 1fr));
		gap: 8px;
	}

	.template {
		position: relative;
		display: flex;
		flex-direction: column;
		gap: 4px;
		padding: 10px 12px;
		border: 1px solid var(--border);
		border-radius: var(--radius);
		background: var(--surface);
		cursor: pointer;
		transition: border-color 0.12s, background 0.12s;
	}

	.template:hover {
		border-color: var(--border-strong);
	}

	.template.selected {
		border-color: var(--accent);
		background: var(--accent-soft);
		box-shadow: 0 0 0 1px var(--accent);
	}

	.template:has(input:focus-visible) {
		box-shadow: var(--focus-ring);
	}

	.template input {
		position: absolute;
		opacity: 0;
		pointer-events: none;
	}

	.template-name {
		font-weight: 600;
	}

	.template-desc {
		color: var(--text-muted);
		font-size: var(--fs-xs);
		line-height: 1.5;
	}
</style>
