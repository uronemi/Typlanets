<script lang="ts">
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
	import Editor from '#lib/Editor.svelte';
	import FontManager from '#lib/components/FontManager.svelte';
	import { dialogs } from '#lib/ui/dialogs.svelte.ts';
	import { toast } from '#lib/ui/toast.svelte.ts';
	import { theme, type ThemePreference } from '#lib/ui/theme.svelte.ts';
	import { session } from '#lib/client/session.svelte.ts';
	import { sync } from '#lib/client/sync.svelte.ts';
	import { projectRepo, type ProjectFile } from '#lib/storage/index.ts';
	import {
		browserFileToProjectFile,
		deleteGlobalPreloadFile,
		listGlobalPreloadFiles,
		saveGlobalPreloadFile
	} from '#lib/preloadFiles.ts';
	import { normalizeProjectPath } from '#lib/paths.ts';
	import type { PublishedArtifactSummary } from '#lib/types/artifacts.ts';

	const sections = [
		{ id: 'account', label: 'アカウント' },
		{ id: 'sync', label: '同期' },
		{ id: 'appearance', label: '外観' },
		{ id: 'fonts', label: 'フォント' },
		{ id: 'templates', label: '共通テンプレート' },
		{ id: 'links', label: '公開中のリンク' },
		{ id: 'github', label: 'GitHub' }
	];

	let globalFiles = $state<ProjectFile[]>([]);
	let artifacts = $state<PublishedArtifactSummary[]>([]);
	let artifactsLoading = $state(true);
	let deletingSlug = $state<string | null>(null);
	let copiedSlug = $state<string | null>(null);
	let savingAutoPush = $state(false);
	let accountBusy = $state(false);

	let editing = $state<{ path: string; content: string } | null>(null);
	let uploadInput = $state<HTMLInputElement>();

	async function refreshGlobal() {
		try {
			globalFiles = await listGlobalPreloadFiles();
		} catch {}
	}

	async function loadArtifacts() {
		artifactsLoading = true;
		try {
			if (!session.state.authenticated) {
				artifacts = [];
				return;
			}
			const res = await fetch('/api/artifacts');
			if (!res.ok) throw new Error(`HTTP ${res.status}`);
			const data = (await res.json()) as { artifacts?: PublishedArtifactSummary[] };
			artifacts = data.artifacts ?? [];
		} catch {
			toast.error('公開中のリンクを取得できませんでした。');
		} finally {
			artifactsLoading = false;
		}
	}

	onMount(async () => {
		refreshGlobal();
		await session.load();
		loadArtifacts();
		sync.run({ prompt: true });
	});

	// 同期で共通テンプレートが変わったら読み直す
	$effect(() => {
		if (sync.dataVersion) untrack(refreshGlobal);
	});

	/* ---------------- アカウント ---------------- */

	async function logout() {
		accountBusy = true;
		try {
			await session.logout();
			artifacts = [];
			toast.info('ログアウトしました。');
		} catch {
			toast.error('ログアウトに失敗しました。');
		} finally {
			accountBusy = false;
		}
	}

	async function disconnect() {
		const ok = await dialogs.confirm({
			title: 'GitHub 連携を解除しますか？',
			message:
				'GitHub の認可を取り消し、すべての端末でログアウトします。プロジェクトと公開中のリンクは残ります。',
			confirmLabel: '連携を解除',
			danger: true
		});
		if (!ok) return;
		accountBusy = true;
		try {
			await session.disconnect();
			artifacts = [];
			toast.success('GitHub 連携を解除しました。');
		} catch {
			toast.error('連携の解除に失敗しました。');
		} finally {
			accountBusy = false;
		}
	}

	async function setDefaultAutoPush(e: Event) {
		const input = e.currentTarget as HTMLInputElement;
		const next = input.checked;
		savingAutoPush = true;
		try {
			const res = await fetch('/api/github/settings', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ defaultAutoPush: next })
			});
			if (!res.ok) throw new Error(`HTTP ${res.status}`);
			session.setDefaultAutoPush(next);
		} catch {
			input.checked = !next;
			toast.error('設定を保存できませんでした。');
		} finally {
			savingAutoPush = false;
		}
	}

	/* ---------------- 共通テンプレート ---------------- */

	function validatePath(current?: string) {
		return (raw: string) => {
			const path = normalizeProjectPath(raw);
			if (!path) return '使用できない文字が含まれているか、空です。';
			if (path !== current && globalFiles.some((f) => f.path === path)) return '同じ名前のファイルがすでにあります。';
			return null;
		};
	}

	async function createTemplate() {
		const raw = await dialogs.prompt({
			title: '共通テンプレートを作成',
			message: '全プロジェクトから #import で読み込めます。',
			label: 'ファイル名',
			defaultValue: 'template.typ',
			selectRange: [0, 8],
			confirmLabel: '作成',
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
		if (list.length > 0) toast.success(`${list.length} 件のファイルを追加しました。`);
	}

	async function saveEditing() {
		if (!editing) return;
		await saveGlobalPreloadFile({ path: editing.path, kind: 'text', content: editing.content, updatedAt: Date.now() });
		await refreshGlobal();
		editing = null;
		toast.success('保存しました。');
	}

	async function removeTemplate(path: string) {
		const ok = await dialogs.confirm({
			title: `「${path}」を削除しますか？`,
			message: `${sync.active ? '同期している他の端末からも削除されます。' : ''}読み込んでいるプロジェクトはコンパイルできなくなります。`,
			confirmLabel: '削除',
			danger: true
		});
		if (!ok) return;
		await deleteGlobalPreloadFile(path);
		await refreshGlobal();
	}

	/* ---------------- 公開中のリンク ---------------- */

	function isExpired(iso: string | null) {
		return Boolean(iso && Date.parse(iso) <= Date.now());
	}

	function formatDate(iso: string) {
		return new Date(iso).toLocaleString('ja-JP', {
			year: 'numeric',
			month: 'short',
			day: 'numeric',
			hour: '2-digit',
			minute: '2-digit'
		});
	}

	async function copyLink(slug: string) {
		try {
			await navigator.clipboard.writeText(`${location.origin}/v/${slug}`);
			copiedSlug = slug;
			setTimeout(() => {
				if (copiedSlug === slug) copiedSlug = null;
			}, 1500);
		} catch {
			toast.error('コピーできませんでした。');
		}
	}

	/** 公開停止したリンクをローカルのプロジェクトからも外す */
	async function clearLocalPublished(slug: string) {
		const summaries = await projectRepo.listProjects();
		for (const s of summaries) {
			const p = await projectRepo.getProject(s.id);
			if (p?.publishedArtifact?.slug === slug) {
				await projectRepo.saveProject({ ...p, publishedArtifact: undefined });
			}
		}
	}

	async function unpublish(item: PublishedArtifactSummary) {
		const ok = await dialogs.confirm({
			title: `「${item.title}」の公開を停止しますか？`,
			message: 'リンクは閲覧できなくなり、データはサーバーから削除されます。',
			confirmLabel: '公開を停止',
			danger: true
		});
		if (!ok) return;
		deletingSlug = item.slug;
		try {
			const res = await fetch(`/api/artifacts/${encodeURIComponent(item.slug)}`, { method: 'DELETE' });
			if (!res.ok) throw new Error(`HTTP ${res.status}`);
			artifacts = artifacts.filter((a) => a.slug !== item.slug);
			await clearLocalPublished(item.slug);
			toast.success(`「${item.title}」の公開を停止しました。`);
		} catch {
			toast.error('公開を停止できませんでした。');
		} finally {
			deletingSlug = null;
		}
	}
</script>

<svelte:head><title>設定 - Typlanets</title></svelte:head>

<div class="page">
	<nav class="side" aria-label="設定の項目">
		<h1>設定</h1>
		<ul>
			{#each sections as s (s.id)}
				<li><a href="#{s.id}">{s.label}</a></li>
			{/each}
		</ul>
	</nav>

	<div class="content">
		<section id="account" class="section">
			<header><h2>アカウント</h2></header>
			{#if !session.loaded}
				<div class="state"><Spinner /> 読み込み中…</div>
			{:else if session.state.authenticated}
				<div class="account">
					{#if session.state.avatarUrl}
						<img class="avatar" src={session.state.avatarUrl} alt="" width="44" height="44" />
					{/if}
					<div class="account-info">
						<p class="account-name">@{session.state.githubUsername ?? session.state.username}</p>
						<p class="muted">
							GitHub でサインインしています
							{#if !session.state.connected}<Badge tone="warning">認可の更新が必要</Badge>{/if}
						</p>
					</div>
					<div class="account-actions">
						{#if !session.state.connected}
							<Button variant="primary" icon={Github} href={session.loginUrl('/settings')}>再認可</Button>
						{/if}
						<Button icon={LogOut} onclick={logout} disabled={accountBusy}>ログアウト</Button>
					</div>
				</div>
				<div class="danger-zone">
					<div>
						<p class="dz-title">GitHub 連携を解除</p>
						<p class="muted">GitHub の認可を取り消し、すべての端末でログアウトします。</p>
					</div>
					<Button variant="danger-ghost" icon={Unlink} onclick={disconnect} disabled={accountBusy}>連携を解除</Button>
				</div>
			{:else}
				<div class="signin">
					<p class="muted">
						編集と PDF 書き出しはサインインなしで使えます。サインインすると端末間の同期、GitHub への Push、リンク共有が使えます。
					</p>
					<Button variant="primary" icon={Github} href={session.loginUrl('/settings')}>GitHub でサインイン</Button>
				</div>
			{/if}
		</section>

		<section id="sync" class="section">
			<header>
				<h2>同期</h2>
				<p class="muted">
					プロジェクト、共通テンプレート、一覧のフォルダを他の端末と同じ状態にします。同じものを別々に編集した場合は、新しい方で上書きされます。
				</p>
			</header>
			{#if session.state.authenticated}
				<label class="checkbox">
					<input
						type="checkbox"
						checked={sync.enabled === true}
						onchange={(e) => sync.setEnabled(e.currentTarget.checked)}
					/>
					<span>この端末で同期する</span>
				</label>
				<p class="field-hint">
					オンにすると、この端末のデータをサーバーに保存します。オフにしても、サーバーに保存済みのデータは残ります。
				</p>
				<div class="sync-status">
					<Button size="sm" icon={RefreshCw} loading={sync.running} disabled={!sync.active} onclick={() => sync.run()}>
						今すぐ同期
					</Button>
					{#if sync.lastSyncedAt}
						<span class="subtle">最終同期 {formatDate(new Date(sync.lastSyncedAt).toISOString())}</span>
					{/if}
				</div>
				{#if sync.error}<p class="sync-error" role="alert">{sync.error}</p>{/if}
			{:else}
				<p class="empty">サインインすると使えます。</p>
			{/if}
		</section>

		<section id="appearance" class="section">
			<header><h2>外観</h2></header>
			<div class="field">
				<span class="field-label">テーマ</span>
				<SegmentedControl
					label="テーマ"
					value={theme.preference}
					onChange={(v: ThemePreference) => theme.set(v)}
					options={[
						{ value: 'system', label: 'システム', icon: Monitor },
						{ value: 'light', label: 'ライト', icon: Sun },
						{ value: 'dark', label: 'ダーク', icon: Moon }
					]}
				/>
			</div>
		</section>

		<section id="fonts" class="section">
			<header><h2>フォント</h2></header>
			<FontManager />
		</section>

		<section id="templates" class="section">
			<header class="with-actions">
				<div>
					<h2>共通テンプレート</h2>
					<p class="muted">
						全プロジェクトから <code>#import "template.typ": *</code> のように読み込めます。{sync.active
							? '他の端末と同期します。'
							: 'このブラウザにだけ保存されます。'}
					</p>
				</div>
				<div class="actions">
					<input bind:this={uploadInput} type="file" multiple hidden onchange={uploadTemplates} />
					<Button size="sm" icon={Upload} onclick={() => uploadInput?.click()}>アップロード</Button>
					<Button size="sm" icon={FilePlus} onclick={createTemplate}>新規作成</Button>
				</div>
			</header>
			{#if globalFiles.length === 0}
				<p class="empty">共通テンプレートはまだありません。</p>
			{:else}
				<ul class="list">
					{#each globalFiles as f (f.path)}
						<li>
							<code class="path">{f.path}</code>
							<span class="subtle">{f.kind === 'text' ? 'テキスト' : f.mimeType}</span>
							<span class="grow"></span>
							{#if f.kind === 'text'}
								<IconButton icon={Pencil} label="{f.path} を編集" size="sm" onclick={() => (editing = { path: f.path, content: f.content })} />
							{/if}
							<IconButton icon={Trash2} label="{f.path} を削除" size="sm" tone="danger" onclick={() => removeTemplate(f.path)} />
						</li>
					{/each}
				</ul>
			{/if}
		</section>

		<section id="links" class="section">
			<header><h2>公開中のリンク</h2></header>
			{#if !session.state.authenticated}
				<p class="empty">共有リンクを発行・管理するにはサインインしてください。</p>
			{:else if artifactsLoading}
				<div class="state"><Spinner /> 読み込み中…</div>
			{:else if artifacts.length === 0}
				<p class="empty">公開中のリンクはありません。エディタの「共有」から発行できます。</p>
			{:else}
				<ul class="list">
					{#each artifacts as a (a.slug)}
						<li class="artifact">
							<div class="artifact-main">
								<a class="artifact-title" href="/v/{a.slug}" target="_blank" rel="noopener noreferrer">
									{a.title}<ExternalLink size={12} aria-hidden={true} />
								</a>
								<p class="subtle">
									{a.mode === 'slide' ? 'スライド' : 'ドキュメント'} · {a.pageCount} ページ · 更新 {formatDate(a.updatedAt)}
									{#if a.expiresAt}· {isExpired(a.expiresAt) ? '期限切れ' : `${formatDate(a.expiresAt)} まで`}{/if}
								</p>
							</div>
							{#if isExpired(a.expiresAt)}<Badge tone="danger">期限切れ</Badge>{/if}
							{#if a.allowPdfDownload}<Badge>PDF 可</Badge>{/if}
							<IconButton
								icon={copiedSlug === a.slug ? Check : Copy}
								label="リンクをコピー"
								size="sm"
								onclick={() => copyLink(a.slug)}
							/>
							<Button size="sm" variant="danger-ghost" loading={deletingSlug === a.slug} onclick={() => unpublish(a)}>
								公開停止
							</Button>
						</li>
					{/each}
				</ul>
			{/if}
		</section>

		<section id="github" class="section">
			<header><h2>GitHub</h2></header>
			{#if session.state.authenticated}
				<label class="checkbox">
					<input
						type="checkbox"
						checked={session.state.defaultAutoPush}
						disabled={savingAutoPush}
						onchange={setDefaultAutoPush}
					/>
					<span>エディタを閉じたときに自動で Push する</span>
				</label>
				<p class="field-hint">プロジェクトごとに変更できます。</p>
			{:else}
				<p class="empty">サインインすると使えます。</p>
			{/if}
		</section>
	</div>
</div>

<Modal open={Boolean(editing)} title={editing?.path ?? ''} size="lg" onClose={() => (editing = null)}>
	{#if editing}
		<div class="template-editor">
			<Editor value={editing.content} onchange={(v) => editing && (editing.content = v)} label="{editing.path} のソースコード" />
		</div>
	{/if}
	{#snippet footer()}
		<Button onclick={() => (editing = null)}>キャンセル</Button>
		<Button variant="primary" onclick={saveEditing}>保存</Button>
	{/snippet}
</Modal>

<style>
	.sync-status {
		display: flex;
		align-items: center;
		gap: 10px;
	}

	.sync-error {
		color: var(--danger);
		font-size: var(--fs-sm);
	}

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

	.account {
		display: flex;
		align-items: center;
		gap: 14px;
		flex-wrap: wrap;
	}

	.avatar {
		border-radius: 50%;
		border: 1px solid var(--border);
	}

	.account-info {
		flex: 1;
		min-width: 180px;
	}

	.account-name {
		font-weight: 600;
		font-size: var(--fs-lg);
	}

	.account-info .muted {
		display: flex;
		align-items: center;
		gap: 8px;
	}

	.account-actions {
		display: flex;
		gap: 8px;
	}

	.danger-zone {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 16px;
		padding: 12px 16px;
		border: 1px solid color-mix(in srgb, var(--danger) 30%, var(--border));
		border-radius: var(--radius);
		flex-wrap: wrap;
	}

	.dz-title {
		font-weight: 600;
	}

	.signin {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: 12px;
		max-width: 620px;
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

	.artifact-main {
		flex: 1;
		min-width: 0;
	}

	.artifact-title {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		color: var(--text);
		font-weight: 600;
	}

	.artifact-title :global(svg) {
		color: var(--text-subtle);
	}

	.artifact-main p {
		font-size: var(--fs-sm);
	}

	.empty,
	.state {
		color: var(--text-muted);
	}

	.state {
		display: flex;
		align-items: center;
		gap: 8px;
	}

	.template-editor {
		height: 55vh;
		border: 1px solid var(--border);
		border-radius: var(--radius);
		overflow: hidden;
	}
</style>
