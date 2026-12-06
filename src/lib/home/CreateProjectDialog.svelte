<script lang="ts">
	import { untrack } from 'svelte';
	import { goto } from '$app/navigation';
	import { FileText, Presentation } from '@lucide/svelte';
	import { t } from '#lib/ui/i18n.svelte.ts';
	import Button from '#lib/ui/Button.svelte';
	import Modal from '#lib/ui/Modal.svelte';
	import SegmentedControl from '#lib/ui/SegmentedControl.svelte';
	import type { EditorMode } from '#lib/storage/index.ts';
	import { projectFolders } from '#lib/client/projectFolders.svelte.ts';
	import { createBlankProject } from '#lib/client/projectIO.ts';
	import FolderSelect from '#lib/home/FolderSelect.svelte';

	let {
		open,
		initialMode = 'pdf',
		initialFolder = '',
		onClose
	}: { open: boolean; initialMode?: EditorMode; initialFolder?: string; onClose: () => void } = $props();

	let name = $state('');
	let mode = $state<EditorMode>('pdf');
	let folder = $state('');
	let creating = $state(false);

	// 開くたびに入力を初期化する
	$effect(() => {
		if (!open) return;
		untrack(() => {
			name = '';
			mode = initialMode;
			folder = initialFolder;
		});
	});

	async function submit(e: SubmitEvent) {
		e.preventDefault();
		if (creating) return;
		creating = true;
		try {
			await goto(`/editor/${await createBlankProject({ name, mode, folder })}`);
		} finally {
			creating = false;
		}
	}
</script>

<Modal {open} title={t('新規プロジェクト')} {onClose}>
	<form id="create-form" class="form" onsubmit={submit}>
		<label class="field">
			<span class="field-label">{t('プロジェクト名')}</span>
			<!-- svelte-ignore a11y_autofocus -->
			<input class="input" bind:value={name} placeholder={t('無題のプロジェクト')} autofocus />
		</label>
		<div class="field">
			<span class="field-label">{t('種類')}</span>
			<SegmentedControl
				label={t('プロジェクトの種類')}
				value={mode}
				onChange={(next) => (mode = next)}
				options={[
					{ value: 'pdf', label: t('ドキュメント'), icon: FileText },
					{ value: 'slide', label: t('スライド'), icon: Presentation }
				]}
			/>
			<span class="field-hint">
				{mode === 'slide' ? t('スライドをカード形式で編集できます。') : t('レポートや論文などのドキュメントです。')}
				{t('あとから切り替えることもできます。')}
			</span>
		</div>
		{#if projectFolders.list.length > 0}
			<label class="field">
				<span class="field-label">{t('フォルダ')}</span>
				<FolderSelect value={folder} onChange={(v) => (folder = v)} />
			</label>
		{/if}
	</form>
	{#snippet footer()}
		<Button onclick={onClose}>{t('キャンセル')}</Button>
		<Button variant="primary" type="submit" form="create-form" loading={creating}>{t('作成')}</Button>
	{/snippet}
</Modal>

<style>
	.form {
		display: flex;
		flex-direction: column;
		gap: 16px;
	}

	.form .input {
		width: 100%;
	}
</style>
