<script lang="ts">
	import { t, dateLocale } from '#lib/ui/i18n.svelte.ts';
	import {
		Copy,
		Check,
		ExternalLink
	} from '@lucide/svelte';
	import Github from '#lib/ui/GitHubIcon.svelte';
	import Modal from '#lib/ui/Modal.svelte';
	import Button from '#lib/ui/Button.svelte';
	import Banner from '#lib/ui/Banner.svelte';
	import { toast } from '#lib/ui/toast.svelte.ts';
	import { session } from '#lib/client/session.svelte.ts';
	import {
		expiresAtFor,
		publishArtifact,
		type ExpiryChoice,
		type ArtifactMode,
		type PublishArtifactResult
	} from '#lib/client/publishArtifact.ts';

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
	let allowPdfDownload = $state(false);
	let expiry = $state<ExpiryChoice>('never');
	let slug = $state<string | undefined>(undefined);
	let submitting = $state(false);
	let step = $state('');
	let errorMessage = $state<string | null>(null);
	let copied = $state(false);

	const shareUrl = $derived(slug && typeof window !== 'undefined' ? `${window.location.origin}/v/${slug}` : '');

	$effect(() => {
		if (!open) return;
		title = existing?.title ?? defaultTitle;
		allowPdfDownload = existing?.allowPdfDownload ?? false;
		// 期限が残っていればそのまま、切れていれば 7 日で出し直す
		expiry = !existing?.expiresAt ? 'never' : Date.parse(existing.expiresAt) > Date.now() ? 'keep' : '7d';
		slug = existing?.slug;
		errorMessage = null;
		copied = false;
	});

	const currentExpiry = $derived(
		existing?.expiresAt ? new Date(existing.expiresAt).toLocaleDateString(dateLocale()) : null
	);

	async function submit(e: SubmitEvent) {
		e.preventDefault();
		if (submitting) return;
		submitting = true;
		errorMessage = null;
		try {
			step = t('コンパイル中…');
			const svgPages = await compileSvgPages();
			const pdfBytes = allowPdfDownload ? await compilePdfBytes() : null;
			step = t('アップロード中…');
			const result = await publishArtifact({
				slug,
				title,
				mode: defaultMode,
				allowPdfDownload,
				svgPages,
				pdfBytes,
				expiresAt: expiresAtFor(expiry, existing?.expiresAt)
			});
			const isUpdate = Boolean(slug) && result.slug === slug;
			const replaced = Boolean(slug) && result.slug !== slug;
			slug = result.slug;
			await onPublished(result);
			toast.success(
				isUpdate ? 'リンクを更新しました。' : replaced ? '以前のリンクが見つからないため、新しいリンクを発行しました。' : t('リンクを発行しました。')
			);
		} catch (err) {
			errorMessage = err instanceof Error ? err.message : t('共有リンクの発行に失敗しました。');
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
			toast.error(t('コピーできませんでした。'));
		}
	}
</script>

<Modal {open} title={t('共有リンク')} dismissible={!submitting} {onClose}>
	{#if !session.state.authenticated}
		<div class="signin">
			<p>{t('リンクの発行にはサインインが必要です。')}</p>
			<Button variant="primary" icon={Github} href={session.loginUrl()}>{t('GitHub でサインイン')}</Button>
		</div>
	{:else}
		<form id="publish-form" class="form" onsubmit={submit}>
			{#if shareUrl}
				<div class="share">
					<span class="field-label">{t('公開中の URL')}</span>
					<div class="url-row">
						<input class="input mono" readonly value={shareUrl} aria-label={t('共有 URL')} onfocus={(e) => e.currentTarget.select()} />
						<Button icon={copied ? Check : Copy} onclick={copyUrl}>{copied ? t('コピー済み') : t('コピー')}</Button>
						<Button variant="ghost" icon={ExternalLink} href={shareUrl} target="_blank" aria-label={t('新しいタブで開く')} />
					</div>
				</div>
			{/if}

			{#if errorMessage}<Banner tone="danger">{errorMessage}</Banner>{/if}

			<label class="field">
				<span class="field-label">{t('タイトル')}</span>
				<input class="input" bind:value={title} maxlength="200" required disabled={submitting} />
			</label>

			<label class="field">
				<span class="field-label">{t('有効期限')}</span>
				<select class="select" bind:value={expiry} disabled={submitting}>
					{#if existing?.expiresAt && Date.parse(existing.expiresAt) > Date.now()}
						<option value="keep">{t('変更しない')}</option>
					{/if}
					<option value="never">{t('無期限')}</option>
					<option value="1d">{t('1 日')}</option>
					<option value="7d">{t('7 日')}</option>
					<option value="30d">{t('30 日')}</option>
				</select>
				{#if currentExpiry}<span class="field-hint">{t`現在の期限: ${currentExpiry}`}</span>{/if}
			</label>

			<label class="checkbox">
				<input type="checkbox" bind:checked={allowPdfDownload} disabled={submitting} />
				<span>{t('閲覧者に PDF のダウンロードを許可する')}</span>
			</label>

			<p class="field-hint">
				{t('リンクを知っている人は誰でも閲覧できます。')}
			</p>
		</form>
	{/if}

	{#snippet footer()}
		<Button onclick={onClose} disabled={submitting}>{t('閉じる')}</Button>
		{#if session.state.authenticated}
			<Button variant="primary" type="submit" form="publish-form" loading={submitting} disabled={!title.trim()}>
				{submitting ? step : slug ? t('最新の内容で更新') : t('リンクを発行')}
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
