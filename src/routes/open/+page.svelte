<script lang="ts">
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { fetchAndCreateProjectFromGitHub } from '../../lib/client/importGitHubProject';

	let status = $state<'loading' | 'error'>('loading');
	let errorMessage = $state('');
	let repoLabel = $state('');

	onMount(async () => {
		const repo = page.url.searchParams.get('repo') ?? '';
		const branch = page.url.searchParams.get('branch');
		const path = page.url.searchParams.get('path');
		const main = page.url.searchParams.get('main');

		repoLabel = repo;

		if (!repo.trim()) {
			status = 'error';
			errorMessage = 'URL パラメータに repo が指定されていません（例: /open?repo=owner/repo）。';
			return;
		}

		try {
			const projectId = await fetchAndCreateProjectFromGitHub({
				repo,
				branch,
				path,
				preferredMain: main
			});
			await goto(`/editor/${projectId}`, { replaceState: true });
		} catch (err) {
			status = 'error';
			errorMessage = err instanceof Error ? err.message : 'リポジトリの読み込みに失敗しました。';
		}
	});
</script>

<div class="open-container">
	{#if status === 'loading'}
		<div class="status-card">
			<div class="spinner" aria-hidden="true"></div>
			<h1>GitHub リポジトリを読み込んでいます...</h1>
			<p class="repo-name">{repoLabel}</p>
			<p class="hint">常駐フォントと共通プリロードテンプレートはエディタ起動時に自動適用されます。</p>
		</div>
	{:else}
		<div class="status-card error">
			<h1>リポジトリを開けませんでした</h1>
			<p class="error-text">{errorMessage}</p>
			<div class="actions">
				<a href="/" class="btn-primary">ホームへ戻る</a>
				<a href="/settings" class="btn-secondary">GitHub サインイン確認</a>
			</div>
		</div>
	{/if}
</div>

<style>
	.open-container {
		display: flex;
		align-items: center;
		justify-content: center;
		height: 100%;
		padding: 2rem;
	}
	.status-card {
		max-width: 460px;
		width: 100%;
		padding: 2rem;
		border-radius: 12px;
		border: 1px solid var(--border-color, #e2e8f0);
		background: var(--surface-bg, #ffffff);
		text-align: center;
	}
	.spinner {
		width: 32px;
		height: 32px;
		margin: 0 auto 1rem;
		border: 3px solid #e2e8f0;
		border-top-color: #2563eb;
		border-radius: 50%;
		animation: spin 0.8s linear infinite;
	}
	@keyframes spin {
		to {
			transform: rotate(360deg);
		}
	}
	h1 {
		font-size: 1.125rem;
		margin: 0 0 0.5rem;
	}
	.repo-name {
		font-family: monospace;
		font-size: 0.9rem;
		color: #475569;
		margin-bottom: 0.75rem;
	}
	.hint {
		font-size: 0.825rem;
		color: #64748b;
	}
	.error-text {
		color: #dc2626;
		font-size: 0.9rem;
		margin: 0.75rem 0 1.25rem;
	}
	.actions {
		display: flex;
		gap: 0.75rem;
		justify-content: center;
	}
	.btn-primary,
	.btn-secondary {
		padding: 0.5rem 1rem;
		border-radius: 6px;
		font-size: 0.875rem;
		text-decoration: none;
	}
	.btn-primary {
		background: #2563eb;
		color: #ffffff;
	}
	.btn-secondary {
		border: 1px solid #cbd5e1;
		color: #334155;
	}
</style>