<script lang="ts">
	import { onMount, type Snippet } from 'svelte';
	import AppHeader from '#lib/components/AppHeader.svelte';
	import { sync } from '#lib/client/sync.svelte.ts';

	let { children }: { children: Snippet } = $props();

	onMount(() => sync.start());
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
