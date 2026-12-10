<script lang="ts">
	import { t } from '#lib/ui/i18n.svelte.ts';
	import { TriangleAlert } from '@lucide/svelte';
	import Modal from '#lib/ui/Modal.svelte';
	import Button from '#lib/ui/Button.svelte';
	import type { PushConflictInfo } from '#lib/client/github.ts';

	let {
		conflict,
		pushing = false,
		leaveLabel,
		onForce,
		onLeave,
		onClose
	}: {
		conflict: PushConflictInfo | null;
		pushing?: boolean;
		/** 指定時は「Push せずに移動」ボタンを表示する */
		leaveLabel?: string;
		onForce: () => void;
		onLeave?: () => void;
		onClose: () => void;
	} = $props();

	const title = $derived(
		conflict?.reason === 'existing_files' ? t('配置先に同名のファイルがあります') : t('リモートに新しい変更があります')
	);
</script>

<Modal open={Boolean(conflict)} {title} dismissible={!pushing} {onClose}>
	{#if conflict}
		<div class="body">
			<div class="lead">
				<TriangleAlert size={18} aria-hidden={true} />
				<p>{conflict.message}</p>
			</div>

			{#if conflict.conflictingFiles.length > 0}
				<div class="files">
					<p class="label">{t`上書きされるファイル（${conflict.conflictingFiles.length} 件）`}</p>
					<ul>
						{#each conflict.conflictingFiles as path (path)}
							<li><code>{path}</code></li>
						{/each}
					</ul>
				</div>
			{/if}

			{#if conflict.lastCommitSha || conflict.remoteHeadSha}
				<dl class="meta">
					{#if conflict.lastCommitSha}
						<dt>{t('前回の同期')}</dt>
						<dd><code>{conflict.lastCommitSha.slice(0, 7)}</code></dd>
					{/if}
					{#if conflict.remoteHeadSha}
						<dt>{t('リモートの最新')}</dt>
						<dd><code>{conflict.remoteHeadSha.slice(0, 7)}</code></dd>
					{/if}
				</dl>
			{/if}

			<p class="note">
				{t('上書きしても、リモートの変更はコミット履歴に残ります。')}
			</p>
		</div>
	{/if}

	{#snippet footer()}
		<Button onclick={onClose} disabled={pushing}>{t('キャンセル')}</Button>
		{#if leaveLabel && onLeave}
			<Button onclick={onLeave} disabled={pushing}>{leaveLabel}</Button>
		{/if}
		<Button variant="danger" loading={pushing} onclick={onForce}>{t('上書きして Push')}</Button>
	{/snippet}
</Modal>

<style>
	.body {
		display: flex;
		flex-direction: column;
		gap: 14px;
	}

	.lead {
		display: flex;
		gap: 10px;
		color: var(--warning);
	}

	.lead p {
		color: var(--text);
	}

	.lead :global(svg) {
		flex: none;
		margin-top: 2px;
	}

	.label {
		margin-bottom: 6px;
		font-size: var(--fs-sm);
		color: var(--text-muted);
	}

	ul {
		margin: 0;
		padding: 8px 12px;
		max-height: 160px;
		overflow-y: auto;
		list-style: none;
		border: 1px solid var(--border);
		border-radius: var(--radius);
		background: var(--surface-2);
	}

	li {
		padding: 2px 0;
	}

	.meta {
		display: grid;
		grid-template-columns: max-content 1fr;
		gap: 4px 16px;
		margin: 0;
		font-size: var(--fs-sm);
	}

	dt {
		color: var(--text-muted);
	}

	dd {
		margin: 0;
	}

	.note {
		color: var(--text-subtle);
		font-size: var(--fs-sm);
	}
</style>
