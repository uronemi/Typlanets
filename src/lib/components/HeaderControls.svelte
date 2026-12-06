<script lang="ts">
	import { Languages, Moon, Sun } from '@lucide/svelte';
	import IconButton from '#lib/ui/IconButton.svelte';
	import { i18n, t } from '#lib/ui/i18n.svelte.ts';
	import { theme } from '#lib/ui/theme.svelte.ts';

	let { tone = 'on-sky' }: { tone?: 'default' | 'on-sky' } = $props();

	const dark = $derived(theme.resolved === 'dark');
</script>

<div class="controls">
	<button
		type="button"
		class="lang {tone}"
		onclick={() => i18n.toggle()}
		aria-label={t('言語を切り替え (English)')}
		title={t('言語を切り替え (English)')}
	>
		<Languages size={16} aria-hidden={true} />
		<span>{i18n.locale === 'ja' ? 'JA' : 'EN'}</span>
	</button>
	<IconButton
		icon={dark ? Sun : Moon}
		label={dark ? t('ライトモードに切り替え') : t('ダークモードに切り替え')}
		{tone}
		onclick={() => theme.toggle()}
	/>
</div>

<style>
	.controls {
		display: inline-flex;
		align-items: center;
		gap: 2px;
	}

	.lang {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		height: 30px;
		padding: 0 8px;
		border: none;
		border-radius: var(--radius-sm);
		background: none;
		font-size: var(--fs-xs);
		font-weight: 600;
		color: var(--text-muted);
	}

	.lang.on-sky {
		color: var(--on-sky-muted);
	}

	.lang:hover {
		background: var(--surface-3);
		color: var(--text);
	}

	.lang.on-sky:hover {
		background: rgba(255, 255, 255, 0.12);
		color: var(--on-sky);
	}
</style>
