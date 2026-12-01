<script lang="ts">
	import type { Component } from 'svelte';
	import type { HTMLButtonAttributes } from 'svelte/elements';

	let {
		icon,
		label,
		size = 'md',
		active = false,
		tone = 'default',
		class: className = '',
		...rest
	}: {
		icon: Component<{ size?: number; 'aria-hidden'?: boolean }>;
		/** スクリーンリーダー向けの名前（ツールチップにも使う） */
		label: string;
		size?: 'sm' | 'md';
		active?: boolean;
		tone?: 'default' | 'danger' | 'on-sky';
		class?: string;
	} & HTMLButtonAttributes = $props();

	const Icon = $derived(icon);
</script>

<button
	type="button"
	class="icon-btn {size} {tone} {className}"
	class:active
	aria-label={label}
	title={rest.title ?? label}
	aria-pressed={active || undefined}
	{...rest}
>
	<Icon size={size === 'sm' ? 14 : 16} aria-hidden={true} />
</button>

<style>
	.icon-btn {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		flex: none;
		width: var(--control-h);
		height: var(--control-h);
		padding: 0;
		border: 1px solid transparent;
		border-radius: var(--radius);
		background: transparent;
		color: var(--text-muted);
		transition:
			background 0.12s,
			color 0.12s;
	}

	.sm {
		width: var(--control-h-sm);
		height: var(--control-h-sm);
	}

	.icon-btn:hover:not(:disabled) {
		background: var(--surface-3);
		color: var(--text);
	}

	.icon-btn.active {
		background: var(--accent-soft);
		color: var(--accent-soft-text);
	}

	.danger:hover:not(:disabled) {
		background: var(--danger-soft);
		color: var(--danger);
	}

	.on-sky {
		color: var(--on-sky-muted);
	}
	.on-sky:hover:not(:disabled) {
		background: rgba(255, 255, 255, 0.1);
		color: var(--on-sky);
	}

	.icon-btn:disabled {
		opacity: 0.4;
	}

	.icon-btn:focus-visible {
		box-shadow: var(--focus-ring);
		border-radius: var(--radius);
	}
</style>
