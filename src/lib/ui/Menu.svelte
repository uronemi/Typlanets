<script lang="ts" module>
	import type { Component } from 'svelte';

	export type MenuItem =
		| {
				label: string;
				icon?: Component<{ size?: number; 'aria-hidden'?: boolean }>;
				onSelect: () => void;
				danger?: boolean;
				disabled?: boolean;
				hint?: string;
		  }
		| { separator: true }
		| { heading: string };
</script>

<script lang="ts">
	import type { Snippet } from 'svelte';
	import { tick } from 'svelte';

	let {
		items,
		align = 'end',
		trigger,
		label
	}: {
		items: MenuItem[];
		align?: 'start' | 'end';
		/** トリガー要素。受け取った属性を <button> に展開すること */
		trigger: Snippet<[Record<string, unknown>]>;
		label: string;
	} = $props();

	let open = $state(false);
	let anchor = $state<HTMLSpanElement>();
	let menu = $state<HTMLDivElement>();
	let pos = $state({ top: 0, left: 0, right: 0 });
	const menuId = `menu-${Math.random().toString(36).slice(2, 9)}`;

	function place() {
		const btn = anchor?.firstElementChild as HTMLElement | null;
		if (!btn) return;
		const r = btn.getBoundingClientRect();
		const menuH = menu?.offsetHeight ?? 0;
		const below = r.bottom + 4;
		const top = below + menuH > window.innerHeight - 8 ? Math.max(8, r.top - menuH - 4) : below;
		const maxOffset = Math.max(8, window.innerWidth - (menu?.offsetWidth ?? 0) - 8);
		const clamp = (v: number) => Math.min(Math.max(8, v), maxOffset);
		pos = { top, left: clamp(r.left), right: clamp(window.innerWidth - r.right) };
	}

	async function show(focusFirst = false) {
		open = true;
		await tick();
		place();
		if (focusFirst) focusItem(0);
	}

	function hide(returnFocus = true) {
		open = false;
		if (returnFocus) (anchor?.firstElementChild as HTMLElement | null)?.focus();
	}

	function toggle() {
		if (open) hide(false);
		else show();
	}

	function enabledItems(): HTMLButtonElement[] {
		return Array.from(menu?.querySelectorAll<HTMLButtonElement>('button[role="menuitem"]:not(:disabled)') ?? []);
	}

	function focusItem(index: number) {
		const list = enabledItems();
		if (list.length === 0) return;
		list[(index + list.length) % list.length].focus();
	}

	function onMenuKeydown(e: KeyboardEvent) {
		const list = enabledItems();
		const current = list.indexOf(document.activeElement as HTMLButtonElement);
		if (e.key === 'ArrowDown') {
			e.preventDefault();
			focusItem(current + 1);
		} else if (e.key === 'ArrowUp') {
			e.preventDefault();
			focusItem(current - 1);
		} else if (e.key === 'Home') {
			e.preventDefault();
			focusItem(0);
		} else if (e.key === 'End') {
			e.preventDefault();
			focusItem(list.length - 1);
		} else if (e.key === 'Escape') {
			e.preventDefault();
			hide();
		} else if (e.key === 'Tab') {
			hide(false);
		}
	}

	function onTriggerKeydown(e: KeyboardEvent) {
		if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
			e.preventDefault();
			show(true);
		}
	}

	function select(item: MenuItem) {
		if (!('onSelect' in item) || item.disabled) return;
		hide();
		item.onSelect();
	}

	// 外側クリック・スクロール・リサイズで閉じる
	$effect(() => {
		if (!open) return;
		const onPointer = (e: PointerEvent) => {
			const t = e.target as Node;
			if (menu?.contains(t) || anchor?.contains(t)) return;
			hide(false);
		};
		const onScroll = (e: Event) => {
			if (menu?.contains(e.target as Node)) return;
			hide(false);
		};
		document.addEventListener('pointerdown', onPointer, true);
		window.addEventListener('scroll', onScroll, true);
		window.addEventListener('resize', place);
		return () => {
			document.removeEventListener('pointerdown', onPointer, true);
			window.removeEventListener('scroll', onScroll, true);
			window.removeEventListener('resize', place);
		};
	});

	const triggerProps = $derived({
		'aria-haspopup': 'menu',
		'aria-expanded': open,
		'aria-controls': open ? menuId : undefined,
		'aria-label': label,
		title: label,
		onclick: toggle,
		onkeydown: onTriggerKeydown
	});
</script>

<span class="anchor" bind:this={anchor}>
	{@render trigger(triggerProps)}
</span>

{#if open}
	<div
		bind:this={menu}
		id={menuId}
		class="menu"
		role="menu"
		tabindex="-1"
		aria-label={label}
		style:top="{pos.top}px"
		style:left={align === 'start' ? `${pos.left}px` : undefined}
		style:right={align === 'end' ? `${pos.right}px` : undefined}
		onkeydown={onMenuKeydown}
	>
		{#each items as item, i (i)}
			{#if 'separator' in item}
				<div class="sep" role="separator"></div>
			{:else if 'heading' in item}
				<div class="heading">{item.heading}</div>
			{:else}
				{@const Icon = item.icon}
				<button
					type="button"
					role="menuitem"
					class="item"
					class:danger={item.danger}
					disabled={item.disabled}
					onclick={() => select(item)}
				>
					<span class="icon">
						{#if Icon}<Icon size={14} aria-hidden={true} />{/if}
					</span>
					<span class="text">{item.label}</span>
					{#if item.hint}<span class="hint">{item.hint}</span>{/if}
				</button>
			{/if}
		{/each}
	</div>
{/if}

<style>
	.anchor {
		display: inline-flex;
	}

	.menu {
		position: fixed;
		z-index: 900;
		min-width: 200px;
		max-width: 320px;
		padding: 4px;
		border: 1px solid var(--border);
		border-radius: var(--radius);
		background: var(--surface);
		box-shadow: var(--shadow-pop);
		animation: fade 0.1s ease-out;
	}

	.item {
		display: flex;
		align-items: center;
		gap: 8px;
		width: 100%;
		height: 30px;
		padding: 0 8px;
		border: none;
		border-radius: var(--radius-sm);
		background: none;
		color: var(--text);
		font-size: var(--fs-md);
		text-align: left;
	}

	.item:hover:not(:disabled),
	.item:focus-visible {
		background: var(--surface-2);
		box-shadow: none;
	}

	.item:disabled {
		opacity: 0.45;
	}

	.item.danger {
		color: var(--danger);
	}
	.item.danger:hover:not(:disabled),
	.item.danger:focus-visible {
		background: var(--danger-soft);
	}

	.icon {
		display: inline-flex;
		width: 16px;
		color: var(--text-subtle);
	}
	.danger .icon {
		color: inherit;
	}

	.text {
		flex: 1;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.hint {
		color: var(--text-subtle);
		font-size: var(--fs-xs);
	}

	.sep {
		height: 1px;
		margin: 4px 0;
		background: var(--border);
	}

	.heading {
		padding: 6px 8px 4px;
		color: var(--text-subtle);
		font-size: var(--fs-xs);
		font-weight: 600;
		letter-spacing: 0.02em;
	}

	@keyframes fade {
		from {
			opacity: 0;
			transform: translateY(-2px);
		}
	}
</style>
