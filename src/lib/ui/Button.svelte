<script lang="ts">
	import type { Component, Snippet } from 'svelte';
	import type { HTMLButtonAttributes } from 'svelte/elements';
	import Spinner from './Spinner.svelte';

	type Variant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'danger-ghost';
	type Size = 'sm' | 'md';

	let {
		variant = 'secondary',
		size = 'md',
		icon,
		iconRight,
		loading = false,
		href,
		target,
		block = false,
		children,
		disabled,
		type = 'button',
		class: className = '',
		...rest
	}: {
		variant?: Variant;
		size?: Size;
		icon?: Component<{ size?: number; 'aria-hidden'?: boolean }>;
		iconRight?: Component<{ size?: number; 'aria-hidden'?: boolean }>;
		loading?: boolean;
		href?: string;
		target?: string;
		block?: boolean;
		children?: Snippet;
		class?: string;
	} & HTMLButtonAttributes = $props();

	const iconSize = $derived(size === 'sm' ? 14 : 15);
</script>

{#snippet content()}
	{#if loading}
		<Spinner size={iconSize} />
	{:else if icon}
		{@const Icon = icon}
		<Icon size={iconSize} aria-hidden={true} />
	{/if}
	{#if children}<span class="label">{@render children()}</span>{/if}
	{#if iconRight}
		{@const IconR = iconRight}
		<IconR size={iconSize} aria-hidden={true} />
	{/if}
{/snippet}

{#if href && !disabled}
	<a
		{href}
		{target}
		rel={target === '_blank' ? 'noopener noreferrer' : undefined}
		class="btn {variant} {size} {className}"
		class:block
		title={rest.title}
		aria-label={rest['aria-label']}
	>
		{@render content()}
	</a>
{:else}
	<button
		{type}
		class="btn {variant} {size} {className}"
		class:block
		class:loading
		disabled={disabled || loading}
		aria-busy={loading || undefined}
		{...rest}
	>
		{@render content()}
	</button>
{/if}

<style>
	.btn {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: 6px;
		height: var(--control-h);
		padding: 0 12px;
		border: 1px solid transparent;
		border-radius: var(--radius);
		font-size: var(--fs-md);
		font-weight: 500;
		line-height: 1;
		white-space: nowrap;
		text-decoration: none;
		transition:
			background 0.12s,
			border-color 0.12s,
			color 0.12s,
			box-shadow 0.12s;
		user-select: none;
	}

	.btn:hover {
		text-decoration: none;
	}

	.sm {
		height: var(--control-h-sm);
		padding: 0 9px;
		font-size: var(--fs-sm);
		gap: 5px;
	}

	.block {
		display: flex;
		width: 100%;
	}

	.label {
		overflow: hidden;
		text-overflow: ellipsis;
	}

	.primary {
		background: var(--grad-primary);
		color: #fff;
		border-color: color-mix(in srgb, var(--accent) 70%, #000 30%);
		box-shadow:
			inset 0 1px 0 rgba(255, 255, 255, 0.18),
			var(--shadow-sm);
	}
	.primary:hover:not(:disabled) {
		background: var(--grad-primary-hover);
	}

	.secondary {
		background: var(--surface);
		color: var(--text);
		border-color: var(--border);
		box-shadow: var(--shadow-sm);
	}
	.secondary:hover:not(:disabled) {
		background: var(--surface-2);
		border-color: var(--border-strong);
	}

	.ghost {
		background: transparent;
		color: var(--text-muted);
	}
	.ghost:hover:not(:disabled) {
		background: var(--surface-2);
		color: var(--text);
	}

	.danger {
		background: var(--danger);
		color: #fff;
		border-color: var(--danger);
	}
	.danger:hover:not(:disabled) {
		background: var(--danger-hover);
		border-color: var(--danger-hover);
	}

	.danger-ghost {
		background: transparent;
		color: var(--danger);
	}
	.danger-ghost:hover:not(:disabled) {
		background: var(--danger-soft);
	}

	.btn:disabled {
		opacity: 0.5;
	}
	.btn.loading:disabled {
		opacity: 0.85;
		cursor: progress;
	}

	.btn:focus-visible {
		box-shadow: var(--focus-ring);
		border-radius: var(--radius);
	}
</style>
