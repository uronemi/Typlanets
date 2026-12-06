<script lang="ts">
	import { t } from '#lib/ui/i18n.svelte.ts';
	import { Lock, Globe, RefreshCw, Search, Unlink } from '@lucide/svelte';
	import Modal from '#lib/ui/Modal.svelte';
	import Button from '#lib/ui/Button.svelte';
	import SegmentedControl from '#lib/ui/SegmentedControl.svelte';
	import Banner from '#lib/ui/Banner.svelte';
	import Spinner from '#lib/ui/Spinner.svelte';
	import { dialogs } from '#lib/ui/dialogs.svelte.ts';
	import { projectRepo } from '#lib/storage/index.ts';
	import { deleteLink, type AutoPushMode, type GitHubLinkInfo } from '#lib/client/github.ts';

	interface GitHubRepoItem {
		id: string;
		owner: string;
		name: string;
		fullName: string;
		private: boolean;
		defaultBranch: string;
	}

	interface RepoPathCheckResult {
		normalizedPath: string;
		branchExists: boolean;
		existingFileCount: number;
		conflictingFiles: string[];
	}

	let {
		open,
		projectId,
		projectName,
		existingLink,
		defaultAutoPush,
		onClose,
		onSaved,
		onUnlinked
	}: {
		open: boolean;
		projectId: string;
		projectName: string;
		existingLink: GitHubLinkInfo | null;
		defaultAutoPush: boolean;
		onClose: () => void;
		onSaved: (link: GitHubLinkInfo, message: string) => void;
		onUnlinked: (resourceId: string, message: string) => void;
	} = $props();

	let tab = $state<'existing' | 'create'>('existing');

	let repos = $state<GitHubRepoItem[]>([]);
	let reposLoading = $state(false);
	let reposError = $state<string | null>(null);
	let repoSearch = $state('');
	let selectedRepoId = $state('');
	let branch = $state('main');
	let targetPath = $state('');

	let checking = $state(false);
	let checkResult = $state<RepoPathCheckResult | null>(null);

	let newRepoName = $state('');
	let newRepoDesc = $state('');
	let newRepoPrivate = $state(true);
	let newTargetPath = $state('');

	let autoPushMode = $state<AutoPushMode>('inherit');

	let busy = $state(false);
	let errorMessage = $state<string | null>(null);

	const selectedRepo = $derived(repos.find((r) => r.id === selectedRepoId) ?? null);
	const filteredRepos = $derived.by(() => {
		const q = repoSearch.trim().toLowerCase();
		return q ? repos.filter((r) => r.fullName.toLowerCase().includes(q)) : repos;
	});

	function suggestRepoName(name: string): string {
		const ascii = name
			.trim()
			.toLowerCase()
			.replace(/[^a-z0-9._-]+/g, '-')
			.replace(/^-+|-+$/g, '');
		return ascii || 'typst-project';
	}

	// 開いたときに初期化する
	$effect(() => {
		if (!open) return;
		tab = 'existing';
		errorMessage = null;
		checkResult = null;
		repoSearch = '';
		branch = existingLink?.branch ?? 'main';
		targetPath = existingLink?.targetPath ?? '';
		autoPushMode = existingLink?.autoPushMode ?? 'inherit';
		newRepoName = suggestRepoName(projectName);
		newRepoDesc = '';
		newTargetPath = '';
		loadRepos();
	});

	async function loadRepos() {
		reposLoading = true;
		reposError = null;
		try {
			const res = await fetch('/api/github/repos');
			const data = (await res.json()) as { repos?: GitHubRepoItem[]; error?: string };
			if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
			repos = data.repos ?? [];

			if (existingLink) {
				const matched = repos.find(
					(r) =>
						r.id === existingLink.githubRepoId ||
						(r.owner === existingLink.owner && r.name === existingLink.repoName)
				);
				if (matched) selectedRepoId = matched.id;
			} else if (!selectedRepoId && repos.length > 0) {
				selectedRepoId = repos[0].id;
				branch = repos[0].defaultBranch;
			}
		} catch (err) {
			reposError = err instanceof Error ? err.message : t('リポジトリ一覧の取得に失敗しました。');
		} finally {
			reposLoading = false;
		}
	}

	function selectRepo(repo: GitHubRepoItem) {
		selectedRepoId = repo.id;
		branch =
			existingLink && existingLink.owner === repo.owner && existingLink.repoName === repo.name
				? existingLink.branch
				: repo.defaultBranch;
		checkResult = null;
		errorMessage = null;
	}

	async function checkPath() {
		if (!selectedRepo) return;
		checking = true;
		errorMessage = null;
		checkResult = null;
		try {
			const full = await projectRepo.getProject(projectId);
			const res = await fetch('/api/github/repos/check', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({
					owner: selectedRepo.owner,
					repo: selectedRepo.name,
					branch: branch.trim() || selectedRepo.defaultBranch,
					targetPath,
					localFilePaths: full ? full.files.map((f) => f.path) : []
				})
			});
			const data = (await res.json()) as RepoPathCheckResult & { error?: string };
			if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
			checkResult = data;
		} catch (err) {
			errorMessage = err instanceof Error ? err.message : t('配置先の確認に失敗しました。');
		} finally {
			checking = false;
		}
	}

	async function saveLink(params: {
		githubRepoId: string;
		owner: string;
		repoName: string;
		branch: string;
		targetPath: string;
	}): Promise<GitHubLinkInfo> {
		const res = await fetch('/api/github/links', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ resourceId: projectId, resourceType: 'project', ...params })
		});
		const data = (await res.json()) as { link?: GitHubLinkInfo; error?: string };
		if (!res.ok || !data.link) throw new Error(data.error || t`紐づけの保存に失敗しました (HTTP ${res.status})`);

		let saved = data.link;
		if (saved.autoPushMode !== autoPushMode) {
			const patchRes = await fetch('/api/github/links', {
				method: 'PATCH',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ resourceId: projectId, autoPushMode })
			});
			const patchData = (await patchRes.json()) as { link?: GitHubLinkInfo; error?: string };
			if (!patchRes.ok || !patchData.link) {
				throw new Error(patchData.error || t`自動 Push 設定の保存に失敗しました (HTTP ${patchRes.status})`);
			}
			saved = patchData.link;
		}
		return saved;
	}

	async function submit() {
		busy = true;
		errorMessage = null;
		try {
			if (tab === 'existing') {
				if (!selectedRepo) throw new Error(t('リポジトリを選択してください。'));
				const saved = await saveLink({
					githubRepoId: selectedRepo.id,
					owner: selectedRepo.owner,
					repoName: selectedRepo.name,
					branch: branch.trim() || selectedRepo.defaultBranch,
					targetPath
				});
				onSaved(saved, t`${saved.owner}/${saved.repoName} に紐づけました。`);
			} else {
				const name = newRepoName.trim();
				if (!name) throw new Error(t('リポジトリ名を入力してください。'));
				const createRes = await fetch('/api/github/repos', {
					method: 'POST',
					headers: { 'Content-Type': 'application/json' },
					body: JSON.stringify({ name, description: newRepoDesc.trim() || undefined, isPrivate: newRepoPrivate })
				});
				const createData = (await createRes.json()) as { repo?: GitHubRepoItem; error?: string };
				if (!createRes.ok || !createData.repo) {
					throw new Error(createData.error || t`リポジトリの作成に失敗しました (HTTP ${createRes.status})`);
				}
				const created = createData.repo;
				const saved = await saveLink({
					githubRepoId: created.id,
					owner: created.owner,
					repoName: created.name,
					branch: created.defaultBranch,
					targetPath: newTargetPath
				});
				onSaved(saved, t`${created.fullName} を作成して紐づけました。`);
			}
		} catch (err) {
			errorMessage = err instanceof Error ? err.message : t('保存に失敗しました。');
		} finally {
			busy = false;
		}
	}

	async function unlink() {
		if (!existingLink) return;
		const ok = await dialogs.confirm({
			title: t('紐づけを解除しますか？'),
			message: t`「${projectName}」と ${existingLink.owner}/${existingLink.repoName} の紐づけを解除します。リポジトリ自体は削除されません。`,
			confirmLabel: t('解除する'),
			danger: true
		});
		if (!ok) return;
		busy = true;
		errorMessage = null;
		try {
			await deleteLink(projectId);
			onUnlinked(projectId, t('リポジトリの紐づけを解除しました。'));
		} catch (err) {
			errorMessage = err instanceof Error ? err.message : t('紐づけ解除に失敗しました。');
		} finally {
			busy = false;
		}
	}
</script>

<Modal
	{open}
	title={existingLink ? t('GitHub 連携の設定') : t('GitHub リポジトリに紐づける')}
	description={projectName}
	size="lg"
	dismissible={!busy}
	{onClose}
>
	<div class="content">
		<SegmentedControl
			label={t('紐づけ方法')}
			value={tab}
			onChange={(v) => {
				tab = v;
				errorMessage = null;
			}}
			disabled={busy}
			options={[
				{ value: 'existing', label: t('既存のリポジトリ') },
				{ value: 'create', label: t('新しく作成') }
			]}
		/>

		{#if errorMessage}
			<Banner tone="danger">{errorMessage}</Banner>
		{/if}

		{#if tab === 'existing'}
			<div class="repo-picker">
				<div class="search-row">
					<div class="search">
						<Search size={14} aria-hidden={true} />
						<input
							class="input"
							placeholder={t('リポジトリを検索')}
							aria-label={t('リポジトリを検索')}
							bind:value={repoSearch}
							disabled={reposLoading || busy}
						/>
					</div>
					<Button size="sm" variant="ghost" icon={RefreshCw} onclick={loadRepos} disabled={reposLoading || busy}>
						{t('再読み込み')}
					</Button>
				</div>

				<div class="repo-list" role="listbox" aria-label={t('リポジトリ')}>
					{#if reposLoading}
						<div class="state"><Spinner /> {t('読み込み中…')}</div>
					{:else if reposError}
						<div class="state error">{reposError}</div>
					{:else if filteredRepos.length === 0}
						<div class="state">{t('該当するリポジトリがありません。')}</div>
					{:else}
						{#each filteredRepos as repo (repo.id)}
							<button
								type="button"
								role="option"
								aria-selected={repo.id === selectedRepoId}
								class="repo"
								class:selected={repo.id === selectedRepoId}
								disabled={busy}
								onclick={() => selectRepo(repo)}
							>
								{#if repo.private}<Lock size={13} aria-label="Private" />{:else}<Globe size={13} aria-label="Public" />{/if}
								<span class="repo-name">{repo.fullName}</span>
								<span class="repo-branch">{repo.defaultBranch}</span>
							</button>
						{/each}
					{/if}
				</div>
			</div>

			<div class="grid">
				<label class="field">
					<span class="field-label">{t('ブランチ')}</span>
					<input class="input" bind:value={branch} placeholder="main" disabled={busy} oninput={() => (checkResult = null)} />
				</label>
				<label class="field">
					<span class="field-label">{t('配置先フォルダ')}</span>
					<input
						class="input"
						bind:value={targetPath}
						placeholder={t('空欄でリポジトリ直下')}
						disabled={busy}
						oninput={() => (checkResult = null)}
					/>
				</label>
			</div>

			<div class="check">
				<Button size="sm" onclick={checkPath} loading={checking} disabled={!selectedRepo || busy}>
					{t('配置先を確認')}
				</Button>
				{#if checkResult}
					{#if !checkResult.branchExists}
						<Banner tone="info">{t('ブランチは最初の Push で作成されます。')}</Banner>
					{:else if checkResult.conflictingFiles.length > 0}
						<Banner tone="warning">
							{t`同名のファイルが ${checkResult.conflictingFiles.length} 件あり、Push すると上書きされます:`}
							{checkResult.conflictingFiles.slice(0, 5).join(', ')}{checkResult.conflictingFiles.length > 5 ? t(' ほか') : ''}
						</Banner>
					{:else if checkResult.existingFileCount > 0}
						<Banner tone="success">{t`既存ファイルが ${checkResult.existingFileCount} 件ありますが、名前の衝突はありません。`}</Banner>
					{:else}
						<Banner tone="success">{t`配置先（${checkResult.normalizedPath || t('リポジトリ直下')}）は空です。`}</Banner>
					{/if}
				{/if}
			</div>
		{:else}
			<div class="grid">
				<label class="field">
					<span class="field-label">{t('リポジトリ名')}</span>
					<input class="input" bind:value={newRepoName} placeholder="my-typst-paper" disabled={busy} />
				</label>
				<label class="field">
					<span class="field-label">{t('配置先フォルダ（任意）')}</span>
					<input class="input" bind:value={newTargetPath} placeholder={t('空欄でリポジトリ直下')} disabled={busy} />
				</label>
			</div>
			<label class="field">
				<span class="field-label">{t('説明（任意）')}</span>
				<input class="input" bind:value={newRepoDesc} placeholder={t('Typst で書いたドキュメント')} disabled={busy} />
			</label>
			<label class="checkbox">
				<input type="checkbox" bind:checked={newRepoPrivate} disabled={busy} />
				<span>{t('非公開（Private）リポジトリとして作成')}</span>
			</label>
			<p class="field-hint">{t('README 付きで作成され、既定のブランチに紐づけます。')}</p>
		{/if}

		<label class="field">
			<span class="field-label">{t('自動 Push')}</span>
			<select class="select" bind:value={autoPushMode} disabled={busy}>
				<option value="inherit">{t`既定の設定に従う（現在 ${defaultAutoPush ? t('オン') : t('オフ')}）`}</option>
				<option value="enabled">{t('エディタを閉じるときに自動で Push する')}</option>
				<option value="disabled">{t('自動で Push しない')}</option>
			</select>
		</label>
	</div>

	{#snippet footer()}
		{#if existingLink}
			<Button variant="danger-ghost" icon={Unlink} onclick={unlink} disabled={busy}>{t('紐づけを解除')}</Button>
			<span class="grow"></span>
		{/if}
		<Button onclick={onClose} disabled={busy}>{t('キャンセル')}</Button>
		<Button
			variant="primary"
			loading={busy}
			disabled={tab === 'existing' ? !selectedRepo : !newRepoName.trim()}
			onclick={submit}
		>
			{tab === 'create' ? t('作成して紐づける') : existingLink ? t('設定を保存') : t('紐づける')}
		</Button>
	{/snippet}
</Modal>

<style>
	.content {
		display: flex;
		flex-direction: column;
		gap: 16px;
	}

	.repo-picker {
		border: 1px solid var(--border);
		border-radius: var(--radius);
		overflow: hidden;
	}

	.search-row {
		display: flex;
		align-items: center;
		gap: 8px;
		padding: 8px;
		border-bottom: 1px solid var(--border);
		background: var(--surface-2);
	}

	.search {
		position: relative;
		flex: 1;
		display: flex;
		align-items: center;
	}

	.search :global(svg) {
		position: absolute;
		left: 9px;
		color: var(--text-subtle);
	}

	.search .input {
		width: 100%;
		padding-left: 28px;
	}

	.repo-list {
		max-height: 220px;
		overflow-y: auto;
	}

	.repo {
		display: flex;
		align-items: center;
		gap: 8px;
		width: 100%;
		padding: 8px 12px;
		border: none;
		border-bottom: 1px solid var(--border);
		background: none;
		color: var(--text-muted);
		text-align: left;
	}

	.repo:last-child {
		border-bottom: none;
	}

	.repo:hover:not(:disabled) {
		background: var(--surface-2);
	}

	.repo.selected {
		background: var(--accent-soft);
		color: var(--accent-soft-text);
		box-shadow: inset 2px 0 0 var(--accent);
	}

	.repo-name {
		flex: 1;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		color: var(--text);
		font-weight: 500;
	}

	.repo-branch {
		font-family: var(--font-mono);
		font-size: var(--fs-xs);
		color: var(--text-subtle);
	}

	.state {
		display: flex;
		align-items: center;
		gap: 8px;
		padding: 16px 12px;
		color: var(--text-muted);
	}

	.state.error {
		color: var(--danger);
	}

	.grid {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 12px;
	}

	@media (max-width: 560px) {
		.grid {
			grid-template-columns: 1fr;
		}
	}

	.check {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: 8px;
	}

	.check :global(.banner) {
		width: 100%;
	}

	.grow {
		flex: 1;
	}
</style>
