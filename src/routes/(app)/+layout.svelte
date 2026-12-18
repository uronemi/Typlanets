<script lang="ts">
	import type { Snippet } from 'svelte';
	import AppHeader from '#lib/components/AppHeader.svelte';

	let { children }: { children: Snippet } = $props();
</script>

<div class="shell">
	<AppHeader />
	<main>{@render children()}</main>
</div>

<style>
	.shell {
		min-height: 100%;
		display: flex;
		flex-direction: column;
	}

	main {
		flex: 1;
	}
</style>
