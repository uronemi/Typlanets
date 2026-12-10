<script lang="ts">
	import { t } from '#lib/ui/i18n.svelte.ts';
	import { CircleCheck, CircleAlert, Info, X } from '@lucide/svelte';
	import { toast } from './toast.svelte';

	const icons = { success: CircleCheck, error: CircleAlert, info: Info };

	let host = $state<HTMLDivElement>();

	// モーダル（<dialog>）より手前に出すため、通知が来るたびに最前面（top layer）へ載せ直す
	$effect(() => {
		if (!host?.showPopover) return;
		if (host.matches(':popover-open')) host.hidePopover();
		if (toast.items.length > 0) host.showPopover();
	});
</script>

<div bind:this={host} popover="manual" class="toasts" aria-live="polite" aria-relevant="additions">
	{#each toast.items as item (item.id)}
		{@const Icon = icons[item.tone]}
		<div class="toast {item.tone}" role={item.tone === 'error' ? 'alert' : 'status'}>
			<Icon size={16} aria-hidden={true} />
			<span class="msg">{t(item.message)}</span>
			{#if item.action}
				{#if item.action.href}
					<a class="action" href={item.action.href} target="_blank" rel="noopener noreferrer">
						{item.action.label}
					</a>
				{:else}
					<button
						type="button"
						class="action"
						onclick={() => {
							item.action?.onClick?.();
							toast.dismiss(item.id);
						}}
					>
						{item.action.label}
					</button>
				{/if}
			{/if}
			<button type="button" class="close" aria-label={t('閉じる')} onclick={() => toast.dismiss(item.id)}>
				<X size={14} aria-hidden={true} />
			</button>
		</div>
	{/each}
</div>

<style>
	.toasts {
		position: fixed;
		/* popover の既定の位置・枠を打ち消す */
		inset: auto 16px 16px auto;
		margin: 0;
		padding: 0;
		border: none;
		background: none;
		overflow: visible;
		z-index: 1000;
		display: flex;
		flex-direction: column;
		gap: 8px;
		max-width: min(420px, calc(100vw - 32px));
		pointer-events: none;
	}

	/* 狭い画面では下部のタブに重ねない */
	@media (max-width: 900px) {
		.toasts {
			bottom: 60px;
		}
	}

	.toast {
		display: flex;
		align-items: center;
		gap: 10px;
		padding: 10px 10px 10px 12px;
		border: 1px solid var(--border);
		border-left-width: 3px;
		border-radius: var(--radius);
		background: var(--surface);
		box-shadow: var(--shadow-pop);
		color: var(--text);
		font-size: var(--fs-md);
		pointer-events: auto;
		animation: slide 0.16s ease-out;
	}

	.success {
		border-left-color: var(--success);
	}
	.success :global(svg:first-child) {
		color: var(--success);
	}
	.error {
		border-left-color: var(--danger);
	}
	.error :global(svg:first-child) {
		color: var(--danger);
	}
	.info {
		border-left-color: var(--accent);
	}
	.info :global(svg:first-child) {
		color: var(--accent);
	}

	.msg {
		flex: 1;
		min-width: 0;
		white-space: pre-wrap;
		word-break: break-word;
	}

	.action {
		flex: none;
		border: none;
		background: none;
		padding: 0 4px;
		color: var(--accent);
		font-weight: 500;
		font-size: var(--fs-md);
	}

	.close {
		display: inline-flex;
		flex: none;
		border: none;
		background: none;
		padding: 4px;
		border-radius: var(--radius-sm);
		color: var(--text-subtle);
	}
	.close:hover {
		background: var(--surface-2);
		color: var(--text);
	}

	@keyframes slide {
		from {
			opacity: 0;
			transform: translateY(8px);
		}
	}
</style>
