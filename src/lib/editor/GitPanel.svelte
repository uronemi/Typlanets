<script lang="ts">
	import { t } from '#lib/ui/i18n.svelte.ts';
	import { onMount } from 'svelte';
	import { invoke } from '@tauri-apps/api/core';
	import { listen } from '@tauri-apps/api/event';
	import { ArrowDown, ArrowUp, GitBranch, RefreshCw } from '@lucide/svelte';
	import Button from '#lib/ui/Button.svelte';
	import IconButton from '#lib/ui/IconButton.svelte';
	import { toast } from '#lib/ui/toast.svelte.ts';
	import type { ProjectSession } from './projectSession.svelte';

	let { session }: { session: ProjectSession } = $props();

	type GitStatus = { isRepo: boolean; branch: string; ahead: number; behind: number; files: { path: string; status: string }[] };

	const root = $derived(session.project?.root ?? '');
	let status = $state<GitStatus | null>(null);
	let message = $state('');
	let busy = $state(false);
	let openPath = $state<string | null>(null);
	let diff = $state('');

	async function refresh() {
		if (!root) return;
		status = await invoke<GitStatus>('git_status', { root }).catch(() => null);
	}

	/** git の操作を 1 つずつ実行し、終わったら状態を読み直す */
	async function run(label: string, action: () => Promise<unknown>) {
		if (busy) return;
		busy = true;
		try {
			await action();
			await refresh();
		} catch (e) {
			toast.error(`${label}: ${String(e)}`);
		} finally {
			busy = false;
		}
	}

	const commit = () =>
		run(t('コミットに失敗しました'), async () => {
			// 編集中の内容をディスクへ書き出してからコミットする
			await session.flush();
			await invoke('git_commit', { root, message });
			message = '';
			toast.success(t('コミットしました'));
		});

	const pull = () =>
		run(t('pull に失敗しました'), async () => {
			await session.flush();
			toast.info((await invoke<string>('git_pull', { root })) || t('pull しました'));
			await session.applyExternalChanges();
		});

	const push = () =>
		run(t('push に失敗しました'), async () => {
			await invoke('git_push', { root });
			toast.success(t('push しました'));
		});

	const init = () => run(t('git init に失敗しました'), () => invoke('git_init', { root }));

	async function toggleDiff(path: string) {
		if (openPath === path) {
			openPath = null;
			return;
		}
		openPath = path;
		diff = t('読み込み中…');
		diff = (await invoke<string>('git_diff', { root, path }).catch((e) => String(e))) || t('差分はありません');
	}

	const label = (code: string) => (code === '??' ? 'U' : code.trim()[0] ?? '');

	onMount(() => {
		refresh();
		// 外部の変更・保存のたびに状態を読み直す
		let unlisten: (() => void) | null = null;
		let gone = false;
		listen<{ root: string }>('workspace-changed', (e) => {
			if (e.payload.root === root) refresh();
		}).then((u) => (gone ? u() : (unlisten = u)));
		return () => {
			gone = true;
			unlisten?.();
		};
	});
</script>

<div class="git">
	{#if status === null}
		<p class="hint">{t('読み込み中…')}</p>
	{:else if !status.isRepo}
		<p class="hint">{t('このフォルダは git リポジトリではありません。')}</p>
		<Button size="sm" onclick={init} disabled={busy}>{t('git init')}</Button>
	{:else}
		<div class="head">
			<span class="branch"><GitBranch size={13} aria-hidden={true} />{status.branch || t('(ブランチなし)')}</span>
			<span class="sync">
				{#if status.behind > 0}<span title={t('リモートが先行')}><ArrowDown size={12} aria-hidden={true} />{status.behind}</span>{/if}
				{#if status.ahead > 0}<span title={t('未 push のコミット')}><ArrowUp size={12} aria-hidden={true} />{status.ahead}</span>{/if}
			</span>
			<IconButton icon={RefreshCw} label={t('更新')} size="sm" onclick={refresh} />
		</div>

		<textarea class="msg" rows="3" placeholder={t('コミットメッセージ')} bind:value={message}></textarea>
		<div class="actions">
			<Button size="sm" onclick={commit} disabled={busy || !message.trim() || status.files.length === 0}>{t('コミット')}</Button>
			<Button size="sm" variant="ghost" onclick={pull} disabled={busy}>{t('pull')}</Button>
			<Button size="sm" variant="ghost" onclick={push} disabled={busy || status.ahead === 0}>{t('push')}</Button>
		</div>

		{#if status.files.length === 0}
			<p class="hint">{t('変更はありません。')}</p>
		{:else}
			<ul class="files">
				{#each status.files as f (f.path)}
					<li>
						<button type="button" class="file" onclick={() => toggleDiff(f.path)} aria-expanded={openPath === f.path}>
							<span class="code" data-code={label(f.status)}>{label(f.status)}</span>
							<span class="path" title={f.path}>{f.path}</span>
						</button>
						{#if openPath === f.path}<pre class="diff">{diff}</pre>{/if}
					</li>
				{/each}
			</ul>
		{/if}
	{/if}
</div>

<style>
	.git {
		display: flex;
		flex-direction: column;
		gap: 8px;
		padding: 8px;
		font-size: 12px;
	}
	.head {
		display: flex;
		align-items: center;
		gap: 8px;
	}
	.branch {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		font-weight: 600;
		flex: 1;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.sync {
		display: inline-flex;
		gap: 6px;
		color: var(--text-muted);
	}
	.msg {
		width: 100%;
		resize: vertical;
		padding: 6px 8px;
		border: 1px solid var(--border);
		border-radius: var(--radius);
		background: var(--surface);
		color: var(--text);
		font: inherit;
	}
	.actions {
		display: flex;
		gap: 6px;
	}
	.hint {
		margin: 0;
		color: var(--text-muted);
	}
	.files {
		list-style: none;
		margin: 0;
		padding: 0;
	}
	.file {
		display: flex;
		align-items: center;
		gap: 8px;
		width: 100%;
		padding: 3px 4px;
		border: 0;
		background: transparent;
		color: var(--text);
		font: inherit;
		text-align: left;
		cursor: pointer;
		border-radius: 4px;
	}
	.file:hover {
		background: var(--surface-2);
	}
	.code {
		width: 14px;
		text-align: center;
		font-weight: 700;
		color: var(--warning);
	}
	.code[data-code='U'],
	.code[data-code='A'] {
		color: var(--success, var(--accent));
	}
	.code[data-code='D'] {
		color: var(--danger);
	}
	.path {
		flex: 1;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.diff {
		margin: 2px 0 6px;
		padding: 6px;
		max-height: 220px;
		overflow: auto;
		border-radius: var(--radius);
		background: var(--surface-2);
		font-family: var(--font-mono);
		font-size: 11px;
		white-space: pre;
	}
</style>
