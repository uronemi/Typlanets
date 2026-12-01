<script lang="ts">
	import type { Snippet } from 'svelte';

	let {
		tone = 'neutral',
		dot = false,
		title,
		children
	}: {
		tone?: 'neutral' | 'accent' | 'success' | 'warning' | 'danger';
		/** 先頭に状態ドットを付ける */
		dot?: boolean;
		title?: string;
		children: Snippet;
	} = $props();
</script>

<span class="badge {tone}" {title}>
	{#if dot}<span class="dot" aria-hidden="true"></span>{/if}
	{@render children()}
</span>

<style>
	.badge {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		flex: none;
		height: 20px;
		padding: 0 7px;
		border-radius: var(--radius-sm);
		font-size: var(--fs-xs);
		font-weight: 500;
		line-height: 1;
		white-space: nowrap;
	}

	.dot {
		width: 6px;
		height: 6px;
		border-radius: 50%;
		background: currentColor;
	}

	.neutral {
		background: var(--surface-3);
		color: var(--text-muted);
	}
	.accent {
		background: var(--accent-soft);
		color: var(--accent-soft-text);
	}
	.success {
		background: var(--success-soft);
		color: var(--success);
	}
	.warning {
		background: var(--warning-soft);
		color: var(--warning);
	}
	.danger {
		background: var(--danger-soft);
		color: var(--danger);
	}
</style>
