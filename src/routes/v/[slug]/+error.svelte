<script lang="ts">
	import { page } from '$app/state';
</script>

<div class="error-container">
	<div class="error-card">
		<span class="status-code">{page.status}</span>
		<h1>
			{#if page.status === 410}
				共有リンクの有効期限が切れています
			{:else if page.status === 404}
				ページが見つかりませんでした
			{:else}
				表示中にエラーが発生しました
			{/if}
		</h1>
		<p>{page.error?.message ?? '共有リンクが削除されたか、URL が誤っている可能性があります。'}</p>
		<a href="/" class="home-btn">typlanets ホームへ</a>
	</div>
</div>

<style>
	.error-container {
		min-height: 100%;
		display: flex;
		align-items: center;
		justify-content: center;
		padding: 24px;
		background: #f4f4f5;
		font-family: system-ui, -apple-system, sans-serif;
	}

	.error-card {
		max-width: 440px;
		width: 100%;
		padding: 28px 24px;
		background: #ffffff;
		border: 1px solid #e4e4e7;
		border-radius: 10px;
		text-align: center;
		box-shadow: 0 4px 16px rgba(0, 0, 0, 0.06);
	}

	.status-code {
		display: inline-block;
		padding: 2px 8px;
		font-size: 12px;
		font-weight: 700;
		color: #b91c1c;
		background: #fee2e2;
		border-radius: 999px;
	}

	h1 {
		margin: 12px 0 8px;
		font-size: 18px;
		color: #18181b;
	}

	p {
		margin: 0 0 20px;
		font-size: 13px;
		line-height: 1.6;
		color: #52525b;
	}

	.home-btn {
		display: inline-block;
		padding: 8px 16px;
		font-size: 13px;
		font-weight: 600;
		color: #ffffff;
		background: #18181b;
		border-radius: 6px;
		text-decoration: none;
	}

	.home-btn:hover {
		background: #27272a;
	}
</style>