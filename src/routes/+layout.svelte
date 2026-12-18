<script lang="ts">
	import '../app.css';
	import { onMount, type Snippet } from 'svelte';
	import favicon from '#lib/assets/favicon.svg';
	import DialogHost from '#lib/ui/DialogHost.svelte';
	import ToastHost from '#lib/ui/ToastHost.svelte';
	import { i18n } from '#lib/ui/i18n.svelte.ts';
	import { theme } from '#lib/ui/theme.svelte.ts';
	import { goto } from '$app/navigation';
	import { invoke } from '@tauri-apps/api/core';
	import { listen } from '@tauri-apps/api/event';
	import { openTargetProject } from '#lib/client/projectIO.ts';
	import { toast } from '#lib/ui/toast.svelte.ts';

	let { children }: { children: Snippet } = $props();

	onMount(() => {
		theme.init();
		i18n.init();

		// 「このアプリで開く」（.typ の関連付け・フォルダのドロップ・コマンドライン引数）
		let opening = false;
		async function openPending() {
			if (opening) return;
			opening = true;
			try {
				const targets = await invoke<{ path: string; isDir: boolean }[]>('take_pending_open');
				let last: string | null = null;
				for (const target of targets) {
					try {
						last = await openTargetProject(target);
					} catch (e) {
						toast.error(String(e));
					}
				}
				if (last) await goto(`/editor/${last}`);
			} finally {
				opening = false;
			}
		}
		// 発表者・聴衆のウィンドウでは、Finder などから開かれたファイルを処理しない（編集ウィンドウに任せる）
		const isPresent = location.pathname.startsWith('/present');
		if (!isPresent) openPending();
		let unlisten: (() => void) | null = null;
		let gone = false;
		listen('open-path', () => (isPresent ? undefined : openPending())).then((u) => (gone ? u() : (unlisten = u)));
		return () => {
			gone = true;
			unlisten?.();
		};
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
