<script lang="ts">
	import { t } from '#lib/ui/i18n.svelte.ts';
	import type { Snippet } from 'svelte';
	import { CircleAlert, CircleCheck, Info, TriangleAlert, X } from '@lucide/svelte';

	let {
		tone = 'info',
		onDismiss,
		children,
		actions
	}: {
		tone?: 'info' | 'success' | 'warning' | 'danger';
		onDismiss?: () => void;
		children: Snippet;
		actions?: Snippet;
	} = $props();

	const icons = { info: Info, success: CircleCheck, warning: TriangleAlert, danger: CircleAlert };
	const Icon = $derived(icons[tone]);
</script>

<div class="banner {tone}" role={tone === 'danger' ? 'alert' : 'status'}>
	<Icon size={16} aria-hidden={true} />
	<div class="content">{@render children()}</div>
	{#if actions}<div class="actions">{@render actions()}</div>{/if}
	{#if onDismiss}
		<button type="button" class="close" aria-label={t('閉じる')} onclick={onDismiss}>
			<X size={14} aria-hidden={true} />
		</button>
	{/if}
</div>

<style>
	.banner {
		display: flex;
		align-items: flex-start;
		gap: 10px;
		padding: 10px 12px;
		border: 1px solid transparent;
		border-radius: var(--radius);
		font-size: var(--fs-md);
	}

	.banner > :global(svg) {
		flex: none;
		margin-top: 2px;
	}

	.content {
		flex: 1;
		min-width: 0;
		white-space: pre-wrap;
		word-break: break-word;
	}

	.actions {
		display: flex;
		gap: 6px;
		flex: none;
		align-self: center;
	}

	.info {
		background: var(--accent-soft);
		border-color: color-mix(in srgb, var(--accent) 22%, transparent);
		color: var(--accent-soft-text);
	}
	.success {
		background: var(--success-soft);
		border-color: color-mix(in srgb, var(--success) 22%, transparent);
		color: var(--success);
	}
	.warning {
		background: var(--warning-soft);
		border-color: color-mix(in srgb, var(--warning) 25%, transparent);
		color: var(--warning);
	}
	.danger {
		background: var(--danger-soft);
		border-color: color-mix(in srgb, var(--danger) 25%, transparent);
		color: var(--danger);
	}

	.close {
		display: inline-flex;
		flex: none;
		padding: 3px;
		border: none;
		border-radius: var(--radius-sm);
		background: none;
		color: inherit;
		opacity: 0.7;
	}
	.close:hover {
		opacity: 1;
		background: color-mix(in srgb, currentColor 10%, transparent);
	}
</style>
