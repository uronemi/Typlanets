<script lang="ts" generics="T extends string">
	import type { Component } from 'svelte';

	let {
		options,
		value,
		onChange,
		label,
		size = 'md',
		disabled = false
	}: {
		options: Array<{
			value: T;
			label: string;
			icon?: Component<{ size?: number; 'aria-hidden'?: boolean }>;
			title?: string;
		}>;
		value: T;
		onChange: (value: T) => void;
		label: string;
		size?: 'sm' | 'md';
		disabled?: boolean;
	} = $props();

	let group = $state<HTMLDivElement>();

	// 矢印キーで選択を移動する（radiogroup の標準的な操作）
	function onKeydown(e: KeyboardEvent) {
		if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) return;
		e.preventDefault();
		const idx = options.findIndex((o) => o.value === value);
		const delta = e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 1;
		const next = options[(idx + delta + options.length) % options.length];
		onChange(next.value);
		queueMicrotask(() => {
			group?.querySelector<HTMLButtonElement>('[aria-checked="true"]')?.focus();
		});
	}
</script>

<div
	bind:this={group}
	class="seg {size}"
	role="radiogroup"
	aria-label={label}
	tabindex="-1"
	onkeydown={onKeydown}
>
	{#each options as opt (opt.value)}
		{@const Icon = opt.icon}
		<button
			type="button"
			role="radio"
			aria-checked={opt.value === value}
			tabindex={opt.value === value ? 0 : -1}
			class:active={opt.value === value}
			title={opt.title}
			{disabled}
			onclick={() => onChange(opt.value)}
		>
			{#if Icon}<Icon size={size === 'sm' ? 13 : 14} aria-hidden={true} />{/if}
			<span>{opt.label}</span>
		</button>
	{/each}
</div>

<style>
	.seg {
		display: inline-flex;
		flex: none;
		padding: 2px;
		gap: 2px;
		border: 1px solid var(--border);
		border-radius: var(--radius);
		background: var(--surface-2);
	}

	/* フォームの縦並び（.field）の中では横幅いっぱいに伸ばさない */
	:global(.field) > .seg {
		align-self: flex-start;
	}

	button {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		height: calc(var(--control-h) - 6px);
		padding: 0 10px;
		border: none;
		border-radius: var(--radius-sm);
		background: transparent;
		color: var(--text-muted);
		font-size: var(--fs-md);
		font-weight: 500;
		white-space: nowrap;
		transition:
			background 0.12s,
			color 0.12s;
	}

	.sm button {
		height: calc(var(--control-h-sm) - 6px);
		padding: 0 8px;
		font-size: var(--fs-sm);
	}

	button:hover:not(:disabled):not(.active) {
		color: var(--text);
	}

	button.active {
		background: var(--surface);
		color: var(--text);
		box-shadow:
			var(--shadow-sm),
			inset 0 0 0 1px var(--border);
	}

	button:disabled {
		opacity: 0.5;
	}

	button:focus-visible {
		box-shadow: var(--focus-ring);
	}
</style>
