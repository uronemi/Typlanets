<script lang="ts">
	import { goto } from '$app/navigation';
	import {
		LogOut,
		Settings
	} from '@lucide/svelte';
	import Github from '#lib/ui/GitHubIcon.svelte';
	import Menu, { type MenuItem } from '#lib/ui/Menu.svelte';
	import { session } from '#lib/client/session.svelte.ts';
	import { t } from '#lib/ui/i18n.svelte.ts';
	import { toast } from '#lib/ui/toast.svelte.ts';

	let { onSky = true }: { onSky?: boolean } = $props();

	const user = $derived(session.user);

	const items = $derived<MenuItem[]>([
		{ heading: user ? `@${user.name}` : t('ゲスト') },
		{ label: t('設定'), icon: Settings, onSelect: () => goto('/settings') },
		{ separator: true },
		{
			label: t('ログアウト'),
			icon: LogOut,
			onSelect: async () => {
				try {
					await session.logout();
					toast.info(t('ログアウトしました。'));
				} catch {
					toast.error(t('ログアウトに失敗しました。'));
				}
			}
		}
	]);
</script>

{#if !session.loaded}
	<span class="placeholder" aria-hidden="true"></span>
{:else if user}
	<Menu {items} label={t('アカウントメニュー')}>
		{#snippet trigger(props)}
			<button type="button" class="avatar-btn" class:on-sky={onSky} {...props}>
				{#if user.avatarUrl}
					<img src={user.avatarUrl} alt="" width="26" height="26" />
				{:else}
					<span class="initial">{user.name.slice(0, 1).toUpperCase()}</span>
				{/if}
			</button>
		{/snippet}
	</Menu>
{:else}
	<a class="signin" class:on-sky={onSky} href={session.loginUrl()} data-sveltekit-reload aria-label={t('サインイン')}>
		<Github size={15} aria-hidden={true} />
		<span>{t('サインイン')}</span>
	</a>
{/if}

<style>
	.placeholder {
		display: inline-block;
		width: 28px;
		height: 28px;
	}

	.avatar-btn {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 30px;
		height: 30px;
		padding: 0;
		border: 1px solid var(--border);
		border-radius: 50%;
		background: var(--surface-2);
		overflow: hidden;
	}

	.avatar-btn.on-sky {
		border-color: rgba(255, 255, 255, 0.28);
		background: rgba(255, 255, 255, 0.08);
	}

	.avatar-btn:hover {
		border-color: var(--accent);
	}

	.avatar-btn img {
		width: 100%;
		height: 100%;
		object-fit: cover;
	}

	.initial {
		font-weight: 600;
		font-size: var(--fs-sm);
	}

	.on-sky .initial {
		color: var(--on-sky);
	}

	.signin {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		height: var(--control-h);
		padding: 0 12px;
		border: 1px solid var(--border);
		border-radius: var(--radius);
		background: var(--surface);
		color: var(--text);
		font-weight: 500;
		font-size: var(--fs-md);
		text-decoration: none;
		white-space: nowrap;
		flex-shrink: 0;
	}

	.signin.on-sky {
		border-color: rgba(255, 255, 255, 0.3);
		background: rgba(255, 255, 255, 0.08);
		color: var(--on-sky);
	}

	.signin:hover {
		text-decoration: none;
		border-color: var(--accent);
	}

	/* とても狭い画面ではアイコンだけにする */
	@media (max-width: 400px) {
		.signin.on-sky span {
			display: none;
		}
	}

	.signin.on-sky:hover {
		background: rgba(255, 255, 255, 0.16);
		border-color: rgba(255, 255, 255, 0.5);
	}
</style>
