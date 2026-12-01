<script lang="ts">
	import { onMount, type Snippet } from 'svelte';
	import { page } from '$app/state';
	import favicon from '#lib/assets/favicon.svg';

	let { children }: { children: Snippet } = $props();

	let githubUser = $state<{ username: string; avatarUrl: string | null } | null>(null);

	function isActive(href: string, currentPath: string): boolean {
		if (href === '/') return currentPath === '/';
		return currentPath === href || currentPath.startsWith(`${href}/`);
	}

	onMount(async () => {
		try {
			const res = await fetch('/api/github/status');
			if (!res.ok) return;
			const data = (await res.json()) as {
				connected?: boolean;
				githubUsername?: string | null;
				avatarUrl?: string | null;
			};
			if (data.connected && data.githubUsername) {
				githubUser = {
					username: data.githubUsername,
					avatarUrl: data.avatarUrl ?? null
				};
			}
		} catch {
			// 未ログイン・通信エラー時は未ログイン表示のまま継続
		}
	});
</script>

<svelte:head>
	<link rel="icon" href={favicon} />
</svelte:head>

<div class="app-shell">
	<nav class="activity-rail" aria-label="メインナビゲーション">
		<div class="rail-top">
			<a
				href="/"
				class="rail-item"
				class:active={isActive('/', page.url.pathname)}
				title="ホーム（プロジェクト一覧）"
				aria-label="ホーム"
			>
				<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2">
					<path d="M3 10.5 12 3l9 7.5" />
					<path d="M5 9.5V20h14V9.5" />
				</svg>
			</a>

			<a
				href="/explore"
				class="rail-item"
				class:active={isActive('/explore', page.url.pathname)}
				title="ソース共有（作品・テンプレート）"
				aria-label="ソース共有"
			>
				<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2">
					<circle cx="12" cy="12" r="9" />
					<polygon points="15.5 8.5 13.5 13.5 8.5 15.5 10.5 10.5 15.5 8.5" />
				</svg>
			</a>
		</div>

		<div class="rail-bottom">
			<a
				href="/settings"
				class="rail-item"
				class:active={isActive('/settings', page.url.pathname)}
				title="ユーザー設定"
				aria-label="ユーザー設定"
			>
				<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2">
					<circle cx="12" cy="12" r="3" />
					<path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
				</svg>
			</a>

			<a
				href="/settings"
				class="account-badge"
				title={githubUser ? `連携中: @${githubUser.username}` : 'アカウント・連携設定'}
				aria-label={githubUser ? `アカウント: ${githubUser.username}` : 'アカウント・連携設定'}
			>
				{#if githubUser?.avatarUrl}
					<img src={githubUser.avatarUrl} alt={githubUser.username} class="avatar-img" />
				{:else if githubUser}
					<span class="avatar-fallback">{githubUser.username.slice(0, 1).toUpperCase()}</span>
				{:else}
					<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2">
						<circle cx="12" cy="8" r="4" />
						<path d="M4 20c0-4 3.6-7 8-7s8 3 8 7" />
					</svg>
				{/if}
			</a>
		</div>
	</nav>

	<main class="main-viewport">
		{@render children()}
	</main>
</div>

<style>
	:global(html, body) {
		margin: 0;
		padding: 0;
		height: 100%;
	}

	.app-shell {
		display: flex;
		width: 100vw;
		height: 100vh;
		overflow: hidden;
	}

	.activity-rail {
		width: 52px;
		flex-shrink: 0;
		display: flex;
		flex-direction: column;
		justify-content: space-between;
		align-items: center;
		padding: 10px 0;
		background-color: #18181b;
		border-right: 1px solid #27272a;
		user-select: none;
		z-index: 40;
	}

	.rail-top,
	.rail-bottom {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 8px;
		width: 100%;
	}

	.rail-item {
		position: relative;
		display: flex;
		align-items: center;
		justify-content: center;
		width: 38px;
		height: 38px;
		border-radius: 8px;
		color: #a1a1aa;
		text-decoration: none;
		transition: background-color 0.15s, color 0.15s;
	}

	.rail-item:hover {
		background-color: #27272a;
		color: #fafafa;
	}

	.rail-item.active {
		background-color: #27272a;
		color: #ffffff;
	}

	.rail-item.active::before {
		content: '';
		position: absolute;
		left: -7px;
		top: 8px;
		bottom: 8px;
		width: 3px;
		border-radius: 0 2px 2px 0;
		background-color: #3b82f6;
	}

	.account-badge {
		display: flex;
		align-items: center;
		justify-content: center;
		width: 32px;
		height: 32px;
		margin-top: 4px;
		border-radius: 9999px;
		background-color: #27272a;
		color: #d4d4d8;
		text-decoration: none;
		overflow: hidden;
		border: 1px solid #3f3f46;
	}

	.account-badge:hover {
		border-color: #71717a;
	}

	.avatar-img {
		width: 100%;
		height: 100%;
		object-fit: cover;
	}

	.avatar-fallback {
		font-size: 13px;
		font-weight: 600;
	}

	.main-viewport {
		flex: 1;
		min-width: 0;
		height: 100%;
		overflow-y: auto;
		background: #f4f4f5;
	}
</style>