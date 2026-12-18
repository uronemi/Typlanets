<script lang="ts">
	import { t, dateLocale } from '#lib/ui/i18n.svelte.ts';
	import { onMount, untrack } from 'svelte';
	import {
		Copy,
		ExternalLink,
		FilePlus,
		LogOut,
		Monitor,
		Moon,
		Pencil,
		RefreshCw,
		Sun,
		Trash2,
		Unlink,
		Upload,
		Check
	} from '@lucide/svelte';
	import Github from '#lib/ui/GitHubIcon.svelte';
	import Button from '#lib/ui/Button.svelte';
	import IconButton from '#lib/ui/IconButton.svelte';
	import Badge from '#lib/ui/Badge.svelte';
	import Modal from '#lib/ui/Modal.svelte';
	import Spinner from '#lib/ui/Spinner.svelte';
	import SegmentedControl from '#lib/ui/SegmentedControl.svelte';
	import Editor from '#lib/components/Editor.svelte';
	import { dialogs } from '#lib/ui/dialogs.svelte.ts';
	import { toast } from '#lib/ui/toast.svelte.ts';
	import { theme, type ThemePreference } from '#lib/ui/theme.svelte.ts';
	import { open } from '@tauri-apps/plugin-dialog';
	import { getVersion } from '@tauri-apps/api/app';
	import { checkForUpdate, installUpdate, type UpdateCheck } from '#lib/client/updater.ts';
	import { defaultLibraryDir, getLibraryDir, setLibraryDir, type ProjectFile } from '#lib/storage/index.ts';
	import {
		browserFileToProjectFile,
		deleteGlobalPreloadFile,
		listGlobalPreloadFiles,
		saveGlobalPreloadFile
	} from '#lib/preloadFiles.ts';
	import { normalizeProjectPath } from '#lib/paths.ts';

	const sections = $derived([
		{ id: 'storage', label: t('保存先') },
		{ id: 'appearance', label: t('外観') },
		{ id: 'fonts', label: t('フォント') },
		{ id: 'templates', label: t('共通テンプレート') },
		{ id: 'update', label: t('アプリの更新') }
	]);

	let globalFiles = $state<ProjectFile[]>([]);
	let editing = $state<{ path: string; content: string } | null>(null);
	let uploadInput = $state<HTMLInputElement>();

	async function refreshGlobal() {
		try {
			globalFiles = await listGlobalPreloadFiles();
		} catch {}
	}

	let appVersion = $state('');
	let updateState = $state<UpdateCheck | null>(null);
	let checking = $state(false);
	let installing = $state(false);
	let progress = $state<number | null>(0);

	async function checkUpdate() {
		checking = true;
		updateState = await checkForUpdate();
		checking = false;
	}

	async function install() {
		if (updateState?.status !== 'available' || installing) return;
		installing = true;
		progress = 0;
		try {
			// 成功するとアプリが再起動する
			await installUpdate(updateState.update, (r) => (progress = r));
		} catch (e) {
			toast.error(t`更新に失敗しました: ${String(e)}`);
			installing = false;
		}
	}

	let libraryDir = $state('');
	let isDefaultLibrary = $state(true);

	async function refreshLibrary() {
		try {
			libraryDir = await getLibraryDir();
			isDefaultLibrary = libraryDir === (await defaultLibraryDir());
		} catch {}
	}

	async function chooseLibrary() {
		const picked = await open({ directory: true, multiple: false, defaultPath: libraryDir || undefined });
		if (typeof picked !== 'string') return;
		await setLibraryDir(picked);
		await refreshLibrary();
		toast.success(t('保存先を変更しました。これから作るプロジェクトに適用されます。'));
	}

	async function resetLibrary() {
		await setLibraryDir(null);
		await refreshLibrary();
	}

	onMount(() => {
		refreshGlobal();
		refreshLibrary();
		getVersion().then((v) => (appVersion = v)).catch(() => {});
	});

	/* ---------------- 共通テンプレート ---------------- */

	function validatePath(current?: string) {
		return (raw: string) => {
			const path = normalizeProjectPath(raw);
			if (!path) return t('使用できない文字が含まれているか、空です。');
			if (path !== current && globalFiles.some((f) => f.path === path)) return t('同じ名前のファイルがすでにあります。');
			return null;
		};
	}

	async function createTemplate() {
		const raw = await dialogs.prompt({
			title: t('共通テンプレートを作成'),
			message: t('全プロジェクトから #import で読み込めます。'),
			label: t('ファイル名'),
			defaultValue: 'template.typ',
			selectRange: [0, 8],
			confirmLabel: t('作成'),
			validate: validatePath()
		});
		if (raw === null) return;
		const path = normalizeProjectPath(raw)!;
		const content = '';
		await saveGlobalPreloadFile({ path, kind: 'text', content, updatedAt: Date.now() });
		await refreshGlobal();
		editing = { path, content };
	}

	async function uploadTemplates(e: Event) {
		const input = e.currentTarget as HTMLInputElement;
		const list = Array.from(input.files ?? []);
		input.value = '';
		for (const f of list) {
			const path = normalizeProjectPath(f.name);
			if (!path) continue;
			await saveGlobalPreloadFile(await browserFileToProjectFile(f, path));
		}
		await refreshGlobal();
		if (list.length > 0) toast.success(t`${list.length} 件のファイルを追加しました。`);
	}

	async function saveEditing() {
		if (!editing) return;
		await saveGlobalPreloadFile({ path: editing.path, kind: 'text', content: editing.content, updatedAt: Date.now() });
		await refreshGlobal();
		editing = null;
		toast.success(t('保存しました。'));
	}

	async function removeTemplate(path: string) {
		const ok = await dialogs.confirm({
			title: t`「${path}」を削除しますか？`,
			message: t('読み込んでいるプロジェクトはコンパイルできなくなります。'),
			confirmLabel: t('削除'),
			danger: true
		});
		if (!ok) return;
		await deleteGlobalPreloadFile(path);
		await refreshGlobal();
	}

</script>

<svelte:head><title>{t('設定 - Typlanets')}</title></svelte:head>

<div class="page">
	<nav class="side" aria-label={t('設定の項目')}>
		<h1>{t('設定')}</h1>
		<ul>
			{#each sections as s (s.id)}
				<li><a href="#{s.id}">{s.label}</a></li>
			{/each}
		</ul>
	</nav>

	<div class="content">
		<section id="storage" class="section">
			<header><h2>{t('保存先')}</h2></header>
			<div class="field">
				<span class="field-label">{t('新規プロジェクトの保存先')}</span>
				<code class="path">{libraryDir}</code>
				<p class="subtle">
					{t('これから作るプロジェクトのフォルダがここに作られます。既存のプロジェクトは移動しません。iCloud Drive や Dropbox の同期フォルダを指定すると、巨大なファイルや .git の同期に注意が必要です。')}
				</p>
				<div class="actions">
					<Button size="sm" onclick={chooseLibrary}>{t('変更…')}</Button>
					{#if !isDefaultLibrary}<Button size="sm" variant="ghost" onclick={resetLibrary}>{t('既定に戻す')}</Button>{/if}
				</div>
			</div>
		</section>

		<section id="appearance" class="section">
			<header><h2>{t('外観')}</h2></header>
			<div class="field">
				<span class="field-label">{t('テーマ')}</span>
				<SegmentedControl
					label={t('テーマ')}
					value={theme.preference}
					onChange={(v: ThemePreference) => theme.set(v)}
					options={[
						{ value: 'system', label: t('システム'), icon: Monitor },
						{ value: 'light', label: t('ライト'), icon: Sun },
						{ value: 'dark', label: t('ダーク'), icon: Moon }
					]}
				/>
			</div>
		</section>

		<section id="fonts" class="section">
			<header><h2>{t('フォント')}</h2></header>
			<p class="subtle">{t('Mac / Windows にインストール済みのフォントがそのまま使えます。プロジェクト内の fonts/ フォルダにも対応予定です。')}</p>
		</section>

		<section id="templates" class="section">
			<header class="with-actions">
				<div>
					<h2>{t('共通テンプレート')}</h2>
					<p class="muted">
						{t('全プロジェクトから')} <code>#import "template.typ": *</code>{t('のように読み込めます。')}
						{t('このアプリにだけ保存されます。')}
					</p>
				</div>
				<div class="actions">
					<input bind:this={uploadInput} type="file" multiple hidden onchange={uploadTemplates} />
					<Button size="sm" icon={Upload} onclick={() => uploadInput?.click()}>{t('アップロード')}</Button>
					<Button size="sm" icon={FilePlus} onclick={createTemplate}>{t('新規作成')}</Button>
				</div>
			</header>
			{#if globalFiles.length === 0}
				<p class="empty">{t('共通テンプレートはまだありません。')}</p>
			{:else}
				<ul class="list">
					{#each globalFiles as f (f.path)}
						<li>
							<code class="path">{f.path}</code>
							<span class="subtle">{f.kind === 'text' ? t('テキスト') : f.mimeType}</span>
							<span class="grow"></span>
							{#if f.kind === 'text'}
								<IconButton icon={Pencil} label={t`${f.path} を編集`} size="sm" onclick={() => (editing = { path: f.path, content: f.content })} />
							{/if}
							<IconButton icon={Trash2} label={t`${f.path} を削除`} size="sm" tone="danger" onclick={() => removeTemplate(f.path)} />
						</li>
					{/each}
				</ul>
			{/if}
		</section>

		<section id="update" class="section">
			<header><h2>{t('アプリの更新')}</h2></header>
			<div class="field">
				<span class="field-label">{t('現在のバージョン')}</span>
				<code class="path">{appVersion || '—'}</code>
				<div class="actions">
					<Button size="sm" onclick={checkUpdate} disabled={checking || installing}>{checking ? t('確認しています…') : t('更新を確認')}</Button>
					{#if updateState?.status === 'available'}
						<Button size="sm" onclick={install} disabled={installing}>
							{installing ? (progress === null ? t('ダウンロード中…') : t`ダウンロード中… ${Math.round((progress ?? 0) * 100)}%`) : t`バージョン ${updateState.version} に更新して再起動`}
						</Button>
					{/if}
				</div>
				{#if updateState?.status === 'latest'}
					<p class="subtle">{t('最新のバージョンです。')}</p>
				{:else if updateState?.status === 'available' && updateState.notes}
					<p class="subtle">{updateState.notes}</p>
				{:else if updateState?.status === 'error'}
					<p class="subtle">{t('更新を確認できませんでした。配布先や公開鍵がまだ設定されていない可能性があります。')}<br />{updateState.message}</p>
				{/if}
			</div>
		</section>

	</div>
</div>

<Modal open={Boolean(editing)} title={editing?.path ?? ''} size="lg" onClose={() => (editing = null)}>
	{#if editing}
		<div class="template-editor">
			<Editor value={editing.content} onchange={(v) => editing && (editing.content = v)} label={t`${editing.path} のソースコード`} />
		</div>
	{/if}
	{#snippet footer()}
		<Button onclick={() => (editing = null)}>{t('キャンセル')}</Button>
		<Button variant="primary" onclick={saveEditing}>{t('保存')}</Button>
	{/snippet}
</Modal>

<style>
	.page {
		display: grid;
		grid-template-columns: 200px 1fr;
		gap: 40px;
		width: min(1040px, calc(100% - 32px));
		margin: 0 auto;
		padding: 28px 0 80px;
	}

	.side {
		position: sticky;
		top: calc(var(--header-h) + 28px);
		align-self: start;
	}

	.side h1 {
		font-size: var(--fs-xl);
		margin-bottom: 16px;
	}

	.side ul {
		margin: 0;
		padding: 0;
		list-style: none;
		display: flex;
		flex-direction: column;
		gap: 2px;
	}

	.side a {
		display: block;
		padding: 6px 10px;
		border-radius: var(--radius);
		color: var(--text-muted);
		text-decoration: none;
	}

	.side a:hover {
		background: var(--surface-2);
		color: var(--text);
	}

	@media (max-width: 760px) {
		.page {
			grid-template-columns: 1fr;
			gap: 16px;
		}
		.side {
			position: static;
		}
		.side ul {
			flex-direction: row;
			flex-wrap: wrap;
		}
	}

	.content {
		display: flex;
		flex-direction: column;
		min-width: 0;
	}

	.path {
		display: block;
		padding: 6px 10px;
		border-radius: var(--radius);
		background: var(--surface-2);
		font-size: 12px;
		word-break: break-all;
	}

	.actions {
		display: flex;
		gap: 8px;
		margin-top: 8px;
	}

	.section {
		display: flex;
		flex-direction: column;
		gap: 14px;
		padding: 28px 0;
		border-bottom: 1px solid var(--border);
		scroll-margin-top: calc(var(--header-h) + 16px);
	}

	.section:first-child {
		padding-top: 4px;
	}

	.section:last-child {
		border-bottom: none;
	}

	h2 {
		font-size: var(--fs-lg);
	}

	.with-actions {
		display: flex;
		justify-content: space-between;
		align-items: flex-start;
		gap: 16px;
		flex-wrap: wrap;
	}

	.with-actions p {
		margin-top: 4px;
		max-width: 560px;
	}

	.actions {
		display: flex;
		gap: 6px;
	}

	.list {
		margin: 0;
		padding: 0;
		list-style: none;
		border: 1px solid var(--border);
		border-radius: var(--radius);
		background: var(--surface);
	}

	.list li {
		display: flex;
		align-items: center;
		gap: 10px;
		padding: 8px 8px 8px 14px;
		border-bottom: 1px solid var(--border);
	}

	.list li:last-child {
		border-bottom: none;
	}

	.path {
		font-weight: 500;
	}

	.grow {
		flex: 1;
	}

	.empty,
	.template-editor {
		height: 55vh;
		border: 1px solid var(--border);
		border-radius: var(--radius);
		overflow: hidden;
	}
</style>
