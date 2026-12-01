<script lang="ts">
	import type { Snippet } from 'svelte';
	import { tick } from 'svelte';

	let {
		open = $bindable(false),
		label,
		align = 'end',
		width = 340,
		trigger,
		children
	}: {
		open?: boolean;
		label: string;
		align?: 'start' | 'end';
		width?: number;
		/** トリガー要素。受け取った属性を <button> に展開すること */
		trigger: Snippet<[Record<string, unknown>]>;
		children: Snippet;
	} = $props();

	let anchor = $state<HTMLSpanElement>();
	let panel = $state<HTMLDivElement>();
	let pos = $state({ top: 0, left: 0, right: 0 });
	const panelId = `popover-${Math.random().toString(36).slice(2, 9)}`;

	function place() {
		const btn = anchor?.firstElementChild as HTMLElement | null;
		if (!btn) return;
		const r = btn.getBoundingClientRect();
		pos = {
			top: r.bottom + 6,
			left: Math.max(8, Math.min(r.left, window.innerWidth - width - 8)),
			right: Math.max(8, window.innerWidth - r.right)
		};
	}

	$effect(() => {
		if (!open) return;
		tick().then(() => {
			place();
			panel?.focus();
		});
		const onPointer = (e: PointerEvent) => {
			const t = e.target as Node;
			if (panel?.contains(t) || anchor?.contains(t)) return;
			// モーダル（dialog）内の操作では閉じない
			if ((t as Element).closest?.('dialog')) return;
			open = false;
		};
		const onKey = (e: KeyboardEvent) => {
			if (e.key === 'Escape' && !document.querySelector('dialog[open]')) {
				open = false;
				(anchor?.firstElementChild as HTMLElement | null)?.focus();
			}
		};
		document.addEventListener('pointerdown', onPointer, true);
		document.addEventListener('keydown', onKey);
		window.addEventListener('resize', place);
		return () => {
			document.removeEventListener('pointerdown', onPointer, true);
			document.removeEventListener('keydown', onKey);
			window.removeEventListener('resize', place);
		};
	});

	const triggerProps = $derived({
		'aria-haspopup': 'dialog',
		'aria-expanded': open,
		'aria-controls': open ? panelId : undefined,
		onclick: () => (open = !open)
	});
</script>

<span class="anchor" bind:this={anchor}>
	{@render trigger(triggerProps)}
</span>

{#if open}
	<div
		bind:this={panel}
		id={panelId}
		class="popover"
		role="dialog"
		aria-label={label}
		tabindex="-1"
		style:top="{pos.top}px"
		style:left={align === 'start' ? `${pos.left}px` : undefined}
		style:right={align === 'end' ? `${pos.right}px` : undefined}
		style:width="min({width}px, calc(100vw - 16px))"
	>
		{@render children()}
	</div>
{/if}

<style>
	.anchor {
		display: inline-flex;
	}

	.popover {
		position: fixed;
		z-index: 800;
		max-height: calc(100vh - 80px);
		overflow-y: auto;
		border: 1px solid var(--border);
		border-radius: 8px;
		background: var(--surface);
		color: var(--text);
		box-shadow: var(--shadow-pop);
		animation: fade 0.12s ease-out;
	}

	.popover:focus-visible {
		box-shadow: var(--shadow-pop);
	}

	@keyframes fade {
		from {
			opacity: 0;
			transform: translateY(-4px);
		}
	}
</style>
