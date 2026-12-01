<script lang="ts">
  import { onMount } from 'svelte';
  import { goto } from '$app/navigation';
  import { projectRepo, type ProjectFile, type ProjectSummary } from '../lib/storage';
  import { buildDefaultMainTyp } from '../lib/fontCatalog';
  import GitHubLinkModal, {
    type GitHubLinkInfo,
    type SyncStatus
  } from '../lib/GitHubLinkModal.svelte';
  import { fetchAndCreateProjectFromGitHub } from '../lib/client/importGitHubProject';

  const TEXT_EXTS = ['.typ', '.txt', '.md', '.bib', '.yml', '.yaml', '.json', '.csv', '.toml'];

  interface GitHubStatus {
    connected: boolean;
    githubUsername: string | null;
    avatarUrl: string | null;
    defaultAutoPush: boolean;
  }

  interface HomeConflictInfo {
    project: ProjectSummary;
    reason: 'remote_ahead' | 'existing_files';
    message: string;
    remoteHeadSha: string;
    lastCommitSha: string | null;
    conflictingFiles: string[];
  }

  let projects = $state<ProjectSummary[]>([]);
  let loading = $state(true);

  let githubStatus = $state<GitHubStatus>({
    connected: false,
    githubUsername: null,
    avatarUrl: null,
    defaultAutoPush: false
  });
  let githubNotice = $state<{ type: 'success' | 'error'; message: string } | null>(null);
  let defaultFontFamily = $state<string | null>(null);

  let linksByResourceId = $state<Record<string, GitHubLinkInfo>>({});
  let linkingProject = $state<ProjectSummary | null>(null);
  let pushingProjectId = $state<string | null>(null);
  let pushConflict = $state<HomeConflictInfo | null>(null);

  let githubUrlInput = $state('');
	let isImportingGitHub = $state(false);
	let githubImportError = $state('');

  async function refresh() {
    projects = await projectRepo.listProjects();
  }

  async function loadGitHubStatus() {
    try {
      const res = await fetch('/api/github/status');
      if (!res.ok) return;
      githubStatus = (await res.json()) as GitHubStatus;
    } catch {}
  }

  async function loadUserSettings() {
    try {
      const res = await fetch('/api/user/settings');
      if (!res.ok) return;
      const data = (await res.json()) as { defaultFontFamily?: string | null };
      defaultFontFamily = data.defaultFontFamily ?? null;
    } catch {}
  }

  async function loadGitHubLinks() {
    try {
      const res = await fetch('/api/github/links');
      if (!res.ok) return;
      const data = (await res.json()) as { links?: GitHubLinkInfo[] };
      const map: Record<string, GitHubLinkInfo> = {};
      for (const link of data.links ?? []) {
        map[link.resourceId] = link;
      }
      linksByResourceId = map;
    } catch {}
  }

  function formatGitHubError(code: string): string {
    switch (code) {
      case 'invalid_state':
        return 'GitHub 認証の検証に失敗しました。もう一度お試しください。';
      case 'token_exchange_failed':
        return 'GitHub からのアクセストークン取得に失敗しました。';
      case 'user_fetch_failed':
        return 'GitHub ユーザー情報の取得に失敗しました。';
      default:
        return `GitHub 連携に失敗しました (${code})`;
    }
  }

  function syncStatusLabel(status: SyncStatus): string {
    switch (status) {
      case 'synced':
        return '同期済み';
      case 'dirty':
        return '未同期';
      case 'syncing':
        return '同期中...';
      case 'conflict':
        return '競合あり';
      case 'error':
        return '同期エラー';
    }
  }

  function isEffectiveAutoPush(link: GitHubLinkInfo): boolean {
    if (link.autoPushMode === 'enabled') return true;
    if (link.autoPushMode === 'disabled') return false;
    return githubStatus.defaultAutoPush;
  }

  onMount(async () => {
    const params = new URLSearchParams(window.location.search);
    const connectedParam = params.get('github_connected');
    const errorParam = params.get('github_error');

    if (connectedParam === '1') {
      githubNotice = { type: 'success', message: 'GitHub アカウントと連携しました。' };
      await goto('/', { replaceState: true });
    } else if (errorParam) {
      githubNotice = { type: 'error', message: formatGitHubError(errorParam) };
      await goto('/', { replaceState: true });
    }

    await Promise.all([
      (async () => {
        try {
          projects = await projectRepo.listProjects();
        } finally {
          loading = false;
        }
      })(),
      loadGitHubStatus(),
      loadGitHubLinks(),
      loadUserSettings()
    ]);
  });

  function uint8ArrayToBase64(bytes: Uint8Array): string {
    let binary = '';
    const chunkSize = 0x8000;
    for (let i = 0; i < bytes.length; i += chunkSize) {
      const chunk = bytes.subarray(i, i + chunkSize);
      binary += String.fromCharCode(...chunk);
    }
    return btoa(binary);
  }

  async function handlePushProject(p: ProjectSummary, options?: { force?: boolean }) {
    const link = linksByResourceId[p.id];
    if (!link || pushingProjectId) return;

    pushingProjectId = p.id;
    githubNotice = null;

    try {
      const fullProject = await projectRepo.getProject(p.id);
      if (!fullProject) {
        githubNotice = {
          type: 'error',
          message: `プロジェクト「${p.name}」のデータが見つかりませんでした。`
        };
        return;
      }

      const payloadFiles = fullProject.files.map((f) =>
        f.kind === 'text'
          ? { path: f.path, kind: 'text' as const, content: f.content }
          : {
              path: f.path,
              kind: 'binary' as const,
              content: uint8ArrayToBase64(f.content)
            }
      );

      const res = await fetch('/api/github/push', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          resourceId: fullProject.id,
          projectName: fullProject.name,
          files: payloadFiles,
          force: Boolean(options?.force)
        })
      });

      const body = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        status?: 'pushed' | 'no_changes';
        syncing?: boolean;
        commitSha?: string;
        link?: GitHubLinkInfo;
        conflict?: boolean;
        reason?: HomeConflictInfo['reason'];
        message?: string;
        remoteHeadSha?: string;
        lastCommitSha?: string | null;
        conflictingFiles?: string[];
        error?: string;
      };

      if (res.status === 409 && body.conflict) {
        if (body.link) {
          linksByResourceId = { ...linksByResourceId, [p.id]: body.link };
        } else {
          linksByResourceId = {
            ...linksByResourceId,
            [p.id]: { ...link, syncStatus: 'conflict' }
          };
        }
        pushConflict = {
          project: p,
          reason: body.reason ?? 'remote_ahead',
          message:
            body.message ??
            body.error ??
            'リモートリポジトリに競合する変更があります。上書きして Push するか選択してください。',
          remoteHeadSha: body.remoteHeadSha ?? '',
          lastCommitSha: body.lastCommitSha ?? link.lastCommitSha,
          conflictingFiles: body.conflictingFiles ?? []
        };
        return;
      }

      if (!res.ok) {
        const msg = body.error || body.message || `Push に失敗しました (HTTP ${res.status})`;
        if (!body.syncing) {
          linksByResourceId = {
            ...linksByResourceId,
            [p.id]: { ...link, syncStatus: 'error', lastErrorMessage: msg }
          };
        }
        githubNotice = { type: 'error', message: msg };
        return;
      }

      pushConflict = null;
      if (body.link) {
        linksByResourceId = { ...linksByResourceId, [p.id]: body.link };
      } else {
        linksByResourceId = {
          ...linksByResourceId,
          [p.id]: {
            ...link,
            syncStatus: 'synced',
            lastCommitSha: body.commitSha ?? link.lastCommitSha,
            lastSyncedAt: new Date().toISOString(),
            lastErrorMessage: null
          }
        };
      }

      githubNotice = {
        type: 'success',
        message:
          body.status === 'no_changes'
            ? `「${p.name}」はリモートと差分がありませんでした。`
            : `「${p.name}」を GitHub へ Push しました。`
      };
    } catch (err) {
      githubNotice = {
        type: 'error',
        message: `Push 中に通信エラーが発生しました: ${String(err)}`
      };
    } finally {
      pushingProjectId = null;
    }
  }

  async function handleCreate() {
    const name = prompt('新しいプロジェクト名を入力してください', '無題のプロジェクト');
    if (name === null) return;
    const now = Date.now();
    const initialContent = buildDefaultMainTyp(defaultFontFamily);
    const created = await projectRepo.createProject(name, [
      { path: 'main.typ', kind: 'text', content: initialContent, updatedAt: now }
    ]);
    await goto(`/editor/${created.id}`);
  }

  async function handleOpenFile(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;

    const text = await file.text();
    const projectName = file.name.replace(/\.typ$/i, '') || 'インポート文書';
    const created = await projectRepo.createProject(projectName, [
      { path: file.name, kind: 'text', content: text, updatedAt: Date.now() }
    ]);
    await goto(`/editor/${created.id}`);
  }

  async function handleOpenFolder(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    const fileList = input.files;
    if (!fileList || fileList.length === 0) return;

    const now = Date.now();
    const files: ProjectFile[] = [];
    let folderName = 'インポートフォルダ';

    for (const file of Array.from(fileList)) {
      const rel = file.webkitRelativePath || file.name;
      const parts = rel.split('/');
      if (parts.length > 1) folderName = parts[0];
      const path = parts.length > 1 ? parts.slice(1).join('/') : file.name;
      if (!path || path.startsWith('.')) continue;

      const lower = path.toLowerCase();
      const isText = TEXT_EXTS.some((ext) => lower.endsWith(ext));
      if (isText) {
        files.push({ path, kind: 'text', content: await file.text(), updatedAt: now });
      } else {
        const buf = await file.arrayBuffer();
        files.push({
          path,
          kind: 'binary',
          content: new Uint8Array(buf),
          mimeType: file.type || 'application/octet-stream',
          updatedAt: now
        });
      }
    }

    input.value = '';
    if (files.length === 0) return;

    const created = await projectRepo.createProject(folderName, files);
    await goto(`/editor/${created.id}`);
  }

  async function handleRename(p: ProjectSummary) {
    const next = prompt('プロジェクト名を変更', p.name);
    if (!next || next.trim() === p.name) return;
    await projectRepo.renameProject(p.id, next);
    await refresh();
  }

  async function handleDelete(p: ProjectSummary) {
    if (!confirm(`「${p.name}」を削除しますか？`)) return;
    await projectRepo.deleteProject(p.id);

    if (linksByResourceId[p.id]) {
      try {
        await fetch(`/api/github/links?resourceId=${encodeURIComponent(p.id)}`, {
          method: 'DELETE'
        });
      } catch {}
      const next = { ...linksByResourceId };
      delete next[p.id];
      linksByResourceId = next;
    }

    await refresh();
  }

  function handleLinkSaved(link: GitHubLinkInfo, message: string) {
    linksByResourceId = { ...linksByResourceId, [link.resourceId]: link };
    linkingProject = null;
    githubNotice = { type: 'success', message };
  }

  function handleLinkUnlinked(resourceId: string, message: string) {
    const next = { ...linksByResourceId };
    delete next[resourceId];
    linksByResourceId = next;
    linkingProject = null;
    githubNotice = { type: 'success', message };
  }

  function formatDate(ts: number): string {
    return new Date(ts).toLocaleString('ja-JP', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit'
    });
  }

  async function handleGitHubImport(e: SubmitEvent) {
		e.preventDefault();
		if (!githubUrlInput.trim() || isImportingGitHub) return;

		isImportingGitHub = true;
		githubImportError = '';
		try {
			const projectId = await fetchAndCreateProjectFromGitHub({
				repo: githubUrlInput
			});
			await goto(`/editor/${projectId}`);
		} catch (err) {
			githubImportError = err instanceof Error ? err.message : 'インポートに失敗しました。';
		} finally {
			isImportingGitHub = false;
		}
	}
</script>

<svelte:head>
  <title>typlanets - プロジェクト一覧</title>
</svelte:head>

<div class="page">
  <header class="header">
    <h1>typlanets</h1>
    <div class="header-right">
      <a href="/settings" class="settings-link">
        {githubStatus.connected ? `@${githubStatus.githubUsername}` : 'アカウント・設定'}
      </a>
      <span class="storage-badge">ローカル保存モード</span>
    </div>
  </header>

  {#if githubNotice}
    <div class="notice" class:notice-error={githubNotice.type === 'error'}>
      <span>{githubNotice.message}</span>
      <button
        type="button"
        class="notice-close"
        onclick={() => (githubNotice = null)}
        aria-label="通知を閉じる"
      >
        ×
      </button>
    </div>
  {/if}

  <div class="actions">
    <button type="button" class="primary-btn" onclick={handleCreate}>
      + 新規プロジェクト
    </button>
    <label class="secondary-btn">
      ファイルを開く (.typ)
      <input type="file" accept=".typ,.txt" hidden onchange={handleOpenFile} />
    </label>
    <label class="secondary-btn">
      フォルダを開く
      <input type="file" webkitdirectory multiple hidden onchange={handleOpenFolder} />
    </label>
  </div>

  <main class="list-section">
    <h2>プロジェクト一覧</h2>
    {#if loading}
      <p class="hint">読み込み中...</p>
    {:else if projects.length === 0}
      <p class="hint">
        プロジェクトがまだありません。「+ 新規プロジェクト」から作成してください。
      </p>
    {:else}
      <div class="project-list">
        {#each projects as p (p.id)}
          {@const link = linksByResourceId[p.id] ?? null}
          {@const effectiveStatus =
            pushingProjectId === p.id ? 'syncing' : (link?.syncStatus ?? 'dirty')}
          <div class="project-card">
            <a href="/editor/{p.id}" class="project-main">
              <div class="project-name">{p.name}</div>
              <div class="project-meta">
                ファイル数: {p.fileCount} ・ 更新: {formatDate(p.updatedAt)}
              </div>
              {#if githubStatus.connected && link}
                <div class="repo-row">
                  <span class="repo-badge">
                    {link.owner}/{link.repoName} ({link.branch}){link.targetPath
                      ? ` / ${link.targetPath}`
                      : ''}
                  </span>
                  <span class="sync-badge sync-{effectiveStatus}">
                    {syncStatusLabel(effectiveStatus)}
                  </span>
                  {#if isEffectiveAutoPush(link)}
                    <span class="auto-push-badge">自動Push</span>
                  {/if}
                </div>
              {/if}
            </a>
            <div class="card-actions">
              {#if githubStatus.connected}
                {#if link}
                  <button
                    type="button"
                    class="push-card-btn"
                    class:push-card-btn-highlight={effectiveStatus === 'dirty' ||
                      effectiveStatus === 'conflict' ||
                      effectiveStatus === 'error'}
                    disabled={pushingProjectId !== null}
                    onclick={() => handlePushProject(p)}
                  >
                    {pushingProjectId === p.id ? 'Push 中...' : 'Push'}
                  </button>
                {/if}
                <button
                  type="button"
                  class="ghost-btn"
                  disabled={pushingProjectId === p.id}
                  onclick={() => (linkingProject = p)}
                >
                  {link ? 'GitHub 設定' : 'GitHub 紐づけ'}
                </button>
              {/if}
              <button type="button" class="ghost-btn" onclick={() => handleRename(p)}>
                名前変更
              </button>
              <button type="button" class="danger-btn" onclick={() => handleDelete(p)}>
                削除
              </button>
            </div>
          </div>
        {/each}
      </div>
    {/if}
  </main>
</div>

{#if linkingProject}
  <GitHubLinkModal
    project={linkingProject}
    existingLink={linksByResourceId[linkingProject.id] ?? null}
    defaultAutoPush={githubStatus.defaultAutoPush}
    onClose={() => (linkingProject = null)}
    onSaved={handleLinkSaved}
    onUnlinked={handleLinkUnlinked}
  />
{/if}

{#if pushConflict}
  <!-- svelte-ignore a11y_click_events_have_key_events -->
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div
    class="modal-backdrop"
    onclick={(e) => {
      if (e.target === e.currentTarget && pushingProjectId === null) pushConflict = null;
    }}
  >
    <div class="modal-card" role="dialog" aria-modal="true" tabindex="-1">
      <h2 class="modal-title">GitHub との競合が検出されました</h2>
      <p class="modal-desc">{pushConflict.message}</p>

      {#if pushConflict.conflictingFiles.length > 0}
        <div class="conflict-files-box">
          <div class="conflict-files-label">対象ファイル:</div>
          <ul class="conflict-files-list">
            {#each pushConflict.conflictingFiles as filePath (filePath)}
              <li><code>{filePath}</code></li>
            {/each}
          </ul>
        </div>
      {/if}

      <div class="modal-meta">
        {#if pushConflict.lastCommitSha}
          <span>前回同期: <code>{pushConflict.lastCommitSha.slice(0, 7)}</code></span>
        {/if}
        {#if pushConflict.remoteHeadSha}
          <span>リモート最新: <code>{pushConflict.remoteHeadSha.slice(0, 7)}</code></span>
        {/if}
      </div>

      <div class="modal-actions">
        <button
          type="button"
          class="modal-btn"
          disabled={pushingProjectId !== null}
          onclick={() => (pushConflict = null)}
        >
          キャンセル
        </button>
        <button
          type="button"
          class="modal-btn modal-btn-danger"
          disabled={pushingProjectId !== null}
          onclick={() => pushConflict && handlePushProject(pushConflict.project, { force: true })}
        >
          {pushingProjectId ? '強制 Push 中...' : 'リモートを上書きして Push'}
        </button>
      </div>
    </div>
  </div>
{/if}

<form class="github-import-bar" onsubmit={handleGitHubImport}>
	<input
		type="text"
		bind:value={githubUrlInput}
		placeholder="GitHub URL または owner/repo（例: https://github.com/owner/repo）"
		disabled={isImportingGitHub}
	/>
	<button type="submit" disabled={isImportingGitHub || !githubUrlInput.trim()}>
		{isImportingGitHub ? '取得中...' : 'GitHub から開く'}
	</button>
</form>
{#if githubImportError}
	<p class="import-error">{githubImportError}</p>
{/if}

<style>
  .page {
    max-width: 860px;
    margin: 0 auto;
    padding: 32px 20px;
    font-family: system-ui, -apple-system, sans-serif;
  }
  .header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin-bottom: 20px;
  }
  .header h1 {
    margin: 0;
    font-size: 22px;
    color: #18181b;
  }
  .header-right {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .settings-link {
    font-size: 12px;
    color: #3f3f46;
    background: #ffffff;
    border: 1px solid #d4d4d8;
    padding: 4px 10px;
    border-radius: 999px;
    text-decoration: none;
  }
  .settings-link:hover {
    background: #f4f4f5;
  }
  .storage-badge {
    font-size: 12px;
    color: #52525b;
    background: #e4e4e7;
    padding: 4px 10px;
    border-radius: 999px;
  }
  .notice {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 10px 14px;
    margin-bottom: 16px;
    border-radius: 8px;
    font-size: 13px;
    color: #166534;
    background: #dcfce7;
    border: 1px solid #86efac;
  }
  .notice-error {
    color: #991b1b;
    background: #fee2e2;
    border-color: #fca5a5;
  }
  .notice-close {
    border: none;
    background: transparent;
    color: inherit;
    font-size: 16px;
    line-height: 1;
    cursor: pointer;
    padding: 0 4px;
  }
  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: 10px;
    margin-bottom: 28px;
  }
  .primary-btn {
    padding: 8px 16px;
    font-size: 14px;
    font-weight: 600;
    color: #ffffff;
    background: #18181b;
    border: none;
    border-radius: 6px;
    cursor: pointer;
  }
  .primary-btn:hover {
    background: #27272a;
  }
  .secondary-btn {
    padding: 8px 14px;
    font-size: 14px;
    color: #18181b;
    background: #ffffff;
    border: 1px solid #d4d4d8;
    border-radius: 6px;
    cursor: pointer;
    user-select: none;
  }
  .secondary-btn:hover {
    background: #f4f4f5;
  }
  .list-section h2 {
    margin: 0 0 12px;
    font-size: 15px;
    color: #52525b;
  }
  .hint {
    color: #71717a;
    font-size: 14px;
  }
  .project-list {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .project-card {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    background: #ffffff;
    border: 1px solid #e4e4e7;
    border-radius: 8px;
    padding: 12px 16px;
  }
  .project-card:hover {
    border-color: #a1a1aa;
  }
  .project-main {
    flex: 1;
    min-width: 0;
    text-decoration: none;
    color: inherit;
  }
  .project-name {
    font-size: 15px;
    font-weight: 600;
    color: #18181b;
    margin-bottom: 4px;
  }
  .project-meta {
    font-size: 12px;
    color: #71717a;
  }
  .repo-row {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px;
    margin-top: 6px;
  }
  .repo-badge {
    font-size: 11px;
    color: #3f3f46;
    background: #f4f4f5;
    border: 1px solid #e4e4e7;
    padding: 2px 8px;
    border-radius: 999px;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  }
  .sync-badge {
    font-size: 11px;
    font-weight: 600;
    padding: 2px 8px;
    border-radius: 999px;
  }
  .sync-synced {
    color: #166534;
    background: #dcfce7;
  }
  .sync-dirty {
    color: #92400e;
    background: #fef3c7;
  }
  .sync-syncing {
    color: #1e40af;
    background: #dbeafe;
  }
  .sync-conflict,
  .sync-error {
    color: #991b1b;
    background: #fee2e2;
  }
  .auto-push-badge {
    font-size: 11px;
    color: #52525b;
    background: #f4f4f5;
    border: 1px solid #d4d4d8;
    padding: 1px 7px;
    border-radius: 999px;
  }
  .card-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    flex-shrink: 0;
  }
  .push-card-btn {
    padding: 4px 10px;
    font-size: 12px;
    font-weight: 600;
    color: #18181b;
    background: #f4f4f5;
    border: 1px solid #a1a1aa;
    border-radius: 4px;
    cursor: pointer;
  }
  .push-card-btn:hover:not(:disabled) {
    background: #e4e4e7;
  }
  .push-card-btn-highlight {
    color: #ffffff;
    background: #18181b;
    border-color: #18181b;
  }
  .push-card-btn-highlight:hover:not(:disabled) {
    background: #27272a;
  }
  .push-card-btn:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }
  .ghost-btn,
  .danger-btn {
    padding: 4px 10px;
    font-size: 12px;
    background: #ffffff;
    border-radius: 4px;
    cursor: pointer;
  }
  .ghost-btn {
    color: #3f3f46;
    border: 1px solid #d4d4d8;
  }
  .ghost-btn:hover:not(:disabled) {
    background: #f4f4f5;
  }
  .ghost-btn:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }
  .danger-btn {
    color: #b91c1c;
    border: 1px solid #fca5a5;
  }
  .danger-btn:hover:not(:disabled) {
    background: #fee2e2;
  }
  .danger-btn:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }
  .modal-backdrop {
    position: fixed;
    inset: 0;
    background: rgba(24, 24, 27, 0.55);
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 16px;
    z-index: 100;
  }
  .modal-card {
    width: 100%;
    max-width: 480px;
    background: #ffffff;
    border-radius: 8px;
    padding: 18px 20px;
    box-shadow: 0 12px 32px rgba(0, 0, 0, 0.25);
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  .modal-title {
    margin: 0;
    font-size: 16px;
    color: #18181b;
  }
  .modal-desc {
    margin: 0;
    font-size: 13px;
    line-height: 1.5;
    color: #3f3f46;
  }
  .conflict-files-box {
    background: #fafafa;
    border: 1px solid #e4e4e7;
    border-radius: 6px;
    padding: 8px 10px;
  }
  .conflict-files-label {
    font-size: 11px;
    font-weight: 600;
    color: #52525b;
    margin-bottom: 4px;
  }
  .conflict-files-list {
    margin: 0;
    padding-left: 18px;
    max-height: 140px;
    overflow-y: auto;
    font-size: 12px;
    color: #18181b;
  }
  .modal-meta {
    display: flex;
    flex-wrap: wrap;
    gap: 12px;
    font-size: 11px;
    color: #71717a;
  }
  .modal-actions {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: 8px;
    margin-top: 4px;
  }
  .modal-btn {
    padding: 6px 12px;
    font-size: 12px;
    font-weight: 600;
    color: #18181b;
    background: #ffffff;
    border: 1px solid #d4d4d8;
    border-radius: 5px;
    cursor: pointer;
  }
  .modal-btn:hover:not(:disabled) {
    background: #f4f4f5;
  }
  .modal-btn:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }
  .modal-btn-danger {
    color: #ffffff;
    background: #dc2626;
    border-color: #dc2626;
  }
  .modal-btn-danger:hover:not(:disabled) {
    background: #b91c1c;
    border-color: #b91c1c;
  }
</style>