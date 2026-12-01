<script lang="ts">
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import {
		BUILTIN_FONTS,
		DISTRIBUTED_FONTS,
		type DistributedFontEntry
	} from '../../lib/fontCatalog';
	import {
		syncResidentFontsWithCloud,
		addUserFont,
		deleteUserFont,
		installDistributedFont,
		uninstallDistributedFont,
		type UserFont
	} from '../../lib/userFonts';
	import {
		listGlobalPreloadFiles,
		saveGlobalPreloadFile,
		deleteGlobalPreloadFile,
		browserFileToProjectFile
	} from '../../lib/preloadFiles';
	import type { ProjectFile } from '../../lib/storage/types';
	import type { PublishedArtifactSummary } from '../../lib/types/artifacts';

	interface GitHubStatus {
		connected: boolean;
		githubUsername: string | null;
		avatarUrl: string | null;
		defaultAutoPush: boolean;
	}

	let githubStatus = $state<GitHubStatus>({
		connected: false,
		githubUsername: null,
		avatarUrl: null,
		defaultAutoPush: false
	});
	let githubLoading = $state(true);
	let githubBusy = $state(false);
	let notice = $state<{ type: 'success' | 'error'; message: string } | null>(null);

	let userFonts = $state<UserFont[]>([]);
	let installingCatalogId = $state<string | null>(null);
	let defaultFontFamily = $state<string | null>(null);
	let customFontInput = $state('');
	let fontSettingBusy = $state(false);

	// 共通プリロードファイル（全プロジェクト対象・GitHub Push対象外）
	let globalPreloadFiles = $state<ProjectFile[]>([]);
	let editingPreloadPath = $state<string | null>(null);
	let editingPreloadContent = $state('');

	// 公開済み生成物リンク管理（Step 29B Phase 5）
	let publishedArtifacts = $state<PublishedArtifactSummary[]>([]);
	let artifactsLoading = $state(true);
	let artifactsUnauthorized = $state(false);
	let copiedArtifactSlug = $state<string | null>(null);
	let deletingArtifactSlug = $state<string | null>(null);

	const MAX_FILE_BYTES = 15 * 1024 * 1024;
	const MAX_TOTAL_BYTES = 100 * 1024 * 1024;

	const installedCatalogIds = $derived.by(() => {
		const set = new Set<string>();
		for (const f of userFonts) {
			if (f.source === 'catalog' && f.catalogId) {
				set.add(f.catalogId);
			}
		}
		return set;
	});

	const localUserFonts = $derived(userFonts.filter((f) => f.source !== 'catalog'));

	const localFontFamilies = $derived.by(() => {
		const seen = new Set<string>();
		const list: string[] = [];
		for (const f of localUserFonts) {
			if (!seen.has(f.family)) {
				seen.add(f.family);
				list.push(f.family);
			}
		}
		return list;
	});

	const knownFamilies = $derived.by(() => {
		const set = new Set<string>();
		for (const b of BUILTIN_FONTS) set.add(b.family);
		for (const d of DISTRIBUTED_FONTS) set.add(d.family);
		for (const fam of localFontFamilies) set.add(fam);
		return set;
	});

	const selectedPresetValue = $derived.by(() => {
		if (!defaultFontFamily) return '';
		return knownFamilies.has(defaultFontFamily) ? defaultFontFamily : '__custom__';
	});

	// UserFont 型定義（userFonts.ts）の f.size を使用
	const totalLocalBytes = $derived(
		localUserFonts.reduce((acc, f) => acc + (f.size ?? f.bytes?.byteLength ?? 0), 0)
	);

	function formatBytes(bytes: number): string {
		if (bytes < 1024) return `${bytes} B`;
		if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
		return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
	}

	function formatDateTime(iso: string): string {
		const d = new Date(iso);
		if (Number.isNaN(d.getTime())) return iso;
		return d.toLocaleString('ja-JP', {
			year: 'numeric',
			month: '2-digit',
			day: '2-digit',
			hour: '2-digit',
			minute: '2-digit'
		});
	}

	function isArtifactExpired(expiresAt: string | null): boolean {
		if (!expiresAt) return false;
		const ts = Date.parse(expiresAt);
		return !Number.isNaN(ts) && ts <= Date.now();
	}

	function formatGitHubError(code: string): string {
		switch (code) {
			case 'invalid_state':
				return 'GitHub 認証の検証に失敗しました。もう一度お試しください。';
			case 'token_exchange_failed':
				return 'GitHub からのアクセストークン取得に失敗しました。';
			case 'user_fetch_failed':
				return 'GitHub ユーザー情報の取得に失敗しました。';
			default:
				return `GitHub 連携に失敗しました (${code})`;
		}
	}

	async function loadGitHubStatus() {
		try {
			const res = await fetch('/api/github/status');
			if (!res.ok) throw new Error(`HTTP ${res.status}`);
			githubStatus = (await res.json()) as GitHubStatus;
		} catch {
			notice = { type: 'error', message: 'GitHub 連携状態の取得に失敗しました。' };
		} finally {
			githubLoading = false;
		}
	}

	async function loadUserSettings() {
		try {
			const res = await fetch('/api/user/settings');
			if (!res.ok) return;
			const data = (await res.json()) as { defaultFontFamily?: string | null };
			defaultFontFamily = data.defaultFontFamily ?? null;
			if (defaultFontFamily && !knownFamilies.has(defaultFontFamily)) {
				customFontInput = defaultFontFamily;
			}
		} catch {}
	}

	async function refreshUserFonts() {
		try {
			userFonts = await syncResidentFontsWithCloud();
		} catch {}
	}

	async function refreshGlobalPreload() {
		try {
			globalPreloadFiles = await listGlobalPreloadFiles();
		} catch {}
	}

	async function loadPublishedArtifacts() {
		artifactsLoading = true;
		try {
			const res = await fetch('/api/artifacts');
			if (res.status === 401) {
				artifactsUnauthorized = true;
				publishedArtifacts = [];
				return;
			}
			if (!res.ok) {
				throw new Error(`HTTP ${res.status}`);
			}
			artifactsUnauthorized = false;
			const data = (await res.json()) as { artifacts?: PublishedArtifactSummary[] };
			publishedArtifacts = Array.isArray(data.artifacts) ? data.artifacts : [];
		} catch {
			notice = { type: 'error', message: '公開済み生成物リンク一覧の取得に失敗しました。' };
		} finally {
			artifactsLoading = false;
		}
	}

	/**
	 * 公開停止した slug がローカル IndexedDB 内のプロジェクトに紐づいていれば解除する
	 */
	async function clearLocalProjectArtifactBySlug(slug: string): Promise<void> {
		if (typeof indexedDB === 'undefined') return;
		await new Promise<void>((resolve) => {
			const req = indexedDB.open('typst-editor-projects');
			req.onerror = () => resolve();
			req.onsuccess = () => {
				const db = req.result;
				const storeNames = Array.from(db.objectStoreNames);
				if (storeNames.length === 0) {
					db.close();
					resolve();
					return;
				}
				try {
					const tx = db.transaction(storeNames, 'readwrite');
					for (const name of storeNames) {
						const store = tx.objectStore(name);
						const cursorReq = store.openCursor();
						cursorReq.onsuccess = () => {
							const cursor = cursorReq.result;
							if (!cursor) return;
							const val = cursor.value as { publishedArtifact?: { slug?: string } } | null;
							if (val && typeof val === 'object' && val.publishedArtifact?.slug === slug) {
								const next = { ...val };
								delete next.publishedArtifact;
								cursor.update(next);
							}
							cursor.continue();
						};
					}
					tx.oncomplete = () => {
						db.close();
						resolve();
					};
					tx.onerror = () => {
						db.close();
						resolve();
					};
				} catch {
					db.close();
					resolve();
				}
			};
		});
	}

	onMount(async () => {
		const params = new URLSearchParams(window.location.search);
		const connectedParam = params.get('github_connected');
		const errorParam = params.get('github_error');

		if (connectedParam === '1') {
			notice = { type: 'success', message: 'GitHub アカウントと連携しました。' };
			await goto('/settings', { replaceState: true });
		} else if (errorParam) {
			notice = { type: 'error', message: formatGitHubError(errorParam) };
			await goto('/settings', { replaceState: true });
		}

		await Promise.all([
			loadGitHubStatus(),
			refreshUserFonts(),
			refreshGlobalPreload(),
			loadUserSettings(),
			loadPublishedArtifacts()
		]);
	});

	async function handleDisconnectGitHub() {
		if (!confirm('GitHub との連携を解除しますか？')) return;
		githubBusy = true;
		notice = null;
		try {
			const res = await fetch('/api/auth/github/logout', { method: 'POST' });
			if (!res.ok) throw new Error(`HTTP ${res.status}`);
			await loadGitHubStatus();
			publishedArtifacts = [];
			artifactsUnauthorized = true;
			notice = { type: 'success', message: 'GitHub との連携を解除しました。' };
		} catch {
			notice = { type: 'error', message: 'GitHub との連携解除に失敗しました。' };
		} finally {
			githubBusy = false;
		}
	}

	async function handleToggleDefaultAutoPush(e: Event) {
		const input = e.currentTarget as HTMLInputElement;
		const next = input.checked;
		githubBusy = true;
		notice = null;
		try {
			const res = await fetch('/api/github/settings', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ defaultAutoPush: next })
			});
			if (!res.ok) throw new Error(`HTTP ${res.status}`);
			const data = (await res.json()) as { defaultAutoPush: boolean };
			githubStatus = { ...githubStatus, defaultAutoPush: data.defaultAutoPush };
		} catch {
			input.checked = githubStatus.defaultAutoPush;
			notice = { type: 'error', message: 'デフォルト自動 Push 設定の保存に失敗しました。' };
		} finally {
			githubBusy = false;
		}
	}

	async function handleInstallCatalogFont(entry: DistributedFontEntry) {
		if (installingCatalogId) return;
		installingCatalogId = entry.id;
		notice = null;
		try {
			await installDistributedFont(entry);
			await refreshUserFonts();
			notice = {
				type: 'success',
				message: `「${entry.label}」（${entry.family}）を取得して常駐フォントに追加しました。`
			};
		} catch (err) {
			notice = {
				type: 'error',
				message: err instanceof Error ? err.message : `フォントの取得に失敗しました: ${String(err)}`
			};
		} finally {
			installingCatalogId = null;
		}
	}

	async function handleUninstallCatalogFont(entry: DistributedFontEntry) {
		notice = null;
		try {
			await uninstallDistributedFont(entry.id);
			await refreshUserFonts();
			notice = { type: 'success', message: `「${entry.label}」を解除しました。` };
		} catch (err) {
			notice = { type: 'error', message: `削除に失敗しました: ${String(err)}` };
		}
	}

	async function handleFontUpload(e: Event) {
		const input = e.currentTarget as HTMLInputElement;
		const file = input.files?.[0];
		input.value = '';
		if (!file) return;

		notice = null;
		const lower = file.name.toLowerCase();
		if (!lower.endsWith('.ttf') && !lower.endsWith('.otf')) {
			notice = { type: 'error', message: '対応形式は .ttf または .otf のみです。' };
			return;
		}
		if (file.size > MAX_FILE_BYTES) {
			notice = { type: 'error', message: '1ファイルあたりの上限（15 MB）を超えています。' };
			return;
		}
		if (totalLocalBytes + file.size > MAX_TOTAL_BYTES) {
			notice = { type: 'error', message: '合計保存容量の上限（100 MB）を超えています。' };
			return;
		}

		try {
			const added = await addUserFont(file, 'latin');
			await refreshUserFonts();
			notice = {
				type: 'success',
				message: `「${added.family}」を追加しました。`
			};
		} catch (err) {
			notice = { type: 'error', message: `追加に失敗しました: ${String(err)}` };
		}
	}

	async function handleDeleteLocalFont(id: string) {
		notice = null;
		await deleteUserFont(id);
		await refreshUserFonts();
	}

	async function saveDefaultFontFamily(nextFamily: string | null) {
		fontSettingBusy = true;
		notice = null;
		try {
			const res = await fetch('/api/user/settings', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ defaultFontFamily: nextFamily })
			});
			const data = (await res.json().catch(() => ({}))) as {
				ok?: boolean;
				defaultFontFamily?: string | null;
				error?: string;
			};
			if (!res.ok || data.ok === false) {
				throw new Error(data.error || `HTTP ${res.status}`);
			}
			defaultFontFamily = data.defaultFontFamily ?? null;
			notice = {
				type: 'success',
				message: defaultFontFamily
					? `新規プロジェクトのデフォルトフォントを「${defaultFontFamily}」に設定しました。`
					: 'デフォルトフォント設定を標準（未指定）に戻しました。'
			};
		} catch (err) {
			notice = {
				type: 'error',
				message: err instanceof Error ? err.message : 'デフォルトフォント設定の保存に失敗しました。'
			};
		} finally {
			fontSettingBusy = false;
		}
	}

	async function handleSelectDefaultFont(e: Event) {
		const select = e.currentTarget as HTMLSelectElement;
		const val = select.value;
		if (val === '__custom__') {
			customFontInput = customFontInput.trim() || defaultFontFamily || '';
			return;
		}
		customFontInput = '';
		await saveDefaultFontFamily(val || null);
	}

	async function handleSaveCustomFont(e: SubmitEvent) {
		e.preventDefault();
		await saveDefaultFontFamily(customFontInput.trim() || null);
	}

	// --- 共通プリロードファイル操作 ---
	async function handleCreateGlobalPreload() {
		const raw = prompt(
			'共通テンプレートのパスを入力（例: template.typ や common/header.typ）',
			'template.typ'
		);
		if (!raw) return;
		const path = raw.trim().replace(/^\/+/, '');
		if (!path) return;

		await saveGlobalPreloadFile({
			path,
			kind: 'text',
			content: '// 全プロジェクトで #import 可能（GitHub Push 対象外）\n',
			updatedAt: Date.now()
		});
		await refreshGlobalPreload();
		editingPreloadPath = path;
		editingPreloadContent = '// 全プロジェクトで #import 可能（GitHub Push 対象外）\n';
	}

	async function handleUploadGlobalPreload(e: Event) {
		const input = e.currentTarget as HTMLInputElement;
		const files = input.files;
		if (!files || files.length === 0) return;

		for (const f of Array.from(files)) {
			const pf = await browserFileToProjectFile(f);
			await saveGlobalPreloadFile(pf);
		}
		input.value = '';
		await refreshGlobalPreload();
		notice = { type: 'success', message: '共通プリロードファイルを追加しました。' };
	}

	function openEditGlobalPreload(file: ProjectFile) {
		if (file.kind !== 'text') return;
		editingPreloadPath = file.path;
		editingPreloadContent = file.content;
	}

	async function saveEditingGlobalPreload() {
		if (!editingPreloadPath) return;
		await saveGlobalPreloadFile({
			path: editingPreloadPath,
			kind: 'text',
			content: editingPreloadContent,
			updatedAt: Date.now()
		});
		await refreshGlobalPreload();
		notice = { type: 'success', message: `「${editingPreloadPath}」を保存しました。` };
		editingPreloadPath = null;
	}

	async function handleDeleteGlobalPreload(path: string) {
		if (!confirm(`共通プリロードファイル「${path}」を削除しますか？`)) return;
		await deleteGlobalPreloadFile(path);
		if (editingPreloadPath === path) editingPreloadPath = null;
		await refreshGlobalPreload();
	}

	// --- 公開済み生成物リンク管理操作 ---
	async function handleCopyArtifactUrl(slug: string) {
		const shareUrl = `${window.location.origin}/v/${slug}`;
		try {
			await navigator.clipboard.writeText(shareUrl);
			copiedArtifactSlug = slug;
			setTimeout(() => {
				if (copiedArtifactSlug === slug) {
					copiedArtifactSlug = null;
				}
			}, 2000);
		} catch {
			notice = { type: 'error', message: 'URL のクリップボードへのコピーに失敗しました。' };
		}
	}

	async function handleUnpublishArtifact(item: PublishedArtifactSummary) {
		if (deletingArtifactSlug) return;
		if (
			!confirm(
				`「${item.title}」の公開を停止しますか？\n閲覧専用リンク（/v/${item.slug}）およびサーバー上の公開アセットが削除されます。`
			)
		) {
			return;
		}

		deletingArtifactSlug = item.slug;
		notice = null;
		try {
			const res = await fetch(`/api/artifacts/${encodeURIComponent(item.slug)}`, {
				method: 'DELETE'
			});
			if (!res.ok) {
				throw new Error(`HTTP ${res.status}`);
			}
			publishedArtifacts = publishedArtifacts.filter((a) => a.slug !== item.slug);
			await clearLocalProjectArtifactBySlug(item.slug);
			notice = { type: 'success', message: `「${item.title}」の公開を停止しました。` };
		} catch {
			notice = { type: 'error', message: `「${item.title}」の公開停止に失敗しました。` };
		} finally {
			deletingArtifactSlug = null;
		}
	}
</script>

<svelte:head>
	<title>ユーザー設定 - typlanets</title>
</svelte:head>

<div class="settings-container">
	<header class="page-header">
		<h1>ユーザー設定</h1>
		<p class="subtitle">
			アカウント、マイ常駐フォント、共通テンプレート、公開済みリンク、GitHub 連携を管理します。
		</p>
	</header>

	{#if notice}
		<div class="notice" class:notice-error={notice.type === 'error'}>
			<span>{notice.message}</span>
			<button
				type="button"
				class="notice-close"
				onclick={() => (notice = null)}
				aria-label="通知を閉じる"
			>
				×
			</button>
		</div>
	{/if}

	<!-- 1. アカウント情報 -->
	<section class="card">
		<h2>アカウント情報</h2>
		{#if githubLoading}
			<p class="muted">アカウント状態を確認中...</p>
		{:else if githubStatus.connected}
			<div class="account-row">
				<div class="account-profile">
					{#if githubStatus.avatarUrl}
						<img
							src={githubStatus.avatarUrl}
							alt={githubStatus.githubUsername ?? 'GitHub'}
							class="profile-avatar"
						/>
					{/if}
					<div>
						<div class="profile-name">@{githubStatus.githubUsername}</div>
						<div class="profile-handle">GitHub アカウント連携済み</div>
					</div>
				</div>
				<button
					type="button"
					class="btn btn-danger"
					disabled={githubBusy}
					onclick={handleDisconnectGitHub}
				>
					連携解除 / サインアウト
				</button>
			</div>
		{:else}
			<div class="account-row">
				<p class="muted">
					GitHub アカウントを連携すると、プロジェクトをリポジトリへ Push できます。
				</p>
				<a
					href="/api/auth/github/login"
					data-sveltekit-reload
					data-sveltekit-preload-data="off"
					class="btn btn-primary"
				>
					GitHub でサインイン
				</a>
			</div>
		{/if}
	</section>

	<!-- 2. 共通プリロードファイル（全プロジェクト対象・Push対象外） -->
	<section class="card">
		<h2>共通プリロードテンプレート（GitHub Push 対象外）</h2>
		<p class="section-desc">
			ここに置いたファイルは、すべてのプロジェクトのコンパイル時にルート直下（例:
			<code>#import "template.typ": *</code>）へ自動マウントされます。GitHub への Push には含まれません。
		</p>

		<div class="upload-bar" style="margin-top: 12px;">
			<button type="button" class="btn btn-secondary" onclick={handleCreateGlobalPreload}>
				+ 新規テンプレート作成
			</button>
			<label class="btn btn-secondary">
				<span>ファイルをアップロード</span>
				<input type="file" multiple onchange={handleUploadGlobalPreload} hidden />
			</label>
		</div>

		{#if globalPreloadFiles.length > 0}
			<ul class="font-list">
				{#each globalPreloadFiles as file (file.path)}
					<li class="font-item">
						<div>
							<code class="font-family">{file.path}</code>
							<span class="meta-text">
								{file.kind === 'text'
									? `${file.content.length} 文字`
									: `${file.mimeType} (${formatBytes(file.content.byteLength)})`}
							</span>
						</div>
						<div class="item-actions">
							{#if file.kind === 'text'}
								<button
									type="button"
									class="btn btn-secondary btn-sm"
									onclick={() => openEditGlobalPreload(file)}
								>
									編集
								</button>
							{/if}
							<button
								type="button"
								class="btn btn-danger-ghost"
								onclick={() => handleDeleteGlobalPreload(file.path)}
							>
								削除
							</button>
						</div>
					</li>
				{/each}
			</ul>
		{:else}
			<p class="muted empty-note">登録されている共通プリロードファイルはありません。</p>
		{/if}

		{#if editingPreloadPath}
			<div class="preload-editor-box">
				<div class="preload-editor-head">
					<strong>編集中: <code>{editingPreloadPath}</code></strong>
					<div class="item-actions">
						<button
							type="button"
							class="btn btn-secondary btn-sm"
							onclick={() => (editingPreloadPath = null)}
						>
							閉じる
						</button>
						<button
							type="button"
							class="btn btn-primary btn-sm"
							onclick={saveEditingGlobalPreload}
						>
							保存
						</button>
					</div>
				</div>
				<textarea
					class="preload-textarea"
					rows="8"
					bind:value={editingPreloadContent}
				></textarea>
			</div>
		{/if}
	</section>

	<!-- 3. マイ常駐フォント管理 -->
	<section class="card">
		<h2>マイ常駐フォント管理</h2>
		<p class="section-desc">
			取得・追加したフォントはブラウザにキャッシュされ、エディタ起動時に最初から利用可能になります。
		</p>

		<h3>標準同梱フォント（常時有効）</h3>
		<ul class="font-list">
			{#each BUILTIN_FONTS as b (b.id)}
				<li class="font-item">
					<div>
						<span class="font-label">{b.label}</span>
						<code class="font-family">{b.family}</code>
					</div>
					<span class="badge badge-fixed">標準常駐</span>
				</li>
			{/each}
		</ul>

		<h3>R2 配信カタログフォント</h3>
		<ul class="font-list">
			{#each DISTRIBUTED_FONTS as entry (entry.id)}
				{@const installed = installedCatalogIds.has(entry.id)}
				{@const isInstalling = installingCatalogId === entry.id}
				<li class="font-item">
					<div>
						<span class="font-label">{entry.label}</span>
						<code class="font-family">{entry.family}</code>
						<span class="meta-text">{entry.approxSizeLabel}</span>
					</div>
					<div class="item-actions">
						{#if installed}
							<span class="badge badge-ok">常駐 ON</span>
							<button
								type="button"
								class="btn btn-danger-ghost"
								disabled={Boolean(installingCatalogId)}
								onclick={() => handleUninstallCatalogFont(entry)}
							>
								解除
							</button>
						{:else}
							<button
								type="button"
								class="btn btn-secondary btn-sm"
								disabled={Boolean(installingCatalogId)}
								onclick={() => handleInstallCatalogFont(entry)}
							>
								{isInstalling ? '取得中...' : '取得して常駐'}
							</button>
						{/if}
					</div>
				</li>
			{/each}
		</ul>

		<h3>自前アップロード常駐フォント</h3>
		<div class="upload-bar">
			<label class="btn btn-secondary">
				<span>フォントを追加（.ttf / .otf）</span>
				<input type="file" accept=".ttf,.otf,font/ttf,font/otf" onchange={handleFontUpload} hidden />
			</label>
			<span class="quota-text">
				使用容量: {formatBytes(totalLocalBytes)} / 100 MB（1ファイル最大 15 MB）
			</span>
		</div>

		{#if localUserFonts.length > 0}
			<ul class="font-list">
				{#each localUserFonts as font (font.id)}
					<li class="font-item">
						<div>
							<span class="font-label">{font.family}</span>
							<span class="meta-text">
								{font.fileName} ({formatBytes(font.size)})
							</span>
						</div>
						<button
							type="button"
							class="btn btn-danger-ghost"
							onclick={() => handleDeleteLocalFont(font.id)}
						>
							削除
						</button>
					</li>
				{/each}
			</ul>
		{:else}
			<p class="muted empty-note">追加済みの自前フォントはありません。</p>
		{/if}

		<h3>新規プロジェクトのデフォルトフォント</h3>
		<div class="setting-row">
			<p class="muted">
				新規作成時の <code>main.typ</code> に <code>#set text(font: ...)</code> として自動挿入されます。
			</p>
			<select
				class="font-select"
				aria-label="デフォルトフォント"
				value={selectedPresetValue}
				disabled={fontSettingBusy}
				onchange={handleSelectDefaultFont}
			>
				<option value="">未指定（Libertinus Serif + IPAexMincho）</option>
				<optgroup label="標準同梱フォント">
					{#each BUILTIN_FONTS as b (b.id)}
						<option value={b.family}>{b.label} ({b.family})</option>
					{/each}
				</optgroup>
				<optgroup label="追加配布フォント（R2）">
					{#each DISTRIBUTED_FONTS as d (d.id)}
						<option value={d.family}>
							{d.label} ({d.family}){installedCatalogIds.has(d.id) ? ' [取得済み]' : ' [未取得]'}
						</option>
					{/each}
				</optgroup>
				{#if localFontFamilies.length > 0}
					<optgroup label="追加済みローカルフォント">
						{#each localFontFamilies as fam (fam)}
							<option value={fam}>{fam}</option>
						{/each}
					</optgroup>
				{/if}
				<option value="__custom__">任意のフォント名を入力...</option>
			</select>
		</div>

		{#if selectedPresetValue === '__custom__'}
			<form class="custom-font-row" onsubmit={handleSaveCustomFont}>
				<input
					type="text"
					class="custom-font-input"
					placeholder="例: Noto Serif CJK JP"
					bind:value={customFontInput}
					disabled={fontSettingBusy}
				/>
				<button type="submit" class="btn btn-secondary btn-sm" disabled={fontSettingBusy}>保存</button>
			</form>
		{/if}
	</section>

	<!-- 4. 公開済み生成物リンク管理 -->
	<section class="card">
		<div class="section-header-row">
			<h2>公開済み生成物リンク管理</h2>
			{#if !artifactsUnauthorized}
				<button
					type="button"
					class="btn btn-secondary btn-sm"
					disabled={artifactsLoading}
					onclick={loadPublishedArtifacts}
				>
					再読み込み
				</button>
			{/if}
		</div>
		<p class="section-desc" style="margin-bottom: 12px;">
			エディタから発行した閲覧専用リンク（<code>/v/[slug]</code>）の一覧確認・URL コピー・公開停止を行えます。
		</p>

		{#if artifactsLoading}
			<p class="muted">公開リンク一覧を読み込み中...</p>
		{:else if artifactsUnauthorized}
			<p class="muted empty-note">
				公開済みリンクの一覧確認・管理には GitHub アカウントでのサインインが必要です。
			</p>
		{:else if publishedArtifacts.length === 0}
			<p class="muted empty-note">
				公開中の生成物はありません。エディタ画面のプレビュー上部から共有リンクを発行できます。
			</p>
		{:else}
			<ul class="font-list">
				{#each publishedArtifacts as item (item.slug)}
					{@const expired = isArtifactExpired(item.expiresAt)}
					{@const isDeleting = deletingArtifactSlug === item.slug}
					<li class="font-item artifact-item">
						<div class="artifact-main">
							<div class="artifact-header-line">
								<span class="badge badge-fixed">
									{item.mode === 'slide' ? 'スライド' : 'PDF'}
								</span>
								<span class="font-label">{item.title}</span>
								<span class="meta-text">{item.pageCount} ページ</span>
								{#if item.allowPdfDownload}
									<span class="badge badge-ok">PDF 配布可</span>
								{/if}
								{#if expired}
									<span class="badge badge-expired">期限切れ</span>
								{/if}
							</div>
							<div class="artifact-meta-line">
								<code class="font-family">/v/{item.slug}</code>
								<span class="meta-text">更新: {formatDateTime(item.updatedAt)}</span>
								{#if item.expiresAt}
									<span class="meta-text">期限: {formatDateTime(item.expiresAt)}</span>
								{/if}
							</div>
						</div>
						<div class="item-actions">
							<a
								href="/v/{item.slug}"
								target="_blank"
								rel="noopener noreferrer"
								class="btn btn-secondary btn-sm"
							>
								開く
							</a>
							<button
								type="button"
								class="btn btn-secondary btn-sm"
								onclick={() => handleCopyArtifactUrl(item.slug)}
							>
								{copiedArtifactSlug === item.slug ? 'コピー済み' : 'URL コピー'}
							</button>
							<button
								type="button"
								class="btn btn-danger-ghost"
								disabled={Boolean(deletingArtifactSlug)}
								onclick={() => handleUnpublishArtifact(item)}
							>
								{isDeleting ? '停止中...' : '公開停止'}
							</button>
						</div>
					</li>
				{/each}
			</ul>
		{/if}
	</section>

	<!-- 5. GitHub 連携設定 -->
	<section class="card">
		<h2>GitHub 連携設定</h2>
		<div class="setting-row">
			<div>
				<div class="setting-title">デフォルト自動 Push</div>
				<div class="muted">
					エディタからホームへ戻る際、GitHub 紐づけ済みプロジェクトの変更を自動的に Push します。
				</div>
			</div>
			<label class="toggle-label">
				<input
					type="checkbox"
					checked={githubStatus.defaultAutoPush}
					disabled={githubLoading || githubBusy || !githubStatus.connected}
					onchange={handleToggleDefaultAutoPush}
				/>
				<span>{githubStatus.defaultAutoPush ? 'ON' : 'OFF'}</span>
			</label>
		</div>
	</section>
</div>

<style>
	.settings-container {
		max-width: 820px;
		margin: 0 auto;
		padding: 32px 24px 64px;
		color: #18181b;
		font-family: system-ui, -apple-system, sans-serif;
	}
	.page-header {
		margin-bottom: 24px;
	}
	.page-header h1 {
		margin: 0 0 6px;
		font-size: 22px;
	}
	.subtitle {
		margin: 0;
		color: #52525b;
		font-size: 14px;
	}
	.notice {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
		padding: 10px 14px;
		margin-bottom: 16px;
		border-radius: 8px;
		font-size: 13px;
		color: #166534;
		background: #dcfce7;
		border: 1px solid #86efac;
	}
	.notice-error {
		color: #991b1b;
		background: #fee2e2;
		border-color: #fca5a5;
	}
	.notice-close {
		border: none;
		background: transparent;
		color: inherit;
		font-size: 16px;
		line-height: 1;
		cursor: pointer;
		padding: 0 4px;
	}
	.card {
		background: #ffffff;
		border: 1px solid #e4e4e7;
		border-radius: 10px;
		padding: 20px 24px;
		margin-bottom: 20px;
	}
	.card h2 {
		margin: 0 0 12px;
		font-size: 17px;
	}
	.section-header-row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
		margin-bottom: 12px;
	}
	.section-header-row h2 {
		margin: 0;
	}
	.card h3 {
		margin: 20px 0 8px;
		font-size: 14px;
		color: #3f3f46;
	}
	.section-desc,
	.muted {
		margin: 0;
		font-size: 13px;
		color: #71717a;
	}
	.account-row,
	.setting-row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 16px;
		flex-wrap: wrap;
	}
	.account-profile {
		display: flex;
		align-items: center;
		gap: 12px;
	}
	.profile-avatar {
		width: 40px;
		height: 40px;
		border-radius: 9999px;
		border: 1px solid #e4e4e7;
	}
	.profile-name {
		font-weight: 600;
		font-size: 15px;
	}
	.profile-handle {
		font-size: 13px;
		color: #71717a;
	}
	.font-list {
		list-style: none;
		margin: 0;
		padding: 0;
		border: 1px solid #e4e4e7;
		border-radius: 8px;
		overflow: hidden;
	}
	.font-item {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
		padding: 10px 14px;
		border-bottom: 1px solid #f4f4f5;
		font-size: 14px;
	}
	.font-item:last-child {
		border-bottom: none;
	}
	.artifact-item {
		align-items: flex-start;
		flex-wrap: wrap;
	}
	.artifact-main {
		display: flex;
		flex-direction: column;
		gap: 6px;
		min-width: 0;
		flex: 1;
	}
	.artifact-header-line,
	.artifact-meta-line {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 6px;
	}
	.artifact-header-line .font-label {
		margin-right: 2px;
	}
	.artifact-meta-line .meta-text {
		margin-left: 2px;
	}
	.item-actions {
		display: flex;
		align-items: center;
		gap: 8px;
		flex-shrink: 0;
	}
	.font-label {
		font-weight: 500;
		margin-right: 8px;
	}
	.font-family {
		font-size: 12px;
		background: #f4f4f5;
		padding: 2px 6px;
		border-radius: 4px;
		color: #52525b;
	}
	.meta-text {
		margin-left: 6px;
		font-size: 12px;
		color: #71717a;
	}
	.badge {
		font-size: 11px;
		font-weight: 600;
		padding: 2px 8px;
		border-radius: 9999px;
	}
	.badge-fixed {
		background: #f4f4f5;
		color: #52525b;
	}
	.badge-ok {
		background: #dcfce7;
		color: #166534;
	}
	.badge-expired {
		background: #fee2e2;
		color: #991b1b;
	}
	.upload-bar {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 12px;
		margin-bottom: 12px;
	}
	.quota-text {
		font-size: 12px;
		color: #71717a;
	}
	.empty-note {
		padding: 8px 0 2px;
	}
	.preload-editor-box {
		margin-top: 12px;
		padding: 12px;
		background: #fafafa;
		border: 1px solid #d4d4d8;
		border-radius: 8px;
	}
	.preload-editor-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		margin-bottom: 8px;
		font-size: 13px;
	}
	.preload-textarea {
		width: 100%;
		box-sizing: border-box;
		padding: 8px 10px;
		font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
		font-size: 13px;
		border: 1px solid #d4d4d8;
		border-radius: 6px;
	}
	.font-select {
		padding: 6px 10px;
		font-size: 13px;
		color: #18181b;
		background: #ffffff;
		border: 1px solid #d4d4d8;
		border-radius: 6px;
	}
	.custom-font-row {
		display: flex;
		align-items: center;
		gap: 8px;
		margin-top: 10px;
	}
	.custom-font-input {
		flex: 1;
		max-width: 320px;
		padding: 6px 10px;
		font-size: 13px;
		border: 1px solid #d4d4d8;
		border-radius: 6px;
	}
	.toggle-label {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		font-size: 13px;
		cursor: pointer;
		user-select: none;
	}
	.setting-title {
		font-weight: 500;
		font-size: 14px;
		margin-bottom: 2px;
	}
	.btn {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		padding: 7px 14px;
		border-radius: 6px;
		font-size: 13px;
		font-weight: 500;
		text-decoration: none;
		cursor: pointer;
		border: 1px solid transparent;
	}
	.btn-sm {
		padding: 4px 10px;
		font-size: 12px;
	}
	.btn-primary {
		background: #18181b;
		color: #ffffff;
	}
	.btn-secondary {
		background: #ffffff;
		border-color: #d4d4d8;
		color: #18181b;
	}
	.btn-secondary:hover:not(:disabled) {
		background: #f4f4f5;
	}
	.btn-danger {
		background: #ffffff;
		color: #b91c1c;
		border-color: #fca5a5;
	}
	.btn-danger:hover:not(:disabled) {
		background: #fee2e2;
	}
	.btn-danger-ghost {
		background: transparent;
		color: #dc2626;
		padding: 4px 8px;
	}
	.btn-danger-ghost:hover:not(:disabled) {
		background: #fee2e2;
	}
</style>