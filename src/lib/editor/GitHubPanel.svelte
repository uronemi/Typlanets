<script lang="ts">
	import {
		ExternalLink,
		GitBranch,
		Settings2,
		Upload
	} from '@lucide/svelte';
	import Github from '#lib/ui/GitHubIcon.svelte';
	import Button from '#lib/ui/Button.svelte';
	import Badge from '#lib/ui/Badge.svelte';
	import Banner from '#lib/ui/Banner.svelte';
	import { toast } from '#lib/ui/toast.svelte.ts';
	import { session } from '#lib/client/session.svelte.ts';
	import {
		repoLabel,
		repoUrl,
		syncStatusLabel,
		syncStatusTone,
		type AutoPushMode
	} from '#lib/client/github.ts';
	import type { GitHubSync } from './githubSync.svelte';

	let {
		sync,
		onPush,
		onOpenLinkSettings
	}: {
		sync: GitHubSync;
		onPush: () => void;
		onOpenLinkSettings: () => void;
	} = $props();

	const link = $derived(sync.link);
	const status = $derived(sync.displayStatus);

	function formatTime(iso: string | null): string {
		if (!iso) return '未同期';
		const d = new Date(iso);
		const diff = (Date.now() - d.getTime()) / 1000;
		if (diff < 60) return 'たった今';
		if (diff < 3600) return `${Math.floor(diff / 60)} 分前`;
		if (diff < 86400) return `${Math.floor(diff / 3600)} 時間前`;
		return d.toLocaleString('ja-JP', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
	}

	async function changeAutoPush(e: Event) {
		const mode = (e.currentTarget as HTMLSelectElement).value as AutoPushMode;
		try {
			await sync.setAutoPushMode(mode);
		} catch (err) {
			toast.error(err instanceof Error ? err.message : '自動 Push の設定を保存できませんでした。');
		}
	}
</script>

<div class="panel">
	{#if !session.state.authenticated}
		<div class="intro">
			<Github size={20} aria-hidden={true} />
			<div>
				<p class="title">GitHub と同期</p>
				<p class="muted">サインインすると、このプロジェクトを GitHub リポジトリへ Push できます。</p>
			</div>
		</div>
		<Button variant="primary" block icon={Github} href={session.loginUrl()}>GitHub でサインイン</Button>
	{:else if !link}
		<div class="intro">
			<Github size={20} aria-hidden={true} />
			<div>
				<p class="title">リポジトリに紐づけられていません</p>
				<p class="muted">紐づけると、編集内容をコミットとして GitHub に保存できます。</p>
			</div>
		</div>
		<Button variant="primary" block onclick={onOpenLinkSettings}>リポジトリに紐づける</Button>
	{:else}
		<div class="repo">
			<a class="repo-name" href={repoUrl(link)} target="_blank" rel="noopener noreferrer">
				<Github size={15} aria-hidden={true} />
				<span>{repoLabel(link)}</span>
				<ExternalLink size={12} aria-hidden={true} />
			</a>
			<div class="repo-meta">
				<span class="branch"><GitBranch size={12} aria-hidden={true} />{link.branch}</span>
				{#if link.targetPath}<span class="path">/{link.targetPath}</span>{/if}
			</div>
		</div>

		<div class="status-row">
			{#if status}
				<Badge tone={syncStatusTone[status]} dot>{syncStatusLabel[status]}</Badge>
			{/if}
			<span class="subtle">最終 Push: {formatTime(link.lastSyncedAt)}</span>
		</div>

		{#if sync.error}
			<Banner tone="danger" onDismiss={() => (sync.error = '')}>{sync.error}</Banner>
		{/if}

		{#if !session.state.connected}
			<Banner tone="warning">GitHub の認可が切れています。サインインし直してください。</Banner>
		{/if}

		<form
			class="push"
			onsubmit={(e) => {
				e.preventDefault();
				onPush();
			}}
		>
			<label class="field">
				<span class="field-label">コミットメッセージ</span>
				<input
					class="input"
					bind:value={sync.commitMessage}
					placeholder="省略時: Update（プロジェクト名）"
					disabled={sync.pushing}
				/>
			</label>
			<Button
				type="submit"
				variant="primary"
				block
				icon={Upload}
				loading={sync.pushing}
				disabled={!session.state.connected}
			>
				{sync.pushing ? 'Push 中…' : sync.hasLocalChanges ? '変更を Push' : 'Push'}
			</Button>
		</form>

		<label class="field">
			<span class="field-label">自動 Push（エディタを閉じるとき）</span>
			<select class="select" value={link.autoPushMode} onchange={changeAutoPush} disabled={sync.updatingSettings || sync.pushing}>
				<option value="inherit">既定に従う（{session.state.defaultAutoPush ? 'オン' : 'オフ'}）</option>
				<option value="enabled">オン</option>
				<option value="disabled">オフ</option>
			</select>
		</label>

		<Button variant="ghost" size="sm" icon={Settings2} onclick={onOpenLinkSettings}>紐づけ先を変更</Button>
	{/if}
</div>

<style>
	.panel {
		display: flex;
		flex-direction: column;
		gap: 14px;
		padding: 16px;
	}

	.intro {
		display: flex;
		gap: 12px;
	}

	.intro :global(svg) {
		flex: none;
		margin-top: 2px;
		color: var(--text-muted);
	}

	.title {
		font-weight: 600;
		margin-bottom: 2px;
	}

	.repo {
		display: flex;
		flex-direction: column;
		gap: 4px;
	}

	.repo-name {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		color: var(--text);
		font-weight: 600;
		font-size: var(--fs-lg);
	}

	.repo-name span {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.repo-name :global(svg:last-child) {
		color: var(--text-subtle);
	}

	.repo-meta {
		display: flex;
		align-items: center;
		gap: 8px;
		color: var(--text-muted);
		font-size: var(--fs-sm);
		font-family: var(--font-mono);
	}

	.branch {
		display: inline-flex;
		align-items: center;
		gap: 4px;
	}

	.status-row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		font-size: var(--fs-sm);
	}

	.push {
		display: flex;
		flex-direction: column;
		gap: 8px;
		padding-top: 12px;
		border-top: 1px solid var(--border);
	}

	.push .input,
	.field .select {
		width: 100%;
	}
</style>
