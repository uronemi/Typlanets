<script lang="ts">
	import {
		Copy,
		Check,
		ExternalLink
	} from '@lucide/svelte';
	import Github from '#lib/ui/GitHubIcon.svelte';
	import Modal from '#lib/ui/Modal.svelte';
	import Button from '#lib/ui/Button.svelte';
	import Banner from '#lib/ui/Banner.svelte';
	import SegmentedControl from '#lib/ui/SegmentedControl.svelte';
	import { toast } from '#lib/ui/toast.svelte.ts';
	import { session } from '#lib/client/session.svelte.ts';
	import {
		publishArtifact,
		type ArtifactMode,
		type PublishArtifactResult
	} from '#lib/client/publishArtifact.ts';

	type Expiry = 'keep' | 'never' | '1d' | '7d' | '30d';

	let {
		open,
		defaultTitle,
		defaultMode,
		existing,
		compileSvgPages,
		compilePdfBytes,
		onPublished,
		onClose
	}: {
		open: boolean;
		defaultTitle: string;
		defaultMode: ArtifactMode;
		existing?: PublishArtifactResult;
		compileSvgPages: () => Promise<string[]>;
		compilePdfBytes: () => Promise<Uint8Array>;
		onPublished: (result: PublishArtifactResult) => Promise<void> | void;
		onClose: () => void;
	} = $props();

	let title = $state('');
	let mode = $state<ArtifactMode>('pdf');
	let allowPdfDownload = $state(false);
	let expiry = $state<Expiry>('never');
	let slug = $state<string | undefined>(undefined);
	let submitting = $state(false);
	let step = $state('');
	let errorMessage = $state<string | null>(null);
	let copied = $state(false);

	const shareUrl = $derived(slug && typeof window !== 'undefined' ? `${window.location.origin}/v/${slug}` : '');

	$effect(() => {
		if (!open) return;
		title = existing?.title ?? defaultTitle;
		mode = existing?.mode ?? defaultMode;
		allowPdfDownload = existing?.allowPdfDownload ?? false;
		expiry = existing ? 'keep' : 'never';
		slug = existing?.slug;
		errorMessage = null;
		copied = false;
	});

	function expiresAtFor(value: Expiry): string | null | undefined {
		if (value === 'keep') return undefined;
		if (value === 'never') return null;
		const days = value === '1d' ? 1 : value === '7d' ? 7 : 30;
		return new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString();
	}

	async function submit(e: SubmitEvent) {
		e.preventDefault();
		if (submitting) return;
		submitting = true;
		errorMessage = null;
		try {
			step = 'コンパイル中…';
			const svgPages = await compileSvgPages();
			const pdfBytes = allowPdfDownload ? await compilePdfBytes() : null;
			step = 'アップロード中…';
			const result = await publishArtifact({
				slug,
				title,
				mode,
				allowPdfDownload,
				svgPages,
				pdfBytes,
				expiresAt: expiresAtFor(expiry)
			});
			const isUpdate = Boolean(slug);
			slug = result.slug;
			await onPublished(result);
			toast.success(isUpdate ? '公開中のリンクを最新の内容に更新しました。' : '共有リンクを発行しました。');
		} catch (err) {
			errorMessage = err instanceof Error ? err.message : '共有リンクの発行に失敗しました。';
		} finally {
			submitting = false;
			step = '';
		}
	}

	async function copyUrl() {
		if (!shareUrl) return;
		try {
			await navigator.clipboard.writeText(shareUrl);
			copied = true;
			setTimeout(() => (copied = false), 1800);
		} catch {
			toast.error('コピーできませんでした。URL を選択して手動でコピーしてください。');
		}
	}
</script>

<Modal {open} title="共有リンク" description="閲覧専用のページとして公開します。" dismissible={!submitting} {onClose}>
	{#if !session.state.authenticated}
		<div class="signin">
			<p>共有リンクの発行にはサインインが必要です。プロジェクトの編集はサインインしなくても続けられます。</p>
			<Button variant="primary" icon={Github} href={session.loginUrl()}>GitHub でサインイン</Button>
		</div>
	{:else}
		<form id="publish-form" class="form" onsubmit={submit}>
			{#if shareUrl}
				<div class="share">
					<span class="field-label">公開中の URL</span>
					<div class="url-row">
						<input class="input mono" readonly value={shareUrl} aria-label="共有 URL" onfocus={(e) => e.currentTarget.select()} />
						<Button icon={copied ? Check : Copy} onclick={copyUrl}>{copied ? 'コピー済み' : 'コピー'}</Button>
						<Button variant="ghost" icon={ExternalLink} href={shareUrl} target="_blank" aria-label="新しいタブで開く" />
					</div>
				</div>
			{/if}

			{#if errorMessage}<Banner tone="danger">{errorMessage}</Banner>{/if}

			<label class="field">
				<span class="field-label">タイトル</span>
				<input class="input" bind:value={title} maxlength="200" required disabled={submitting} />
			</label>

			<div class="field">
				<span class="field-label">表示形式</span>
				<SegmentedControl
					label="表示形式"
					value={mode}
					onChange={(v) => (mode = v)}
					disabled={submitting}
					options={[
						{ value: 'pdf', label: '文書（縦スクロール）' },
						{ value: 'slide', label: 'スライド（1 枚ずつ）' }
					]}
				/>
			</div>

			<label class="field">
				<span class="field-label">有効期限</span>
				<select class="select" bind:value={expiry} disabled={submitting}>
					{#if existing}
						<option value="keep">
							変更しない{existing.expiresAt ? `（${new Date(existing.expiresAt).toLocaleDateString('ja-JP')} まで）` : '（無期限）'}
						</option>
					{/if}
					<option value="never">無期限</option>
					<option value="1d">1 日</option>
					<option value="7d">7 日</option>
					<option value="30d">30 日</option>
				</select>
			</label>

			<label class="checkbox">
				<input type="checkbox" bind:checked={allowPdfDownload} disabled={submitting} />
				<span>閲覧者に PDF のダウンロードを許可する</span>
			</label>

			<p class="field-hint">
				リンクを知っている人は誰でも閲覧できます。プロジェクトを更新したら「最新の内容で更新」で反映してください。
			</p>
		</form>
	{/if}

	{#snippet footer()}
		<Button onclick={onClose} disabled={submitting}>閉じる</Button>
		{#if session.state.authenticated}
			<Button variant="primary" type="submit" form="publish-form" loading={submitting} disabled={!title.trim()}>
				{submitting ? step : slug ? '最新の内容で更新' : 'リンクを発行'}
			</Button>
		{/if}
	{/snippet}
</Modal>

<style>
	.form,
	.signin {
		display: flex;
		flex-direction: column;
		gap: 16px;
	}

	.signin {
		align-items: flex-start;
	}

	.signin p {
		color: var(--text-muted);
	}

	.share {
		display: flex;
		flex-direction: column;
		gap: 6px;
		padding: 12px;
		border: 1px solid var(--border);
		border-radius: var(--radius);
		background: var(--surface-2);
	}

	.url-row {
		display: flex;
		gap: 6px;
	}

	.url-row .input {
		flex: 1;
		font-size: var(--fs-sm);
	}
</style>
