<script lang="ts">
	import { untrack } from 'svelte';
	import { goto } from '$app/navigation';
	import { t } from '#lib/ui/i18n.svelte.ts';
	import Banner from '#lib/ui/Banner.svelte';
	import Button from '#lib/ui/Button.svelte';
	import Modal from '#lib/ui/Modal.svelte';
	import { session } from '#lib/client/session.svelte.ts';
	import { fetchAndCreateProjectFromGitHub } from '#lib/client/importGitHubProject.ts';
	import { requestPersistence } from '#lib/client/projectIO.ts';

	let { open, onClose }: { open: boolean; onClose: () => void } = $props();

	let url = $state('');
	let importing = $state(false);
	let error = $state<string | null>(null);

	// 開くたびに入力を初期化する
	$effect(() => {
		if (!open) return;
		untrack(() => {
			url = '';
			error = null;
		});
	});

	async function submit(e: SubmitEvent) {
		e.preventDefault();
		if (!url.trim() || importing) return;
		importing = true;
		error = null;
		try {
			const id = await fetchAndCreateProjectFromGitHub({ repo: url });
			requestPersistence();
			onClose();
			await goto(`/editor/${id}`);
		} catch (err) {
			error = err instanceof Error ? err.message : t('インポートに失敗しました。');
		} finally {
			importing = false;
		}
	}
</script>

<Modal
	{open}
	title={t('GitHub リポジトリから読み込む')}
	description={t('公開リポジトリの URL または owner/repo')}
	dismissible={!importing}
	{onClose}
>
	<form id="import-form" class="form" onsubmit={submit}>
		{#if error}<Banner tone="danger">{error}</Banner>{/if}
		<label class="field">
			<span class="field-label">{t('リポジトリ')}</span>
			<!-- svelte-ignore a11y_autofocus -->
			<input
				class="input mono"
				bind:value={url}
				placeholder="https://github.com/owner/repo/tree/main/docs"
				disabled={importing}
				autofocus
			/>
			<span class="field-hint">
				{t('ブランチやフォルダを含む URL も使えます。')}
				{session.state.authenticated
					? t('連携中のアカウントで見られる非公開リポジトリも読み込めます。')
					: t('非公開リポジトリを読み込むにはサインインしてください。')}
			</span>
		</label>
	</form>
	{#snippet footer()}
		<Button onclick={onClose} disabled={importing}>{t('キャンセル')}</Button>
		<Button variant="primary" type="submit" form="import-form" loading={importing} disabled={!url.trim()}>
			{t('読み込む')}
		</Button>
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
