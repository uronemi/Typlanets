<script module lang="ts">
  export type GitHubResourceType = 'project' | 'folder';
  export type AutoPushMode = 'inherit' | 'enabled' | 'disabled';
  export type SyncStatus = 'synced' | 'dirty' | 'syncing' | 'conflict' | 'error';

  export interface GitHubLinkInfo {
    id: string;
    resourceId: string;
    resourceType: GitHubResourceType;
    githubRepoId: string;
    owner: string;
    repoName: string;
    branch: string;
    targetPath: string;
    autoPushMode: AutoPushMode;
    syncStatus: SyncStatus;
    lastCommitSha: string | null;
    lastSyncedAt: string | null;
    lastErrorMessage: string | null;
    createdAt: string;
    updatedAt: string;
  }
</script>

<script lang="ts">
  import { onMount } from 'svelte';
  import { projectRepo, type ProjectSummary } from './storage';

  interface GitHubRepoItem {
    id: string;
    owner: string;
    name: string;
    fullName: string;
    private: boolean;
    defaultBranch: string;
    htmlUrl: string;
    updatedAt: string;
  }

  interface RepoPathCheckResult {
    normalizedPath: string;
    branchExists: boolean;
    existingFileCount: number;
    conflictingFiles: string[];
  }

  interface Props {
    project: ProjectSummary;
    existingLink: GitHubLinkInfo | null;
    defaultAutoPush: boolean;
    onClose: () => void;
    onSaved: (link: GitHubLinkInfo, message: string) => void;
    onUnlinked: (resourceId: string, message: string) => void;
  }

  let { project, existingLink, defaultAutoPush, onClose, onSaved, onUnlinked }: Props = $props();

  let mode = $state<'existing' | 'create'>('existing');

  // 既存リポジトリ選択用
  let repos = $state<GitHubRepoItem[]>([]);
  let reposLoading = $state(true);
  let reposError = $state<string | null>(null);
  let repoSearch = $state('');
  let selectedRepoId = $state('');
  let branch = $state('main');
  let targetPath = $state('');

  // 配置先チェック用
  let checking = $state(false);
  let checkResult = $state<RepoPathCheckResult | null>(null);

  // 新規リポジトリ作成用
  let newRepoName = $state('');
  let newRepoDesc = $state('');
  let newRepoPrivate = $state(true);
  let newTargetPath = $state('');

  // 3値自動 Push 設定
  let autoPushMode = $state<AutoPushMode>('inherit');

  // 共通状態
  let busy = $state(false);
  let errorMessage = $state<string | null>(null);

  const selectedRepo = $derived(repos.find((r) => r.id === selectedRepoId) ?? null);

  const filteredRepos = $derived.by(() => {
    const q = repoSearch.trim().toLowerCase();
    if (!q) return repos;
    return repos.filter((r) => r.fullName.toLowerCase().includes(q));
  });

  function suggestRepoName(projectName: string): string {
    const ascii = projectName
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9._-]+/g, '-')
      .replace(/^-+|-+$/g, '');
    return ascii || 'typst-project';
  }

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
        if (matched) {
          selectedRepoId = matched.id;
        }
      } else if (!selectedRepoId && repos.length > 0) {
        selectedRepoId = repos[0].id;
        branch = repos[0].defaultBranch;
      }
    } catch (err) {
      reposError = err instanceof Error ? err.message : 'リポジトリ一覧の取得に失敗しました。';
    } finally {
      reposLoading = false;
    }
  }

  onMount(() => {
    if (existingLink) {
      branch = existingLink.branch;
      targetPath = existingLink.targetPath;
      autoPushMode = existingLink.autoPushMode;
    }
    newRepoName = suggestRepoName(project.name);
    loadRepos();
  });

  function handleSelectRepo(repo: GitHubRepoItem) {
    selectedRepoId = repo.id;
    branch =
      existingLink && existingLink.owner === repo.owner && existingLink.repoName === repo.name
        ? existingLink.branch
        : repo.defaultBranch;
    checkResult = null;
    errorMessage = null;
  }

  async function handleCheckPath() {
    if (!selectedRepo) return;
    checking = true;
    errorMessage = null;
    checkResult = null;

    try {
      const fullProject = await projectRepo.getProject(project.id);
      const localFilePaths = fullProject ? fullProject.files.map((f) => f.path) : [];

      const res = await fetch('/api/github/repos/check', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          owner: selectedRepo.owner,
          repo: selectedRepo.name,
          branch: branch.trim() || selectedRepo.defaultBranch,
          targetPath,
          localFilePaths
        })
      });

      const data = (await res.json()) as RepoPathCheckResult & { error?: string };
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      checkResult = data;
    } catch (err) {
      errorMessage = err instanceof Error ? err.message : '配置先の確認に失敗しました。';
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
      body: JSON.stringify({
        resourceId: project.id,
        resourceType: 'project',
        githubRepoId: params.githubRepoId,
        owner: params.owner,
        repoName: params.repoName,
        branch: params.branch,
        targetPath: params.targetPath
      })
    });

    const data = (await res.json()) as { link?: GitHubLinkInfo; error?: string };
    if (!res.ok || !data.link) {
      throw new Error(data.error || `紐づけの保存に失敗しました (HTTP ${res.status})`);
    }

    let savedLink = data.link;

    // 3値自動 Push 設定が現在の値と異なる場合は PATCH で反映する
    if (savedLink.autoPushMode !== autoPushMode) {
      const patchRes = await fetch('/api/github/links', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          resourceId: project.id,
          autoPushMode
        })
      });
      const patchData = (await patchRes.json()) as { link?: GitHubLinkInfo; error?: string };
      if (!patchRes.ok || !patchData.link) {
        throw new Error(patchData.error || `自動 Push 設定の保存に失敗しました (HTTP ${patchRes.status})`);
      }
      savedLink = patchData.link;
    }

    return savedLink;
  }

  async function handleLinkExisting() {
    if (!selectedRepo) {
      errorMessage = 'リポジトリを選択してください。';
      return;
    }

    busy = true;
    errorMessage = null;
    try {
      const saved = await saveLink({
        githubRepoId: selectedRepo.id,
        owner: selectedRepo.owner,
        repoName: selectedRepo.name,
        branch: branch.trim() || selectedRepo.defaultBranch,
        targetPath
      });
      onSaved(saved, `「${project.name}」を ${saved.owner}/${saved.repoName} に紐づけました。`);
    } catch (err) {
      errorMessage = err instanceof Error ? err.message : '紐づけの保存に失敗しました。';
    } finally {
      busy = false;
    }
  }

  async function handleCreateAndLink() {
    const trimmedName = newRepoName.trim();
    if (!trimmedName) {
      errorMessage = 'リポジトリ名を入力してください。';
      return;
    }

    busy = true;
    errorMessage = null;
    try {
      const createRes = await fetch('/api/github/repos', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: trimmedName,
          description: newRepoDesc.trim() || undefined,
          isPrivate: newRepoPrivate
        })
      });
      const createData = (await createRes.json()) as { repo?: GitHubRepoItem; error?: string };
      if (!createRes.ok || !createData.repo) {
        throw new Error(createData.error || `リポジトリの作成に失敗しました (HTTP ${createRes.status})`);
      }

      const created = createData.repo;
      const saved = await saveLink({
        githubRepoId: created.id,
        owner: created.owner,
        repoName: created.name,
        branch: created.defaultBranch,
        targetPath: newTargetPath
      });

      onSaved(
        saved,
        `リポジトリ ${created.fullName} を作成し、「${project.name}」と紐づけました。`
      );
    } catch (err) {
      errorMessage = err instanceof Error ? err.message : 'リポジトリの作成に失敗しました。';
    } finally {
      busy = false;
    }
  }

  async function handleUnlink() {
    if (!existingLink) return;
    if (!confirm(`「${project.name}」と ${existingLink.owner}/${existingLink.repoName} の紐づけを解除しますか？`)) {
      return;
    }

    busy = true;
    errorMessage = null;
    try {
      const res = await fetch(
        `/api/github/links?resourceId=${encodeURIComponent(project.id)}`,
        { method: 'DELETE' }
      );
      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      onUnlinked(project.id, `「${project.name}」のリポジトリ紐づけを解除しました。`);
    } catch (err) {
      errorMessage = err instanceof Error ? err.message : '紐づけ解除に失敗しました。';
    } finally {
      busy = false;
    }
  }

  function handleWindowKeydown(e: KeyboardEvent) {
    if (e.key === 'Escape' && !busy && !checking) {
      onClose();
    }
  }
</script>

<svelte:window onkeydown={handleWindowKeydown} />

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div
  class="overlay"
  onclick={(e) => {
    if (e.target === e.currentTarget && !busy && !checking) onClose();
  }}
>
  <div class="modal" role="dialog" aria-modal="true" aria-labelledby="gh-modal-title">
    <div class="modal-header">
      <div>
        <h2 id="gh-modal-title">GitHub リポジトリ紐づけ</h2>
        <p class="modal-subtitle">対象プロジェクト: {project.name}</p>
      </div>
      <button
        type="button"
        class="close-btn"
        disabled={busy || checking}
        onclick={onClose}
        aria-label="閉じる"
      >
        ×
      </button>
    </div>

    {#if existingLink}
      <div class="current-link">
        <span class="current-label">現在の紐づけ先:</span>
        <code>
          {existingLink.owner}/{existingLink.repoName} ({existingLink.branch}){existingLink.targetPath
            ? ` / ${existingLink.targetPath}`
            : ''}
        </code>
      </div>
    {/if}

    <div class="tabs">
      <button
        type="button"
        class="tab-btn"
        class:active={mode === 'existing'}
        disabled={busy}
        onclick={() => {
          mode = 'existing';
          errorMessage = null;
        }}
      >
        既存リポジトリから選択
      </button>
      <button
        type="button"
        class="tab-btn"
        class:active={mode === 'create'}
        disabled={busy}
        onclick={() => {
          mode = 'create';
          errorMessage = null;
        }}
      >
        新規リポジトリを作成
      </button>
    </div>

    {#if errorMessage}
      <div class="alert alert-error">{errorMessage}</div>
    {/if}

    <div class="modal-body">
      {#if mode === 'existing'}
        <div class="field">
          <div class="field-header">
            <label for="repo-search">リポジトリを選択</label>
            <button
              type="button"
              class="text-btn"
              disabled={reposLoading || busy}
              onclick={loadRepos}
            >
              再読み込み
            </button>
          </div>
          <input
            id="repo-search"
            type="text"
            class="input"
            placeholder="リポジトリ名で絞り込み..."
            bind:value={repoSearch}
            disabled={reposLoading || busy}
          />
        </div>

        {#if reposLoading}
          <p class="hint">リポジトリ一覧を読み込み中...</p>
        {:else if reposError}
          <div class="alert alert-error">{reposError}</div>
        {:else if filteredRepos.length === 0}
          <p class="hint">該当するリポジトリがありません。</p>
        {:else}
          <div class="repo-list">
            {#each filteredRepos as repo (repo.id)}
              <button
                type="button"
                class="repo-item"
                class:selected={repo.id === selectedRepoId}
                disabled={busy}
                onclick={() => handleSelectRepo(repo)}
              >
                <span class="repo-fullname">{repo.fullName}</span>
                <span class="repo-badges">
                  <span class="visibility-badge">{repo.private ? 'Private' : 'Public'}</span>
                  <span class="branch-badge">{repo.defaultBranch}</span>
                </span>
              </button>
            {/each}
          </div>
        {/if}

        <div class="field-row">
          <div class="field">
            <label for="gh-branch">ブランチ</label>
            <input
              id="gh-branch"
              type="text"
              class="input"
              placeholder="main"
              bind:value={branch}
              oninput={() => (checkResult = null)}
              disabled={busy}
            />
          </div>
          <div class="field">
            <label for="gh-target-path">配置先パス（空欄でルート）</label>
            <input
              id="gh-target-path"
              type="text"
              class="input"
              placeholder="例: docs/paper"
              bind:value={targetPath}
              oninput={() => (checkResult = null)}
              disabled={busy}
            />
          </div>
        </div>

        <div class="check-section">
          <button
            type="button"
            class="secondary-btn"
            disabled={!selectedRepo || checking || busy}
            onclick={handleCheckPath}
          >
            {checking ? '確認中...' : '配置先をチェック'}
          </button>

          {#if checkResult}
            {#if !checkResult.branchExists}
              <div class="alert alert-info">
                指定ブランチはまだ存在しないか、空のリポジトリです。初回 Push 時にファイルが配置されます。
              </div>
            {:else if checkResult.conflictingFiles.length > 0}
              <div class="alert alert-warn">
                <div class="warn-title">
                  配置先に同名の既存ファイルが {checkResult.conflictingFiles.length} 件あります（Push 時に上書きされます）:
                </div>
                <ul class="conflict-list">
                  {#each checkResult.conflictingFiles as file}
                    <li><code>{file}</code></li>
                  {/each}
                </ul>
              </div>
            {:else if checkResult.existingFileCount > 0}
              <div class="alert alert-success">
                配置先に既存ファイルが {checkResult.existingFileCount} 件ありますが、同名ファイルの衝突はありません。
              </div>
            {:else}
              <div class="alert alert-success">
                配置先は空です（{checkResult.normalizedPath || 'リポジトリルート'}）。そのまま Push できます。
              </div>
            {/if}
          {/if}
        </div>
      {:else}
        <div class="field">
          <label for="new-repo-name">リポジトリ名</label>
          <input
            id="new-repo-name"
            type="text"
            class="input"
            placeholder="例: my-typst-paper"
            bind:value={newRepoName}
            disabled={busy}
          />
        </div>

        <div class="field">
          <label for="new-repo-desc">説明（任意）</label>
          <input
            id="new-repo-desc"
            type="text"
            class="input"
            placeholder="Typst 文書プロジェクト"
            bind:value={newRepoDesc}
            disabled={busy}
          />
        </div>

        <div class="field">
          <label for="new-target-path">配置先パス（任意・空欄でルート）</label>
          <input
            id="new-target-path"
            type="text"
            class="input"
            placeholder="例: paper"
            bind:value={newTargetPath}
            disabled={busy}
          />
        </div>

        <label class="checkbox-row">
          <input type="checkbox" bind:checked={newRepoPrivate} disabled={busy} />
          <span>プライベートリポジトリ（Private）として作成する</span>
        </label>
        <p class="hint">
          初期 README 付き（auto_init）で作成され、デフォルトブランチに自動で紐づけられます。
        </p>
      {/if}

      <div class="auto-push-section">
        <label for="gh-auto-push-mode">自動 Push 設定（エディタからホームに戻るとき）</label>
        <select
          id="gh-auto-push-mode"
          class="input"
          bind:value={autoPushMode}
          disabled={busy}
        >
          <option value="inherit">
            デフォルトに従う（現在: {defaultAutoPush ? 'ON' : 'OFF'}）
          </option>
          <option value="enabled">常に自動 Push する</option>
          <option value="disabled">自動 Push しない</option>
        </select>
      </div>
    </div>

    <div class="modal-footer">
      <div>
        {#if existingLink}
          <button type="button" class="danger-btn" disabled={busy || checking} onclick={handleUnlink}>
            紐づけ解除
          </button>
        {/if}
      </div>
      <div class="footer-right">
        <button type="button" class="ghost-btn" disabled={busy || checking} onclick={onClose}>
          キャンセル
        </button>
        {#if mode === 'existing'}
          <button
            type="button"
            class="primary-btn"
            disabled={!selectedRepo || busy || checking}
            onclick={handleLinkExisting}
          >
            {busy ? '保存中...' : existingLink ? '紐づけを更新' : 'このリポジトリに紐づける'}
          </button>
        {:else}
          <button
            type="button"
            class="primary-btn"
            disabled={!newRepoName.trim() || busy}
            onclick={handleCreateAndLink}
          >
            {busy ? '作成中...' : '作成して紐づける'}
          </button>
        {/if}
      </div>
    </div>
  </div>
</div>

<style>
  .overlay {
    position: fixed;
    inset: 0;
    background: rgba(24, 24, 27, 0.45);
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 16px;
    z-index: 100;
  }
  .modal {
    width: 100%;
    max-width: 560px;
    max-height: 90vh;
    background: #ffffff;
    border-radius: 10px;
    border: 1px solid #e4e4e7;
    box-shadow: 0 20px 40px rgba(0, 0, 0, 0.16);
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }
  .modal-header {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 12px;
    padding: 16px 20px 12px;
    border-bottom: 1px solid #f4f4f5;
  }
  .modal-header h2 {
    margin: 0;
    font-size: 16px;
    color: #18181b;
  }
  .modal-subtitle {
    margin: 4px 0 0;
    font-size: 12px;
    color: #71717a;
  }
  .close-btn {
    border: none;
    background: transparent;
    font-size: 20px;
    line-height: 1;
    color: #71717a;
    cursor: pointer;
    padding: 2px 6px;
  }
  .close-btn:hover {
    color: #18181b;
  }
  .current-link {
    background: #f4f4f5;
    padding: 8px 20px;
    font-size: 12px;
    color: #3f3f46;
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
  }
  .current-label {
    font-weight: 600;
  }
  .tabs {
    display: flex;
    border-bottom: 1px solid #e4e4e7;
    padding: 0 20px;
    gap: 16px;
  }
  .tab-btn {
    border: none;
    background: transparent;
    padding: 10px 2px;
    font-size: 13px;
    font-weight: 600;
    color: #71717a;
    border-bottom: 2px solid transparent;
    cursor: pointer;
  }
  .tab-btn.active {
    color: #18181b;
    border-bottom-color: #18181b;
  }
  .modal-body {
    padding: 16px 20px;
    overflow-y: auto;
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  .field {
    display: flex;
    flex-direction: column;
    gap: 4px;
    flex: 1;
  }
  .field label,
  .auto-push-section label {
    font-size: 12px;
    font-weight: 600;
    color: #3f3f46;
  }
  .auto-push-section {
    display: flex;
    flex-direction: column;
    gap: 4px;
    padding-top: 10px;
    border-top: 1px solid #f4f4f5;
  }
  .field-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
  }
  .field-row {
    display: flex;
    gap: 10px;
  }
  .input {
    padding: 8px 10px;
    font-size: 13px;
    border: 1px solid #d4d4d8;
    border-radius: 6px;
    color: #18181b;
    background: #ffffff;
  }
  .input:focus {
    outline: none;
    border-color: #18181b;
  }
  .text-btn {
    border: none;
    background: transparent;
    color: #52525b;
    font-size: 12px;
    cursor: pointer;
    text-decoration: underline;
    padding: 0;
  }
  .repo-list {
    max-height: 180px;
    overflow-y: auto;
    border: 1px solid #e4e4e7;
    border-radius: 6px;
    display: flex;
    flex-direction: column;
  }
  .repo-item {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 8px 10px;
    border: none;
    border-bottom: 1px solid #f4f4f5;
    background: #ffffff;
    text-align: left;
    cursor: pointer;
    font-size: 13px;
    color: #18181b;
  }
  .repo-item:last-child {
    border-bottom: none;
  }
  .repo-item:hover {
    background: #f4f4f5;
  }
  .repo-item.selected {
    background: #eef2ff;
    font-weight: 600;
  }
  .repo-fullname {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .repo-badges {
    display: flex;
    gap: 4px;
    flex-shrink: 0;
  }
  .visibility-badge,
  .branch-badge {
    font-size: 11px;
    font-weight: 500;
    padding: 1px 6px;
    border-radius: 999px;
    background: #f4f4f5;
    color: #52525b;
  }
  .check-section {
    display: flex;
    flex-direction: column;
    gap: 8px;
    align-items: flex-start;
  }
  .alert {
    width: 100%;
    box-sizing: border-box;
    padding: 10px 12px;
    border-radius: 6px;
    font-size: 12px;
    line-height: 1.5;
  }
  .alert-error {
    color: #991b1b;
    background: #fee2e2;
    border: 1px solid #fca5a5;
  }
  .alert-warn {
    color: #92400e;
    background: #fef3c7;
    border: 1px solid #fcd34d;
  }
  .alert-success {
    color: #166534;
    background: #dcfce7;
    border: 1px solid #86efac;
  }
  .alert-info {
    color: #1e40af;
    background: #dbeafe;
    border: 1px solid #93c5fd;
  }
  .warn-title {
    font-weight: 600;
    margin-bottom: 4px;
  }
  .conflict-list {
    margin: 4px 0 0;
    padding-left: 18px;
    max-height: 100px;
    overflow-y: auto;
  }
  .checkbox-row {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 13px;
    color: #3f3f46;
    cursor: pointer;
    user-select: none;
  }
  .hint {
    margin: 0;
    font-size: 12px;
    color: #71717a;
  }
  .modal-footer {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 12px 20px;
    border-top: 1px solid #f4f4f5;
    background: #fafafa;
  }
  .footer-right {
    display: flex;
    gap: 8px;
  }
  .primary-btn,
  .secondary-btn,
  .ghost-btn,
  .danger-btn {
    padding: 7px 14px;
    font-size: 13px;
    border-radius: 6px;
    cursor: pointer;
  }
  .primary-btn {
    font-weight: 600;
    color: #ffffff;
    background: #18181b;
    border: none;
  }
  .primary-btn:hover:not(:disabled) {
    background: #27272a;
  }
  .secondary-btn {
    color: #18181b;
    background: #ffffff;
    border: 1px solid #d4d4d8;
  }
  .secondary-btn:hover:not(:disabled) {
    background: #f4f4f5;
  }
  .ghost-btn {
    color: #3f3f46;
    background: #ffffff;
    border: 1px solid #d4d4d8;
  }
  .ghost-btn:hover:not(:disabled) {
    background: #f4f4f5;
  }
  .danger-btn {
    color: #b91c1c;
    background: #ffffff;
    border: 1px solid #fca5a5;
  }
  .danger-btn:hover:not(:disabled) {
    background: #fee2e2;
  }
  button:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }
</style>