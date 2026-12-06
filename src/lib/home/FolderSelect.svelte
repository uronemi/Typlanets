<script lang="ts">
	import { t } from '#lib/ui/i18n.svelte.ts';
	import { projectFolders } from '#lib/client/projectFolders.svelte.ts';

	let { value, onChange }: { value: string; onChange: (value: string) => void } = $props();
</script>

<select class="select" {value} onchange={(e) => onChange(e.currentTarget.value)}>
	<option value="">{t('なし')}</option>
	{#each projectFolders.list as name (name)}
		<option value={name}>{name}</option>
	{/each}
</select>
