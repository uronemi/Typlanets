<script lang="ts">
	import { t } from '#lib/ui/i18n.svelte.ts';
	import type { Snippet } from 'svelte';
	import { X } from '@lucide/svelte';
	import IconButton from './IconButton.svelte';

	let {
		open,
		title,
		description,
		size = 'md',
		dismissible = true,
		onClose,
		children,
		footer
	}: {
		open: boolean;
		title: string;
		description?: string;
		size?: 'sm' | 'md' | 'lg';
		/** false の場合、Esc・背景クリック・× で閉じない（処理中など） */
		dismissible?: boolean;
		onClose: () => void;
		children?: Snippet;
		footer?: Snippet;
	} = $props();

	let dialog = $state<HTMLDialogElement>();
	const titleId = `modal-title-${Math.random().toString(36).slice(2, 9)}`;

	// ネイティブ <dialog> の showModal() でフォーカストラップ・背景の inert 化・Esc を任せる
	$effect(() => {
		const el = dialog;
		if (!el) return;
		if (open && !el.open) {
			el.showModal();
		} else if (!open && el.open) {
			el.close();
		}
	});

	function handleCancel(e: Event) {
		e.preventDefault();
		if (dismissible) onClose();
	}

	function handleBackdropClick(e: MouseEvent) {
		if (e.target === dialog && dismissible) onClose();
	}
</script>

<dialog
	bind:this={dialog}
	class="modal {size}"
	aria-labelledby={titleId}
	oncancel={handleCancel}
	onclick={handleBackdropClick}
>
	{#if open}
		<div class="panel">
			<header class="head">
				<div class="titles">
					<h2 id={titleId}>{title}</h2>
					{#if description}<p class="desc">{description}</p>{/if}
				</div>
				{#if dismissible}
					<IconButton icon={X} label={t('閉じる')} size="sm" onclick={onClose} />
				{/if}
			</header>
			{#if children}
				<div class="body">{@render children()}</div>
			{/if}
			{#if footer}
				<footer class="foot">{@render footer()}</footer>
			{/if}
		</div>
	{/if}
</dialog>

<style>
	.modal {
		padding: 0;
		border: 1px solid var(--border);
		border-radius: 8px;
		background: var(--surface);
		color: var(--text);
		box-shadow: var(--shadow-pop);
		width: min(520px, calc(100vw - 32px));
		max-height: min(86vh, 900px);
		overflow: hidden;
	}

	.sm {
		width: min(420px, calc(100vw - 32px));
	}
	.lg {
		width: min(760px, calc(100vw - 32px));
	}

	.modal[open] {
		animation: pop 0.14s ease-out;
	}

	.modal::backdrop {
		background: var(--overlay);
		backdrop-filter: blur(2px);
	}

	.panel {
		display: flex;
		flex-direction: column;
		max-height: min(86vh, 900px);
	}

	.head {
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		gap: 12px;
		padding: 16px 16px 12px 20px;
		border-bottom: 1px solid var(--border);
	}

	.titles h2 {
		font-size: var(--fs-lg);
	}

	.desc {
		margin-top: 4px;
		color: var(--text-muted);
		font-size: var(--fs-md);
	}

	.body {
		padding: 16px 20px;
		overflow-y: auto;
	}

	.foot {
		display: flex;
		justify-content: flex-end;
		flex-wrap: wrap;
		gap: 8px;
		padding: 12px 20px;
		border-top: 1px solid var(--border);
		background: var(--surface-2);
	}

	@keyframes pop {
		from {
			opacity: 0;
			transform: translateY(6px) scale(0.985);
		}
	}
</style>
