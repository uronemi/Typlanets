<script lang="ts">
	import { t } from '#lib/ui/i18n.svelte.ts';
	import Button from '#lib/ui/Button.svelte';
	import Modal from '#lib/ui/Modal.svelte';
	import type { ProjectSummary } from '#lib/storage/index.ts';
	import FolderSelect from '#lib/home/FolderSelect.svelte';

	/** 移動するプロジェクト。null のあいだは閉じている */
	let {
		project,
		onMove,
		onClose
	}: { project: ProjectSummary | null; onMove: (id: string, folder: string) => void; onClose: () => void } = $props();

	let target = $state('');
	$effect.pre(() => {
		if (project) target = project.projectFolder ?? '';
	});

	function submit(e: SubmitEvent) {
		e.preventDefault();
		if (project) onMove(project.id, target);
	}
</script>

<Modal open={project !== null} title={t('フォルダに移動')} description={project?.name} {onClose}>
	<form id="move-form" class="form" onsubmit={submit}>
		<label class="field">
			<span class="field-label">{t('移動先')}</span>
			<FolderSelect value={target} onChange={(v) => (target = v)} />
		</label>
	</form>
	{#snippet footer()}
		<Button onclick={onClose}>{t('キャンセル')}</Button>
		<Button variant="primary" type="submit" form="move-form">{t('移動')}</Button>
	{/snippet}
</Modal>

<style>
	.form {
		display: flex;
		flex-direction: column;
		gap: 16px;
	}
</style>
