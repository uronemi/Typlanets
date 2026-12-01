<script lang="ts">
	import { page } from '$app/state';
	import Logo from '#lib/components/Logo.svelte';
	import Button from '#lib/ui/Button.svelte';

	const title = $derived(
		page.status === 410
			? 'この共有リンクは有効期限が切れています'
			: page.status === 404
				? '共有リンクが見つかりません'
				: '表示中にエラーが発生しました'
	);
	const detail = $derived(
		page.status === 404 || page.status === 410
			? '公開が停止されたか、URL が間違っている可能性があります。共有した人に確認してください。'
			: (page.error?.message ?? '')
	);
</script>

<svelte:head>
	<title>{title}</title>
	<meta name="robots" content="noindex, nofollow" />
</svelte:head>

<div class="wrap">
	<div class="sky"><Logo /></div>
	<div class="content">
		<p class="status">{page.status}</p>
		<h1>{title}</h1>
		{#if detail}<p class="muted">{detail}</p>{/if}
		<Button href="/">Typlanets を開く</Button>
	</div>
</div>

<style>
	.wrap {
		min-height: 100dvh;
		display: flex;
		flex-direction: column;
	}

	.sky {
		display: flex;
		align-items: center;
		height: 52px;
		padding: 0 16px;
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
	}

	.status {
		font-family: var(--font-mono);
		color: var(--text-subtle);
	}

	h1 {
		font-size: 22px;
	}

	.muted {
		margin-bottom: 8px;
	}
</style>
