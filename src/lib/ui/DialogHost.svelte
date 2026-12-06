<script lang="ts">
	import { t } from '#lib/ui/i18n.svelte.ts';
	import { tick } from 'svelte';
	import Modal from './Modal.svelte';
	import Button from './Button.svelte';
	import { dialogs } from './dialogs.svelte';

	const req = $derived(dialogs.current);

	let value = $state('');
	let touched = $state(false);
	let input = $state<HTMLInputElement>();

	const validationError = $derived(
		req?.kind === 'prompt' ? (req.options.validate?.(value) ?? null) : null
	);

	// 新しいリクエストが来たら入力欄を初期化する
	$effect(() => {
		const current = req;
		if (current?.kind !== 'prompt') return;
		value = current.options.defaultValue ?? '';
		touched = false;
		tick().then(() => {
			if (!input) return;
			input.focus();
			const range = current.options.selectRange;
			if (range) input.setSelectionRange(range[0], range[1]);
			else input.select();
		});
	});

	function cancel() {
		if (!req) return;
		dialogs.settle(req.kind === 'confirm' ? false : null);
	}

	function submitPrompt(e: SubmitEvent) {
		e.preventDefault();
		touched = true;
		if (validationError) return;
		dialogs.settle(value);
	}
</script>

{#if req?.kind === 'confirm'}
	<Modal open title={req.options.title} size="sm" onClose={cancel}>
		{#if req.options.message}<p class="message">{t(req.options.message)}</p>{/if}
		{#snippet footer()}
			<Button onclick={cancel}>{req.options.cancelLabel ?? t('キャンセル')}</Button>
			<Button
				variant={req.options.danger ? 'danger' : 'primary'}
				onclick={() => dialogs.settle(true)}
				autofocus
			>
				{req.options.confirmLabel ?? 'OK'}
			</Button>
		{/snippet}
	</Modal>
{:else if req?.kind === 'alert'}
	<Modal open title={req.options.title} size="sm" onClose={() => dialogs.settle(undefined)}>
		{#if req.options.message}<p class="message">{t(req.options.message)}</p>{/if}
		{#snippet footer()}
			<Button variant="primary" onclick={() => dialogs.settle(undefined)} autofocus>
				{req.options.okLabel ?? 'OK'}
			</Button>
		{/snippet}
	</Modal>
{:else if req?.kind === 'prompt'}
	<Modal open title={req.options.title} size="sm" onClose={cancel}>
		<form id="prompt-form" class="prompt" onsubmit={submitPrompt} novalidate>
			{#if req.options.message}<p class="message">{t(req.options.message)}</p>{/if}
			<label class="field">
				{#if req.options.label}<span class="field-label">{req.options.label}</span>{/if}
				<input
					bind:this={input}
					class="input"
					bind:value
					placeholder={req.options.placeholder}
					aria-invalid={touched && validationError ? true : undefined}
					oninput={() => (touched = true)}
				/>
			</label>
			{#if touched && validationError}
				<p class="error" role="alert">{validationError}</p>
			{/if}
		</form>
		{#snippet footer()}
			<Button onclick={cancel}>{t('キャンセル')}</Button>
			<Button variant="primary" type="submit" form="prompt-form" disabled={Boolean(validationError)}>
				{req.options.confirmLabel ?? 'OK'}
			</Button>
		{/snippet}
	</Modal>
{/if}

<style>
	.message {
		color: var(--text-muted);
		white-space: pre-wrap;
	}

	.prompt {
		display: flex;
		flex-direction: column;
		gap: 12px;
	}

	.prompt .input {
		width: 100%;
	}

	.error {
		color: var(--danger);
		font-size: var(--fs-sm);
	}
</style>
