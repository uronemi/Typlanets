<script lang="ts">
	import { t } from '#lib/ui/i18n.svelte.ts';
	import { page } from '$app/state';
	import { House } from '@lucide/svelte';
	import Logo from '#lib/components/Logo.svelte';
	import Button from '#lib/ui/Button.svelte';

	const title = $derived(
		page.status === 404 ? t('ページが見つかりません') : page.status >= 500 ? t('エラーが発生しました') : t('アクセスできません')
	);
</script>

<svelte:head><title>{page.status} - Typlanets</title></svelte:head>

<div class="wrap">
	<div class="sky"><Logo /></div>
	<div class="content">
		<p class="status">{page.status}</p>
		<h1>{title}</h1>
		{#if page.error?.message && page.status !== 404}
			<p class="detail">{page.error.message}</p>
		{/if}
		<Button variant="primary" href="/" icon={House}>{t('ホームに戻る')}</Button>
	</div>
</div>

<style>
	.wrap {
		min-height: 100%;
		display: flex;
		flex-direction: column;
	}

	.sky {
		height: var(--header-h);
		display: flex;
		align-items: center;
		padding: 0 20px;
		background: var(--grad-sky-glow), var(--grad-sky);
		color: var(--on-sky);
	}

	.content {
		flex: 1;
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		justify-content: center;
		gap: 12px;
		width: min(560px, calc(100% - 32px));
		margin: 0 auto;
		padding: 48px 0;
	}

	.status {
		font-family: var(--font-mono);
		color: var(--text-subtle);
		font-size: var(--fs-lg);
	}

	h1 {
		font-size: 24px;
	}

	.detail {
		color: var(--text-muted);
		margin-bottom: 8px;
	}
</style>
