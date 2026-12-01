<script lang="ts">
	import {
		publishArtifact,
		type ArtifactMode,
		type PublishArtifactResult
	} from '../../lib/client/publishArtifact';

	interface Props {
		open: boolean;
		isLoggedIn: boolean;
		defaultTitle: string;
		defaultMode: ArtifactMode;
		existingSlug?: string;
		existingAllowPdfDownload?: boolean;
		/** 現在のプロジェクト（プリロード含む）をコンパイルして SVG 配列を返すコールバック */
		compileSvgPages: () => Promise<string[]>;
		/** allowPdfDownload=true 時のみ呼び出される PDF バイナリ生成コールバック */
		compilePdfBytes: () => Promise<Uint8Array>;
		onPublished: (result: PublishArtifactResult) => Promise<void> | void;
		onClose: () => void;
	}

	let {
		open,
		isLoggedIn,
		defaultTitle,
		defaultMode,
		existingSlug,
		existingAllowPdfDownload = false,
		compileSvgPages,
		compilePdfBytes,
		onPublished,
		onClose
	}: Props = $props();

	let title = $state('');
	let mode = $state<ArtifactMode>('slide');
	let allowPdfDownload = $state(false);
	let currentSlug = $state<string | undefined>(undefined);

	let isSubmitting = $state(false);
	let errorMessage = $state<string | null>(null);
	let successMessage = $state<string | null>(null);
	let copied = $state(false);

	const shareUrl = $derived(
		currentSlug && typeof window !== 'undefined'
			? `${window.location.origin}/v/${currentSlug}`
			: currentSlug
				? `/v/${currentSlug}`
				: ''
	);

	$effect(() => {
		if (open) {
			title = defaultTitle;
			mode = defaultMode;
			allowPdfDownload = existingAllowPdfDownload;
			currentSlug = existingSlug;
			errorMessage = null;
			successMessage = null;
			copied = false;
		}
	});

	async function handleSubmit(event: SubmitEvent) {
		event.preventDefault();
		if (isSubmitting) return;

		isSubmitting = true;
		errorMessage = null;
		successMessage = null;

		try {
			const svgPages = await compileSvgPages();
			const pdfBytes = allowPdfDownload ? await compilePdfBytes() : null;

			const result = await publishArtifact({
				slug: currentSlug,
				title,
				mode,
				allowPdfDownload,
				svgPages,
				pdfBytes
			});

			currentSlug = result.slug;
			await onPublished(result);
			successMessage = existingSlug
				? '公開中の生成物を最新の状態で上書き更新しました。'
				: '閲覧専用リンクを発行しました。';
		} catch (err) {
			errorMessage = err instanceof Error ? err.message : '共有リンクの発行中にエラーが発生しました。';
		} finally {
			isSubmitting = false;
		}
	}

	async function handleCopyUrl() {
		if (!shareUrl) return;
		try {
			await navigator.clipboard.writeText(shareUrl);
			copied = true;
			setTimeout(() => {
				copied = false;
			}, 2000);
		} catch {
			errorMessage = 'クリップボードへのコピーに失敗しました。手動で URL をコピーしてください。';
		}
	}

	function handleBackdropClick(event: MouseEvent) {
		if (event.target === event.currentTarget && !isSubmitting) {
			onClose();
		}
	}
</script>

{#if open}
	<!-- svelte-ignore a11y_click_events_have_key_events -->
	<!-- svelte-ignore a11y_no_static_element_interactions -->
	<div class="modal-backdrop" onclick={handleBackdropClick}>
		<div class="modal-panel" role="dialog" aria-modal="true" aria-labelledby="publish-modal-title">
			<header class="modal-header">
				<h2 id="publish-modal-title">
					{currentSlug ? '共有リンクの更新・管理' : '生成物の共有リンク発行'}
				</h2>
				<button
					type="button"
					class="close-btn"
					onclick={onClose}
					disabled={isSubmitting}
					aria-label="閉じる"
				>
					✕
				</button>
			</header>

			{#if !isLoggedIn}
				<div class="modal-body">
					<p class="notice-text">
						ソースコードを非公開にしたままスライドや PDF の閲覧専用リンク（<code>/v/...</code>）を発行するには、GitHub アカウントでのサインインが必要です。
					</p>
					<div class="modal-actions">
						<button type="button" class="btn-secondary" onclick={onClose}>閉じる</button>
						<a href="/api/auth/github/login" class="btn-primary">GitHub でサインイン</a>
					</div>
				</div>
			{:else}
				<form class="modal-body" onsubmit={handleSubmit}>
					<p class="privacy-note">
						コンパイル済みの表示データのみが公開されます。<code>.typ</code> ソースコードや非 Push プリロードファイルはサーバーへ送信されません。
					</p>

					<label class="field">
						<span class="field-label">公開タイトル</span>
						<input
							type="text"
							bind:value={title}
							required
							maxlength={120}
							placeholder="例: 第3回 輪講資料"
							disabled={isSubmitting}
						/>
					</label>

					<fieldset class="field">
						<legend class="field-label">閲覧ビューアの表示モード</legend>
						<div class="radio-group">
							<label class="radio-card" class:selected={mode === 'slide'}>
								<input
									type="radio"
									name="artifact-mode"
									value="slide"
									bind:group={mode}
									disabled={isSubmitting}
								/>
								<div>
									<strong>スライドモード</strong>
									<span>1ページずつ表示・矢印キー送り・全画面対応</span>
								</div>
							</label>
							<label class="radio-card" class:selected={mode === 'pdf'}>
								<input
									type="radio"
									name="artifact-mode"
									value="pdf"
									bind:group={mode}
									disabled={isSubmitting}
								/>
								<div>
									<strong>ドキュメント（PDF）モード</strong>
									<span>全ページを縦スクロールで連続閲覧</span>
								</div>
							</label>
						</div>
					</fieldset>

					<label class="toggle-row">
						<input type="checkbox" bind:checked={allowPdfDownload} disabled={isSubmitting} />
						<span>閲覧ページで配布用 PDF のダウンロードを許可する</span>
					</label>

					{#if shareUrl}
						<div class="share-url-box">
							<span class="field-label">発行済み閲覧専用 URL</span>
							<div class="url-copy-row">
								<input type="text" readonly value={shareUrl} onclick={(e) => e.currentTarget.select()} />
								<button type="button" class="btn-secondary" onclick={handleCopyUrl}>
									{copied ? 'コピー完了' : 'URL コピー'}
								</button>
								<a href={shareUrl} target="_blank" rel="noopener noreferrer" class="btn-secondary">
									開く ↗
								</a>
							</div>
						</div>
					{/if}

					{#if errorMessage}
						<p class="alert alert-error">{errorMessage}</p>
					{/if}

					{#if successMessage}
						<p class="alert alert-success">{successMessage}</p>
					{/if}

					<footer class="modal-actions">
						<button type="button" class="btn-secondary" onclick={onClose} disabled={isSubmitting}>
							閉じる
						</button>
						<button type="submit" class="btn-primary" disabled={isSubmitting}>
							{#if isSubmitting}
								コンパイル・送信中...
							{:else if currentSlug}
								最新の状態で上書き更新
							{:else}
								共有リンクを発行
							{/if}
						</button>
					</footer>
				</form>
			{/if}
		</div>
	</div>
{/if}

<style>
	.modal-backdrop {
		position: fixed;
		inset: 0;
		background: rgba(15, 23, 42, 0.55);
		display: grid;
		place-items: center;
		z-index: 1000;
		padding: 1rem;
	}
	.modal-panel {
		width: min(540px, 100%);
		background: var(--bg-surface, #ffffff);
		color: var(--text-primary, #0f172a);
		border: 1px solid var(--border-color, #e2e8f0);
		border-radius: 12px;
		box-shadow: 0 20px 40px rgba(0, 0, 0, 0.2);
		overflow: hidden;
	}
	.modal-header {
		display: flex;
		align-items: center;
		justify-content: space-between;
		padding: 1rem 1.25rem;
		border-bottom: 1px solid var(--border-color, #e2e8f0);
	}
	.modal-header h2 {
		margin: 0;
		font-size: 1.05rem;
		font-weight: 600;
	}
	.close-btn {
		background: transparent;
		border: none;
		font-size: 1rem;
		cursor: pointer;
		color: var(--text-secondary, #64748b);
		padding: 0.25rem 0.5rem;
	}
	.modal-body {
		padding: 1.25rem;
		display: flex;
		flex-direction: column;
		gap: 1rem;
	}
	.privacy-note,
	.notice-text {
		margin: 0;
		font-size: 0.85rem;
		line-height: 1.5;
		color: var(--text-secondary, #475569);
		background: var(--bg-muted, #f8fafc);
		padding: 0.75rem;
		border-radius: 8px;
	}
	.field {
		display: flex;
		flex-direction: column;
		gap: 0.4rem;
		border: none;
		padding: 0;
		margin: 0;
	}
	.field-label {
		font-size: 0.85rem;
		font-weight: 600;
	}
	input[type='text'] {
		width: 100%;
		padding: 0.55rem 0.75rem;
		border: 1px solid var(--border-color, #cbd5e1);
		border-radius: 6px;
		font-size: 0.9rem;
		box-sizing: border-box;
	}
	.radio-group {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 0.6rem;
	}
	.radio-card {
		display: flex;
		align-items: flex-start;
		gap: 0.5rem;
		padding: 0.65rem;
		border: 1px solid var(--border-color, #cbd5e1);
		border-radius: 8px;
		cursor: pointer;
	}
	.radio-card.selected {
		border-color: var(--accent-color, #2563eb);
		background: rgba(37, 99, 235, 0.05);
	}
	.radio-card strong {
		display: block;
		font-size: 0.85rem;
	}
	.radio-card span {
		display: block;
		font-size: 0.75rem;
		color: var(--text-secondary, #64748b);
		margin-top: 0.15rem;
	}
	.toggle-row {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		font-size: 0.88rem;
		cursor: pointer;
	}
	.share-url-box {
		display: flex;
		flex-direction: column;
		gap: 0.4rem;
		padding: 0.75rem;
		border-radius: 8px;
		background: var(--bg-muted, #f1f5f9);
	}
	.url-copy-row {
		display: flex;
		gap: 0.4rem;
	}
	.url-copy-row input {
		flex: 1;
		font-family: monospace;
		font-size: 0.82rem;
	}
	.alert {
		margin: 0;
		padding: 0.65rem 0.8rem;
		border-radius: 6px;
		font-size: 0.85rem;
	}
	.alert-error {
		background: #fef2f2;
		color: #b91c1c;
		border: 1px solid #fecaca;
	}
	.alert-success {
		background: #f0fdf4;
		color: #15803d;
		border: 1px solid #bbf7d0;
	}
	.modal-actions {
		display: flex;
		justify-content: flex-end;
		gap: 0.6rem;
		margin-top: 0.25rem;
	}
	.btn-primary,
	.btn-secondary {
		padding: 0.55rem 1rem;
		border-radius: 6px;
		font-size: 0.88rem;
		font-weight: 500;
		cursor: pointer;
		text-decoration: none;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		white-space: nowrap;
	}
	.btn-primary {
		background: var(--accent-color, #2563eb);
		color: #ffffff;
		border: none;
	}
	.btn-primary:disabled {
		opacity: 0.6;
		cursor: not-allowed;
	}
	.btn-secondary {
		background: var(--bg-surface, #ffffff);
		color: var(--text-primary, #1e293b);
		border: 1px solid var(--border-color, #cbd5e1);
	}
</style>