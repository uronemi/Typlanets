<script lang="ts">
	import {
		ChevronLeft,
		Check,
		CircleAlert,
		FileDown,
		FileText,
		Presentation,
		Share2,
		PanelLeft,
		Type,
		Loader,
		RefreshCw
	} from '@lucide/svelte';
	import Github from '#lib/ui/GitHubIcon.svelte';
	import Logo from '#lib/components/Logo.svelte';
	import AccountMenu from '#lib/components/AccountMenu.svelte';
	import HeaderControls from '#lib/components/HeaderControls.svelte';
	import { t } from '#lib/ui/i18n.svelte.ts';
	import Button from '#lib/ui/Button.svelte';
	import IconButton from '#lib/ui/IconButton.svelte';
	import SegmentedControl from '#lib/ui/SegmentedControl.svelte';
	import Popover from '#lib/ui/Popover.svelte';
	import { dialogs } from '#lib/ui/dialogs.svelte.ts';
	import { syncStatusLabel } from '#lib/client/github.ts';
	import GitHubPanel from './GitHubPanel.svelte';
	import type { ProjectSession } from './projectSession.svelte';
	import type { GitHubSync } from './githubSync.svelte';

	let {
		session,
		sync,
		sidebarOpen,
		exportingPdf,
		githubOpen = $bindable(false),
		onHome,
		onToggleSidebar,
		onExportPdf,
		onShare,
		onFonts,
		onRefreshRemote,
		onPush,
		onOpenLinkSettings
	}: {
		session: ProjectSession;
		sync: GitHubSync;
		sidebarOpen: boolean;
		exportingPdf: boolean;
		githubOpen?: boolean;
		onHome: (e: MouseEvent) => void;
		onToggleSidebar: () => void;
		onExportPdf: () => void;
		onShare: () => void;
		onFonts: () => void;
		/** URL を参照していないプロジェクトでは null */
		onRefreshRemote: (() => void) | null;
		onPush: () => void;
		onOpenLinkSettings: () => void;
	} = $props();

	const project = $derived(session.project!);
	const status = $derived(sync.displayStatus);

	async function rename() {
		const next = await dialogs.prompt({
			title: t('プロジェクト名を変更'),
			label: t('プロジェクト名'),
			defaultValue: project.name,
			confirmLabel: t('変更'),
			validate: (v) => (v.trim() ? null : t('名前を入力してください。'))
		});
		if (next !== null) await session.rename(next);
	}
</script>

<header class="editor-header">
	<div class="left">
		<a class="home" href="/" onclick={onHome} title={t('プロジェクト一覧へ戻る')} aria-label={t('プロジェクト一覧へ戻る')}>
			<ChevronLeft size={16} aria-hidden={true} />
			<Logo wordmark={false} size={20} />
		</a>
		<IconButton
			icon={PanelLeft}
			label={sidebarOpen ? t('サイドバーを閉じる (Ctrl+B)') : t('サイドバーを開く (Ctrl+B)')}
			tone="on-sky"
			active={false}
			onclick={onToggleSidebar}
		/>
		<button type="button" class="project-name" onclick={rename} title={t('クリックして名前を変更')}>
			{project.name}
		</button>
		<span class="save" aria-live="polite">
			{#if session.saveStatus === 'saving'}
				<Loader size={12} class="spin" aria-hidden={true} />{t('保存中')}
			{:else if session.saveStatus === 'dirty'}
				<span class="dot" aria-hidden="true"></span>{t('未保存')}
			{:else if session.saveStatus === 'error'}
				<CircleAlert size={12} aria-hidden={true} /><span title={session.saveError}>{t('保存に失敗')}</span>
			{:else}
				<Check size={12} aria-hidden={true} />{t('保存済み')}
			{/if}
		</span>
	</div>

	<div class="center">
		<SegmentedControl
			label={t('編集モード')}
			size="sm"
			value={session.mode}
			onChange={(m) => session.setMode(m)}
			options={[
				{ value: 'pdf', label: t('ドキュメント'), icon: FileText },
				{ value: 'slide', label: t('スライド'), icon: Presentation }
			]}
		/>
	</div>

	<div class="right">
		<Popover label={t('GitHub 同期')} bind:open={githubOpen} width={320}>
			{#snippet trigger(props)}
				<button
					type="button"
					class="gh-btn"
					class:attention={status === 'dirty' || status === 'conflict' || status === 'error'}
					title={status ? `GitHub: ${t(syncStatusLabel[status])}` : t('GitHub 同期')}
					{...props}
				>
					<Github size={15} aria-hidden={true} />
					<span class="gh-label">{sync.link ? sync.link.repoName : 'GitHub'}</span>
					{#if status}
						<span class="gh-dot {status}" aria-label={t(syncStatusLabel[status])}></span>
					{/if}
				</button>
			{/snippet}
			<GitHubPanel {sync} {onPush} {onOpenLinkSettings} />
		</Popover>
		{#if onRefreshRemote}
			<IconButton icon={RefreshCw} label={t('URL のファイルを取り直す')} tone="on-sky" onclick={onRefreshRemote} />
		{/if}
		<IconButton icon={Type} label={t('フォント')} tone="on-sky" onclick={onFonts} />
		<button type="button" class="sky-btn" onclick={onExportPdf} disabled={exportingPdf} title={t('PDF を書き出す (Ctrl+Shift+E)')} aria-label={t('PDF を書き出す (Ctrl+Shift+E)')}>
			{#if exportingPdf}<Loader size={14} class="spin" aria-hidden={true} />{:else}<FileDown size={14} aria-hidden={true} />{/if}
			<span class="hide-sm">PDF</span>
		</button>
		<Button
			variant="primary"
			size="sm"
			icon={Share2}
			onclick={onShare}
			title={project.publishedArtifact ? t('共有中') : t('共有')}
			aria-label={project.publishedArtifact ? t('共有中') : t('共有')}
		>
			<span class="hide-sm">{project.publishedArtifact ? t('共有中') : t('共有')}</span>
		</Button>
		<div class="controls"><HeaderControls /></div>
		<AccountMenu />
	</div>
</header>

<style>
	.editor-header {
		display: grid;
		/* 右側は中身より狭くしない（中央に重ねず、左側のプロジェクト名が省略されて譲る） */
		grid-template-columns: minmax(0, 1fr) auto minmax(max-content, 1fr);
		align-items: center;
		gap: 12px;
		height: var(--header-h);
		padding: 0 10px 0 6px;
		background: var(--grad-sky-glow), var(--grad-sky);
		color: var(--on-sky);
		flex: none;
	}

	.left,
	.right {
		display: flex;
		align-items: center;
		gap: 6px;
		min-width: 0;
	}

	.left {
		overflow: hidden;
	}

	.right {
		justify-content: flex-end;
	}

	.home {
		display: inline-flex;
		align-items: center;
		gap: 2px;
		height: 32px;
		padding: 0 6px 0 2px;
		border-radius: var(--radius);
		color: var(--on-sky);
		text-decoration: none;
	}

	.home:hover {
		background: rgba(255, 255, 255, 0.1);
		text-decoration: none;
	}

	.project-name {
		min-width: 0;
		max-width: 28vw;
		padding: 3px 6px;
		border: 1px solid transparent;
		border-radius: var(--radius-sm);
		background: none;
		color: var(--on-sky);
		font-weight: 600;
		font-size: var(--fs-lg);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.project-name:hover {
		border-color: rgba(255, 255, 255, 0.25);
	}

	.save {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		flex: none;
		color: var(--on-sky-muted);
		font-size: var(--fs-xs);
		white-space: nowrap;
	}

	.dot {
		width: 6px;
		height: 6px;
		border-radius: 50%;
		background: #f0c36a;
	}

	.save :global(.spin),
	.sky-btn :global(.spin) {
		animation: spin 1s linear infinite;
	}

	@keyframes spin {
		to {
			transform: rotate(360deg);
		}
	}

	.center :global(.seg) {
		background: rgba(255, 255, 255, 0.08);
		border-color: rgba(255, 255, 255, 0.16);
	}

	.center :global(.seg button) {
		color: var(--on-sky-muted);
	}

	.center :global(.seg button:hover:not(.active)) {
		color: var(--on-sky);
	}

	.center :global(.seg button.active) {
		background: rgba(255, 255, 255, 0.92);
		color: #0f1c4d;
		box-shadow: none;
	}

	.gh-btn,
	.sky-btn {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		height: var(--control-h-sm);
		padding: 0 9px;
		border: 1px solid rgba(255, 255, 255, 0.2);
		border-radius: var(--radius);
		background: rgba(255, 255, 255, 0.06);
		color: var(--on-sky);
		font-size: var(--fs-sm);
		font-weight: 500;
		white-space: nowrap;
	}

	.gh-btn:hover,
	.sky-btn:hover:not(:disabled) {
		background: rgba(255, 255, 255, 0.14);
		border-color: rgba(255, 255, 255, 0.35);
	}

	.sky-btn:disabled {
		opacity: 0.7;
	}

	.gh-btn.attention {
		border-color: rgba(240, 195, 106, 0.6);
	}

	.gh-label {
		max-width: 140px;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	.gh-dot {
		width: 7px;
		height: 7px;
		border-radius: 50%;
		background: #5fd19b;
	}

	.gh-dot.dirty {
		background: #f0c36a;
	}

	.gh-dot.syncing {
		background: #9fbaff;
	}

	.gh-dot.conflict,
	.gh-dot.error {
		background: #f07380;
	}

	@media (max-width: 1100px) {
		.save,
		.gh-label,
		.hide-sm {
			display: none;
		}
		/* 文字を隠したボタンに余白だけが残らないようにする */
		.right :global(.label:has(> .hide-sm)) {
			display: none;
		}
	}

	/* 本文側の狭い画面の判定（900px）と揃える。モード切替はファイルのメニューに移る */
	@media (max-width: 900px) {
		.editor-header {
			grid-template-columns: minmax(0, 1fr) auto;
		}
		.center {
			display: none;
		}
		.project-name {
			max-width: 40vw;
		}
	}
	.controls {
		display: contents;
	}

	/* スマートフォン幅では、言語とテーマの切替（一覧の画面にもある）を省く */
	@media (max-width: 560px) {
		.controls {
			display: none;
		}
		.home > :global(:not(:first-child)) {
			display: none;
		}
		.right :global(.signin span) {
			display: none;
		}
	}

	@media (max-width: 360px) {
		.editor-header,
		.left,
		.right {
			gap: 3px;
		}
	}
</style>
