<script lang="ts">
	import '../app.css';
	import { onMount, type Snippet } from 'svelte';
	import favicon from '#lib/assets/favicon.svg';
	import DialogHost from '#lib/ui/DialogHost.svelte';
	import ToastHost from '#lib/ui/ToastHost.svelte';
	import { i18n } from '#lib/ui/i18n.svelte.ts';
	import { theme } from '#lib/ui/theme.svelte.ts';
	import { session } from '#lib/client/session.svelte.ts';

	let { children }: { children: Snippet } = $props();

	onMount(() => {
		theme.init();
		i18n.init();
		session.load();
	});
</script>

<svelte:head>
	<link rel="icon" href={favicon} />
	<title>Typlanets</title>
	<meta name="theme-color" content="#0a1438" />
</svelte:head>

{@render children()}

<DialogHost />
<ToastHost />
