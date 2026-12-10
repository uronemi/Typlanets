<script lang="ts">
	import { page } from '$app/state';
	import Logo from './Logo.svelte';
	import AccountMenu from './AccountMenu.svelte';
	import HeaderControls from './HeaderControls.svelte';
	import { t } from '#lib/ui/i18n.svelte.ts';

	const links = $derived([
		{ href: '/', label: t('プロジェクト') },
		{ href: '/settings', label: t('設定') }
	]);

	function isActive(href: string): boolean {
		const path = page.url.pathname;
		return href === '/' ? path === '/' : path === href || path.startsWith(`${href}/`);
	}
</script>

<header class="app-header">
	<div class="inner">
		<a href="/" class="brand" aria-label={t('Typlanets ホーム')}><Logo /></a>
		<nav aria-label={t('メイン')}>
			{#each links as link (link.href)}
				<a
					href={link.href}
					class="nav-link"
					class:active={isActive(link.href)}
					aria-current={isActive(link.href) ? 'page' : undefined}
				>
					{link.label}
				</a>
			{/each}
		</nav>
		<div class="spacer"></div>
		<HeaderControls />
		<AccountMenu />
	</div>
</header>

<style>
	.app-header {
		position: sticky;
		top: 0;
		z-index: 50;
		background: var(--grad-sky-glow), var(--grad-sky);
		color: var(--on-sky);
		border-bottom: 1px solid rgba(255, 255, 255, 0.06);
	}

	.inner {
		display: flex;
		align-items: center;
		gap: 24px;
		height: var(--header-h);
		max-width: 1120px;
		margin: 0 auto;
		padding: 0 20px;
	}

	.brand {
		color: var(--on-sky);
		text-decoration: none;
	}

	nav {
		display: flex;
		gap: 4px;
		height: 100%;
	}

	.nav-link {
		position: relative;
		display: inline-flex;
		align-items: center;
		padding: 0 10px;
		color: var(--on-sky-muted);
		font-weight: 500;
		text-decoration: none;
		white-space: nowrap;
	}

	.nav-link:hover {
		color: var(--on-sky);
		text-decoration: none;
	}

	.nav-link.active {
		color: var(--on-sky);
	}

	.nav-link.active::after {
		content: '';
		position: absolute;
		left: 10px;
		right: 10px;
		bottom: 0;
		height: 2px;
		border-radius: 2px 2px 0 0;
		background: #9fbaff;
	}

	.spacer {
		flex: 1;
	}

	@media (max-width: 560px) {
		.inner {
			gap: 8px;
			padding: 0 12px;
		}
		.nav-link {
			padding: 0 6px;
		}
		.brand :global(.word) {
			display: none;
		}
	}

	@media (max-width: 360px) {
		.inner {
			gap: 2px;
			padding: 0 6px;
		}
	}
</style>
