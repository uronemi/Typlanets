<script lang="ts">
	import { t } from '#lib/ui/i18n.svelte.ts';
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { House, RotateCw } from '@lucide/svelte';
	import Github from '#lib/ui/GitHubIcon.svelte';
	import Button from '#lib/ui/Button.svelte';
	import Spinner from '#lib/ui/Spinner.svelte';
	import { session } from '#lib/client/session.svelte.ts';
	import { fetchAndCreateProjectFromGitHub } from '#lib/client/importGitHubProject.ts';

	let status = $state<'loading' | 'error'>('loading');
	let errorMessage = $state('');
	let repoLabel = $state('');

	// 同じ URL を再訪（戻る・再読み込み）したときに重複して取り込まないためのキー
	const importKey = () => `typlanets-open:${page.url.search}`;

	async function run() {
		const repo = page.url.searchParams.get('repo') ?? '';
		repoLabel = repo;
		status = 'loading';

		if (!repo.trim()) {
			status = 'error';
			errorMessage = t('URL に repo が指定されていません（例: /open?repo=owner/repo）。');
			return;
		}

		try {
			const existing = sessionStorage.getItem(importKey());
			if (existing) {
				await goto(`/editor/${existing}`, { replaceState: true });
				return;
			}
		} catch {}

		try {
			const projectId = await fetchAndCreateProjectFromGitHub({
				repo,
				branch: page.url.searchParams.get('branch'),
				path: page.url.searchParams.get('path'),
				preferredMain: page.url.searchParams.get('main')
			});
			try {
				sessionStorage.setItem(importKey(), projectId);
			} catch {}
			await goto(`/editor/${projectId}`, { replaceState: true });
		} catch (err) {
			status = 'error';
			errorMessage = err instanceof Error ? err.message : t('リポジトリの読み込みに失敗しました。');
		}
	}

	onMount(() => {
		session.load();
		run();
	});
</script>

<svelte:head><title>{t('リポジトリを開く - Typlanets')}</title></svelte:head>

<div class="wrap">
	{#if status === 'loading'}
		<div class="card" aria-live="polite">
			<Spinner size={22} />
			<h1>{t('リポジトリを読み込んでいます')}</h1>
			<p class="mono repo">{repoLabel}</p>
		</div>
	{:else}
		<div class="card" role="alert">
			<h1>{t('リポジトリを開けませんでした')}</h1>
			<p class="muted">{errorMessage}</p>
			<div class="actions">
				<Button icon={House} href="/">{t('プロジェクト一覧へ')}</Button>
				<Button icon={RotateCw} onclick={run}>{t('再試行')}</Button>
				{#if session.loaded && !session.state.authenticated}
					<Button variant="primary" icon={Github} href={session.loginUrl()}>{t('サインインして再試行')}</Button>
				{/if}
			</div>
		</div>
	{/if}
</div>

<style>
	.wrap {
		display: flex;
		justify-content: center;
		padding: 80px 16px;
	}

	.card {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 12px;
		width: min(480px, 100%);
		text-align: center;
	}

	h1 {
		font-size: var(--fs-lg);
	}

	.repo {
		color: var(--text-muted);
		word-break: break-all;
	}

	.actions {
		display: flex;
		flex-wrap: wrap;
		justify-content: center;
		gap: 8px;
		margin-top: 8px;
	}
</style>
