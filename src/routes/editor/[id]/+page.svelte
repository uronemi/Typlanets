<script lang="ts">
  import { onMount } from 'svelte';
  import { goto } from '$app/navigation';
  import Editor from '../../../lib/Editor.svelte';
  import { compileProject, compileProjectToPdf, type Diagnostic } from '../../../lib/compiler';
  import {
    projectRepo,
    type EditorMode,
    type Project,
    type ProjectFile
  } from '../../../lib/storage';
  import {
    parseSlides,
    serializeSlides,
    createEmptySlideCard,
    getCardTitle,
    extractSlidePages,
    applySlidePageSetting,
    type ParsedDeck,
    type SlideAspect
  } from '../../../lib/slideParser';
  import {
    BUILTIN_FONTS,
    DISTRIBUTED_FONTS,
    type DistributedFontEntry
  } from '../../../lib/fontCatalog';
  import {
    listUserFonts,
    addUserFont,
    deleteUserFont,
    installDistributedFont,
    uninstallDistributedFont,
    type UserFont
  } from '../../../lib/userFonts';
  import { browserFileToProjectFile } from '../../../lib/preloadFiles';
  import PublishArtifactModal from '../../../lib/components/PublishArtifactModal.svelte';
  import type { PublishArtifactResult } from '../../../lib/client/publishArtifact';

  let { data }: { data: { id: string } } = $props();

  const TEXT_EXTS = ['.typ', '.txt', '.md', '.bib', '.yml', '.yaml', '.json', '.csv', '.toml'];
  const MIN_ZOOM = 25;
  const MAX_ZOOM = 400;

  let project = $state<Project | null>(null);
  let activePath = $state('main.typ');
  let activeScope = $state<'files' | 'preload'>('files'); // ← 追加
  let source = $state('');
  let mode = $state<EditorMode>('pdf');
  let notFound = $state(false);
  let saveStatus = $state<'saved' | 'saving'>('saved');

  let svg = $state('');
  let error = $state('');
  let diagnostics = $state<Diagnostic[]>([]);
  let userFonts = $state<UserFont[]>([]);
  let editor = $state<{ jumpToLine: (line: number) => void }>();

  // フォント管理パネル用の状態
  let manageOpen = $state(false);
  let needsReload = $state(false);
  let fontMsg = $state('');
  let fontErrMsg = $state('');
  let installingCatalogId = $state<string | null>(null);
  let copiedName = $state('');
  let defaultFontFamily = $state<string | null>(null);
  let savingDefaultFont = $state(false);
  let catalogScroller = $state<HTMLDivElement | null>(null);
  let catalogScrollLeftShadow = $state(false);
  let catalogScrollRightShadow = $state(false);

  // PDF 書き出し用の状態
  let exportingPdf = $state(false);

  // プレビュー表示倍率（%）
  let zoomPercent = $state(100);
  let zoomInput = $state('100');

  // スライドモード用の状態
  let slideEditView = $state<'cards' | 'raw'>('cards');
  let slideAspect = $state<SlideAspect>('16:9');
  let deck = $state<ParsedDeck>({ dialect: 'pagebreak', cards: [] });
  let selectedCardId = $state('');
  let currentSlideIndex = $state(0);

  // バイナリプレビュー用 URL
  let binaryPreviewUrl = $state('');

  type AutoPushMode = 'inherit' | 'enabled' | 'disabled';
  type SyncStatus = 'synced' | 'dirty' | 'syncing' | 'conflict' | 'error';

  interface GitHubStatus {
    connected: boolean;
    githubUsername: string | null;
    defaultAutoPush: boolean;
  }

  interface GitHubLink {
    id: string;
    resourceId: string;
    owner: string;
    repoName: string;
    branch: string;
    targetPath: string;
    autoPushMode: AutoPushMode;
    syncStatus: SyncStatus;
    lastCommitSha: string | null;
    lastSyncedAt: string | null;
    lastErrorMessage: string | null;
  }

  interface PushConflictInfo {
    reason: 'remote_ahead' | 'existing_files';
    message: string;
    remoteHeadSha: string;
    lastCommitSha: string | null;
    conflictingFiles: string[];
  }

  // GitHub 同期状態
  let githubStatus = $state<GitHubStatus>({
    connected: false,
    githubUsername: null,
    defaultAutoPush: false
  });
  let githubLink = $state<GitHubLink | null>(null);
  let pushing = $state(false);
  let updatingAutoPush = $state(false);
  let commitMessageInput = $state('');
  let hasLocalChanges = $state(false);
  let pushNotice = $state('');
  let pushError = $state('');
  let pushConflict = $state<PushConflictInfo | null>(null);
  let pendingNavigateHome = $state(false);
  let pushNoticeTimer: ReturnType<typeof setTimeout> | null = null;
  let dirtySyncTimer: ReturnType<typeof setTimeout> | null = null;
  let dirtySyncedToServer = false;
  let publishModalOpen = $state(false);
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const XMLNS_NS = 'http://www.w3.org/2000/xmlns/';
  const XLINK_NS = 'http://www.w3.org/1999/xlink';

  const installedCatalogMap = $derived.by(() => {
    const map = new Map<string, { version: string; count: number }>();
    for (const f of userFonts) {
      if (f.source === 'catalog' && f.catalogId) {
        const prev = map.get(f.catalogId);
        map.set(f.catalogId, {
          version: f.catalogVersion ?? '1.0.0',
          count: (prev?.count ?? 0) + 1
        });
      }
    }
    return map;
  });

  const installedDistributedEntries = $derived(
    DISTRIBUTED_FONTS.filter((entry) => installedCatalogMap.has(entry.id))
  );

  const localUserFonts = $derived(userFonts.filter((f) => f.source !== 'catalog'));

  const totalExtraFontFamilies = $derived(
    installedCatalogMap.size + localUserFonts.length
  );

  function updateCatalogScrollShadows() {
    const el = catalogScroller;
    if (!el) {
      catalogScrollLeftShadow = false;
      catalogScrollRightShadow = false;
      return;
    }
    catalogScrollLeftShadow = el.scrollLeft > 2;
    catalogScrollRightShadow = el.scrollLeft + el.clientWidth < el.scrollWidth - 2;
  }

  $effect(() => {
    const el = catalogScroller;
    if (!manageOpen || !el) return;
    updateCatalogScrollShadows();
    const observer = new ResizeObserver(() => updateCatalogScrollShadows());
    observer.observe(el);
    return () => observer.disconnect();
  });

  const effectiveAutoPush = $derived.by(() => {
    if (!githubLink) return false;
    if (githubLink.autoPushMode === 'enabled') return true;
    if (githubLink.autoPushMode === 'disabled') return false;
    return githubStatus.defaultAutoPush;
  });

  const displaySyncStatus = $derived.by<SyncStatus | null>(() => {
    if (!githubLink) return null;
    if (pushing) return 'syncing';
    if (pushConflict) return 'conflict';
    if (pushError) return 'error';
    if (hasLocalChanges) return 'dirty';
    return githubLink.syncStatus;
  });

  const syncStatusLabel = $derived.by(() => {
    switch (displaySyncStatus) {
      case 'synced':
        return '同期済み';
      case 'dirty':
        return '未Pushの変更あり';
      case 'syncing':
        return 'Push中...';
      case 'conflict':
        return '競合あり';
      case 'error':
        return '同期エラー';
      default:
        return '';
    }
  });

  const sortedFiles = $derived(
    project
      ? [...project.files].sort((a, b) => {
          if (a.path === project?.entryFile) return -1;
          if (b.path === project?.entryFile) return 1;
          return a.path.localeCompare(b.path);
        })
      : []
  );

  const sortedPreloadFiles = $derived(
    project?.preloadFiles
      ? [...project.preloadFiles].sort((a, b) => a.path.localeCompare(b.path))
      : []
  );

  const activeFile = $derived(
    activeScope === 'preload'
      ? (project?.preloadFiles?.find((f) => f.path === activePath) ?? null)
      : (project?.files.find((f) => f.path === activePath) ?? null)
  );

  // 現在開いているファイルに該当する診断のみエディタ波線へ渡す
  const editorDiagnostics = $derived(
    diagnostics.filter((d) => !d.path || d.path === activePath)
  );

  // スライドモード用：SVG をページごとに分割した配列
  const slidePages = $derived(mode === 'slide' && svg ? extractSlidePages(svg) : []);

  const safeSlideIndex = $derived(
    slidePages.length > 0 ? Math.min(currentSlideIndex, slidePages.length - 1) : 0
  );

  const activeSlideSvg = $derived(
    slidePages.length > 0 ? slidePages[safeSlideIndex] : svg
  );

  onMount(async () => {
    const loaded = await projectRepo.getProject(data.id);
    if (!loaded) {
      notFound = true;
      return;
    }
    project = loaded;
    mode = loaded.mode === 'slide' ? 'slide' : 'pdf';
    activePath = loaded.entryFile;
    const entry = loaded.files.find((f) => f.path === loaded.entryFile && f.kind === 'text');
    source = entry && entry.kind === 'text' ? entry.content : '';
    if (mode === 'slide') {
      rebuildDeckFromSource(source);
    }

    try {
      userFonts = await listUserFonts();
    } catch {}

    try {
      const [statusRes, linkRes, userSettingsRes] = await Promise.all([
        fetch('/api/github/status'),
        fetch(`/api/github/links?resourceId=${encodeURIComponent(data.id)}`),
        fetch('/api/user/settings')
      ]);
      if (statusRes.ok) {
        githubStatus = (await statusRes.json()) as GitHubStatus;
      }
      if (linkRes.ok) {
        const linkData = (await linkRes.json()) as { link: GitHubLink | null };
        githubLink = linkData.link;
        if (linkData.link?.syncStatus === 'dirty') {
          hasLocalChanges = true;
          dirtySyncedToServer = true;
        }
        if (linkData.link?.lastErrorMessage && linkData.link.syncStatus === 'error') {
          pushError = linkData.link.lastErrorMessage;
        }
      }
      if (userSettingsRes.ok) {
        const settingsData = (await userSettingsRes.json()) as {
          defaultFontFamily?: string | null;
        };
        defaultFontFamily = settingsData.defaultFontFamily ?? null;
      }
    } catch {}
  });

  function showPushNotice(message: string) {
    pushNotice = message;
    if (pushNoticeTimer) clearTimeout(pushNoticeTimer);
    pushNoticeTimer = setTimeout(() => {
      pushNotice = '';
      pushNoticeTimer = null;
    }, 4000);
  }

  function scheduleDirtyPersist() {
    const current = project;
    const link = githubLink;
    if (!current || !link || dirtySyncedToServer) return;
    if (link.syncStatus === 'dirty') {
      dirtySyncedToServer = true;
      return;
    }

    if (dirtySyncTimer) clearTimeout(dirtySyncTimer);
    dirtySyncTimer = setTimeout(async () => {
      dirtySyncTimer = null;
      if (!githubLink || pushing || dirtySyncedToServer) return;
      try {
        const res = await fetch('/api/github/links', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            resourceId: current.id,
            markDirty: true
          })
        });
        if (res.ok) {
          const data = (await res.json()) as { link?: GitHubLink };
          if (data.link) {
            githubLink = data.link;
          }
          dirtySyncedToServer = true;
        }
      } catch {
        // オフライン等の場合は次回編集・Push時に再試行
      }
    }, 1000);
  }

  function markLocalDirty() {
    if (!githubLink) return;
    hasLocalChanges = true;
    pushError = '';
    scheduleDirtyPersist();
  }

  async function handleChangeAutoPushMode(e: Event) {
    const select = e.currentTarget as HTMLSelectElement;
    const nextMode = select.value as AutoPushMode;
    const current = project;
    const prevLink = githubLink;
    if (!current || !prevLink || updatingAutoPush) return;

    updatingAutoPush = true;
    githubLink = { ...prevLink, autoPushMode: nextMode };

    try {
      const res = await fetch('/api/github/links', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          resourceId: current.id,
          autoPushMode: nextMode
        })
      });
      const body = (await res.json()) as { link?: GitHubLink; error?: string };
      if (!res.ok || !body.link) {
        throw new Error(body.error || `HTTP ${res.status}`);
      }
      githubLink = body.link;
    } catch (err) {
      githubLink = prevLink;
      pushError =
        err instanceof Error ? err.message : '自動 Push 設定の更新に失敗しました。';
    } finally {
      updatingAutoPush = false;
    }
  }

  function uint8ArrayToBase64(bytes: Uint8Array): string {
    let binary = '';
    const chunkSize = 0x8000;
    for (let i = 0; i < bytes.length; i += chunkSize) {
      const chunk = bytes.subarray(i, i + chunkSize);
      binary += String.fromCharCode(...chunk);
    }
    return btoa(binary);
  }

  async function pushToGitHub(options?: { force?: boolean }): Promise<boolean> {
    const current = project;
    if (!current || !githubLink || pushing) return false;

    if (dirtySyncTimer) {
      clearTimeout(dirtySyncTimer);
      dirtySyncTimer = null;
    }

    pushing = true;
    pushError = '';
    pushNotice = '';

    try {
      // 編集中テキストを反映してローカル保存を完了させてから送信する
      syncActiveTextToProject();
      saveStatus = 'saving';
      await projectRepo.saveProject(current);
      saveStatus = 'saved';

      const payloadFiles = current.files.map((f) =>
        f.kind === 'text'
          ? { path: f.path, kind: 'text' as const, content: f.content }
          : {
              path: f.path,
              kind: 'binary' as const,
              content: uint8ArrayToBase64(f.content)
            }
      );

      const customCommitMessage = commitMessageInput.trim();

      const res = await fetch('/api/github/push', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          resourceId: current.id,
          projectName: current.name,
          commitMessage: customCommitMessage || undefined,
          files: payloadFiles,
          force: Boolean(options?.force)
        })
      });

      const body = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        status?: 'pushed' | 'no_changes';
        syncing?: boolean;
        commitSha?: string;
        link?: GitHubLink;
        conflict?: boolean;
        reason?: PushConflictInfo['reason'];
        message?: string;
        remoteHeadSha?: string;
        lastCommitSha?: string | null;
        conflictingFiles?: string[];
        error?: string;
      };

      if (res.status === 409 && body.conflict) {
        pushConflict = {
          reason: body.reason ?? 'remote_ahead',
          message:
            body.message ??
            body.error ??
            'リモートリポジトリに競合する変更があります。上書きして Push するか選択してください。',
          remoteHeadSha: body.remoteHeadSha ?? '',
          lastCommitSha: body.lastCommitSha ?? githubLink.lastCommitSha,
          conflictingFiles: body.conflictingFiles ?? []
        };
        githubLink = body.link ?? { ...githubLink, syncStatus: 'conflict' };
        return false;
      }

      if (!res.ok) {
        const msg = body.error || body.message || `Push に失敗しました (HTTP ${res.status})`;
        pushError = msg;
        if (!body.syncing) {
          githubLink = { ...githubLink, syncStatus: 'error', lastErrorMessage: msg };
        }
        return false;
      }

      pushConflict = null;
      pushError = '';
      hasLocalChanges = false;
      dirtySyncedToServer = false;
      commitMessageInput = '';

      if (body.link) {
        githubLink = body.link;
      } else {
        githubLink = {
          ...githubLink,
          syncStatus: 'synced',
          lastCommitSha: body.commitSha ?? githubLink.lastCommitSha,
          lastSyncedAt: new Date().toISOString(),
          lastErrorMessage: null
        };
      }

      showPushNotice(
        body.status === 'no_changes'
          ? 'リモートと差分はありませんでした。'
          : 'GitHub へ Push しました。'
      );

      if (pendingNavigateHome) {
        pendingNavigateHome = false;
        await goto('/');
      }
      return true;
    } catch (err) {
      const msg = `Push 中に通信エラーが発生しました: ${String(err)}`;
      pushError = msg;
      if (githubLink) {
        githubLink = { ...githubLink, syncStatus: 'error', lastErrorMessage: msg };
      }
      return false;
    } finally {
      pushing = false;
    }
  }

  async function handleGoHome(e: MouseEvent) {
    if (!githubLink || !effectiveAutoPush || !hasLocalChanges) {
      return;
    }
    e.preventDefault();
    if (pushing) return;
    pendingNavigateHome = true;
    const ok = await pushToGitHub();
    if (!ok && !pushConflict) {
      // 通信エラー等で失敗した場合は自動遷移を解除し、ユーザーが確認できるようにする
      pendingNavigateHome = false;
    }
  }

  function closeConflictModal() {
    pushConflict = null;
    pendingNavigateHome = false;
  }

  async function handleLeaveWithoutPush() {
    pushConflict = null;
    pendingNavigateHome = false;
    await goto('/');
  }

  function rebuildDeckFromSource(text: string) {
    const parsed = parseSlides(text);
    deck = parsed;
    if (!parsed.cards.some((c) => c.id === selectedCardId)) {
      const firstSlide = parsed.cards.find((c) => c.kind === 'slide') ?? parsed.cards[0];
      selectedCardId = firstSlide?.id ?? '';
    }
  }

  function commitDeckToSource(nextDeck: ParsedDeck) {
    deck = nextDeck;
    source = serializeSlides(nextDeck);
  }

  function handleCardContentChange(cardId: string, nextContent: string) {
    const nextCards = deck.cards.map((c) =>
      c.id === cardId ? { ...c, content: nextContent } : c
    );
    commitDeckToSource({ ...deck, cards: nextCards });
  }

  function selectCard(cardId: string) {
    selectedCardId = cardId;
    const slideCards = deck.cards.filter((c) => c.kind === 'slide');
    const slideIdx = slideCards.findIndex((c) => c.id === cardId);
    if (slideIdx >= 0) {
      currentSlideIndex = slideIdx;
    }
  }

  function moveCard(index: number, delta: -1 | 1) {
    const target = index + delta;
    if (target < 0 || target >= deck.cards.length) return;
    if (deck.cards[target].kind === 'raw' && target === 0) return;

    const nextCards = [...deck.cards];
    const moving = nextCards[index];
    const other = nextCards[target];

    if (index === 0 || target === 0) {
      const tmpDelim = moving.leadingDelimiter;
      moving.leadingDelimiter = other.leadingDelimiter;
      other.leadingDelimiter = tmpDelim;
    }

    nextCards[index] = other;
    nextCards[target] = moving;
    commitDeckToSource({ ...deck, cards: nextCards });

    const slideCards = nextCards.filter((c) => c.kind === 'slide');
    const newSlideIdx = slideCards.findIndex((c) => c.id === moving.id);
    if (newSlideIdx >= 0) {
      currentSlideIndex = newSlideIdx;
    }
  }

  function addSlideAfter(index: number) {
    const slideCount = deck.cards.filter((c) => c.kind === 'slide').length;
    const newCard = createEmptySlideCard(deck.dialect, slideCount + 1, false);
    const nextCards = [...deck.cards];
    nextCards.splice(index + 1, 0, newCard);
    commitDeckToSource({ ...deck, cards: nextCards });
    selectedCardId = newCard.id;

    const slideCards = nextCards.filter((c) => c.kind === 'slide');
    const newSlideIdx = slideCards.findIndex((c) => c.id === newCard.id);
    if (newSlideIdx >= 0) {
      currentSlideIndex = newSlideIdx;
    }
  }

  function deleteCard(index: number) {
    const slideCards = deck.cards.filter((c) => c.kind === 'slide');
    if (deck.cards[index]?.kind === 'slide' && slideCards.length <= 1) return;

    const nextCards = [...deck.cards];
    const removed = nextCards[index];
    nextCards.splice(index, 1);
    if (index === 0 && nextCards.length > 0) {
      nextCards[0] = { ...nextCards[0], leadingDelimiter: '' };
    }
    commitDeckToSource({ ...deck, cards: nextCards });

    if (selectedCardId === removed.id) {
      const fallback = nextCards.find((c) => c.kind === 'slide') ?? nextCards[0];
      selectedCardId = fallback?.id ?? '';
    }
  }

  function switchSlideEditView(nextView: 'cards' | 'raw') {
    if (slideEditView === nextView) return;
    if (nextView === 'cards') {
      rebuildDeckFromSource(source);
    }
    slideEditView = nextView;
  }

  // バイナリファイル選択時にプレビュー用 ObjectURL を生成する
  $effect(() => {
    const file = activeFile;
    if (!file || file.kind !== 'binary') {
      binaryPreviewUrl = '';
      return;
    }
    const blob = new Blob([new Uint8Array(file.content)], {
      type: file.mimeType || 'application/octet-stream'
    });
    const url = URL.createObjectURL(blob);
    binaryPreviewUrl = url;
    return () => URL.revokeObjectURL(url);
  });

  function syncActiveTextToProject() {
    const current = project;
    if (!current) return;

    if (activeScope === 'preload') {
      const list = current.preloadFiles ?? [];
      const idx = list.findIndex((f) => f.path === activePath && f.kind === 'text');
      if (idx >= 0) {
        const target = list[idx];
        if (target.kind === 'text' && target.content !== source) {
          list[idx] = {
            path: activePath,
            kind: 'text',
            content: source,
            updatedAt: Date.now()
          };
          current.preloadFiles = [...list];
        }
      }
      return;
    }

    const idx = current.files.findIndex((f) => f.path === activePath && f.kind === 'text');
    if (idx >= 0) {
      const target = current.files[idx];
      if (target.kind === 'text' && target.content !== source) {
        current.files[idx] = {
          path: activePath,
          kind: 'text',
          content: source,
          updatedAt: Date.now()
        };
        markLocalDirty();
      }
    }
  }

  async function setMode(next: EditorMode) {
    const current = project;
    if (!current || mode === next) return;
    syncActiveTextToProject();
    mode = next;
    current.mode = next;
    if (next === 'slide') {
      slideEditView = 'cards';
      rebuildDeckFromSource(source);
      currentSlideIndex = 0;
    }
    saveStatus = 'saving';
    await projectRepo.saveProject(current);
    saveStatus = 'saved';
  }

  function applyZoom(next: number) {
    const clamped = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round(next)));
    zoomPercent = clamped;
    zoomInput = String(clamped);
  }

  function commitZoomInput() {
    const parsed = Number(zoomInput);
    if (!Number.isFinite(parsed)) {
      zoomInput = String(zoomPercent);
      return;
    }
    applyZoom(parsed);
  }

  function selectFile(nextPath: string, nextScope: 'files' | 'preload' = 'files') {
    const current = project;
    if (!current || (nextPath === activePath && nextScope === activeScope)) return;
    syncActiveTextToProject();
    const list = nextScope === 'preload' ? (current.preloadFiles ?? []) : current.files;
    const next = list.find((f) => f.path === nextPath);
    if (!next) return;
    activeScope = nextScope;
    activePath = nextPath;
    source = next.kind === 'text' ? next.content : '';
    if (mode === 'slide' && next.kind === 'text') {
      rebuildDeckFromSource(source);
    }
  }

  // 編集内容を projectRepo へ自動保存する
  $effect(() => {
    const text = source;
    const current = project;
    const path = activePath;
    const scope = activeScope;
    if (!current) return;

    const list = scope === 'preload' ? (current.preloadFiles ?? []) : current.files;
    const target = list.find((f) => f.path === path);
    if (!target || target.kind !== 'text' || target.content === text) return;

    saveStatus = 'saving';
    if (scope === 'files') {
      markLocalDirty();
    }
    const timer = setTimeout(async () => {
      const now = Date.now();
      if (scope === 'preload') {
        const nextPreload = [...(current.preloadFiles ?? [])];
        const idx = nextPreload.findIndex((f) => f.path === path);
        if (idx >= 0) {
          nextPreload[idx] = { path, kind: 'text', content: text, updatedAt: now };
        }
        current.preloadFiles = nextPreload;
      } else {
        const idx = current.files.findIndex((f) => f.path === path);
        if (idx >= 0) {
          current.files[idx] = { path, kind: 'text', content: text, updatedAt: now };
        } else {
          current.files.push({ path, kind: 'text', content: text, updatedAt: now });
        }
      }
      await projectRepo.saveProject(current);
      saveStatus = 'saved';
    }, 400);

    return () => clearTimeout(timer);
  });

  // ソース変更・ファイル一覧変更・モードやスライド比率変更時にプロジェクト全体をコンパイルする
  $effect(() => {
    const text = source;
    const current = project;
    const path = activePath;
    const scope = activeScope;
    const currentMode = mode;
    const currentAspect = slideAspect;
    const filesSnapshot = current ? [...current.files] : [];
    const preloadSnapshot = current?.preloadFiles ? [...current.preloadFiles] : [];
    if (!current) return;

    const timer = setTimeout(async () => {
      const filesForCompile: ProjectFile[] = filesSnapshot.map((f) =>
        scope === 'files' && f.path === path && f.kind === 'text' ? { ...f, content: text } : f
      );
      const preloadForCompile: ProjectFile[] = preloadSnapshot.map((f) =>
        scope === 'preload' && f.path === path && f.kind === 'text' ? { ...f, content: text } : f
      );
      const preparedFiles = applySlidePageSetting(
        filesForCompile,
        current.entryFile,
        currentMode,
        currentAspect
      );
      const result = await compileProject(
        preparedFiles,
        current.entryFile,
        {},
        preloadForCompile
      );
      if (!result) return;
      diagnostics = result.diagnostics;
      if (result.ok) {
        svg = result.svg;
        error = '';
      } else {
        error = result.diagnostics.length === 0 ? result.error : '';
      }
    }, 300);
    return () => clearTimeout(timer);
  });

  async function handleExportPdf() {
    const current = project;
    if (!current || exportingPdf) return;
    exportingPdf = true;
    try {
      syncActiveTextToProject();
      const preparedFiles = applySlidePageSetting(
        current.files,
        current.entryFile,
        mode,
        slideAspect
      );
      const res = await compileProjectToPdf(
        preparedFiles,
        current.entryFile,
        {},
        current.preloadFiles ?? []
      );
      if (!res.ok) {
        alert(res.error);
        return;
      }
      const blob = new Blob([new Uint8Array(res.pdf)], { type: 'application/pdf' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      const safeName = (current.name || 'document').replace(/[\\/:*?"<>|]/g, '_');
      a.href = url;
      a.download = `${safeName}.pdf`;
      a.click();
      URL.revokeObjectURL(url);
    } finally {
      exportingPdf = false;
    }
  }

  async function handleNewFile() {
    const current = project;
    if (!current) return;
    const raw = prompt('新しいファイル名を入力（例: sub.typ や parts/header.typ）', 'sub.typ');
    if (raw === null) return;
    const path = raw.trim().replace(/^\/+/, '');
    if (!path) return;
    if (current.files.some((f) => f.path === path)) {
      alert(`「${path}」はすでに存在します。`);
      return;
    }

    syncActiveTextToProject();
    const now = Date.now();
    current.files = [...current.files, { path, kind: 'text', content: '', updatedAt: now }];
    markLocalDirty();
    saveStatus = 'saving';
    await projectRepo.saveProject(current);
    saveStatus = 'saved';
    activePath = path;
    source = '';
    if (mode === 'slide') {
      rebuildDeckFromSource('');
    }
  }

  async function handleAddFiles(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    const fileList = input.files;
    const current = project;
    if (!current || !fileList || fileList.length === 0) return;

    syncActiveTextToProject();
    const now = Date.now();
    const nextFiles = [...current.files];
    let firstAddedPath = '';

    for (const file of Array.from(fileList)) {
      const path = file.name.replace(/^\/+/, '');
      if (!path) continue;
      if (!firstAddedPath) firstAddedPath = path;

      const lower = path.toLowerCase();
      const isText = TEXT_EXTS.some((ext) => lower.endsWith(ext));
      const newEntry: ProjectFile = isText
        ? { path, kind: 'text', content: await file.text(), updatedAt: now }
        : {
            path,
            kind: 'binary',
            content: new Uint8Array(await file.arrayBuffer()),
            mimeType: file.type || 'application/octet-stream',
            updatedAt: now
          };

      const existingIdx = nextFiles.findIndex((f) => f.path === path);
      if (existingIdx >= 0) {
        nextFiles[existingIdx] = newEntry;
      } else {
        nextFiles.push(newEntry);
      }
    }

    input.value = '';
    current.files = nextFiles;
    markLocalDirty();
    saveStatus = 'saving';
    await projectRepo.saveProject(current);
    saveStatus = 'saved';

    if (firstAddedPath) {
      const opened = current.files.find((f) => f.path === firstAddedPath);
      activePath = firstAddedPath;
      source = opened && opened.kind === 'text' ? opened.content : '';
      if (mode === 'slide' && opened?.kind === 'text') {
        rebuildDeckFromSource(source);
      }
    }
  }

  async function handleDeleteFile(targetPath: string) {
    const current = project;
    if (!current || targetPath === current.entryFile) return;
    if (!confirm(`「${targetPath}」を削除しますか？`)) return;

    syncActiveTextToProject();
    current.files = current.files.filter((f) => f.path !== targetPath);
    markLocalDirty();
    saveStatus = 'saving';
    await projectRepo.saveProject(current);
    saveStatus = 'saved';

    if (activePath === targetPath) {
      const entry = current.files.find((f) => f.path === current.entryFile);
      activePath = current.entryFile;
      source = entry && entry.kind === 'text' ? entry.content : '';
      if (mode === 'slide') {
        rebuildDeckFromSource(source);
      }
    }
  }

  async function handleNewPreloadFile() {
    const current = project;
    if (!current) return;
    const raw = prompt(
      'プリロードファイル名を入力（Push対象外・例: local-defs.typ）',
      'local-defs.typ'
    );
    if (raw === null) return;
    const path = raw.trim().replace(/^\/+/, '');
    if (!path) return;
    const existing = current.preloadFiles ?? [];
    if (existing.some((f) => f.path === path)) {
      alert(`「${path}」はすでに存在します。`);
      return;
    }

    syncActiveTextToProject();
    const now = Date.now();
    current.preloadFiles = [
      ...existing,
      { path, kind: 'text', content: '', updatedAt: now }
    ];
    saveStatus = 'saving';
    await projectRepo.saveProject(current);
    saveStatus = 'saved';
    activeScope = 'preload';
    activePath = path;
    source = '';
  }

  async function handleAddPreloadFiles(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    const fileList = input.files;
    const current = project;
    if (!current || !fileList || fileList.length === 0) return;

    syncActiveTextToProject();
    const nextPreload = [...(current.preloadFiles ?? [])];
    let firstAddedPath = '';

    for (const file of Array.from(fileList)) {
      const entry = await browserFileToProjectFile(file);
      if (!entry.path) continue;
      if (!firstAddedPath) firstAddedPath = entry.path;

      const idx = nextPreload.findIndex((f) => f.path === entry.path);
      if (idx >= 0) {
        nextPreload[idx] = entry;
      } else {
        nextPreload.push(entry);
      }
    }

    input.value = '';
    current.preloadFiles = nextPreload;
    saveStatus = 'saving';
    await projectRepo.saveProject(current);
    saveStatus = 'saved';

    if (firstAddedPath) {
      const opened = nextPreload.find((f) => f.path === firstAddedPath);
      activeScope = 'preload';
      activePath = firstAddedPath;
      source = opened && opened.kind === 'text' ? opened.content : '';
    }
  }

  async function handleDeletePreloadFile(targetPath: string) {
    const current = project;
    if (!current) return;
    if (!confirm(`プリロードファイル「${targetPath}」を削除しますか？`)) return;

    syncActiveTextToProject();
    current.preloadFiles = (current.preloadFiles ?? []).filter((f) => f.path !== targetPath);
    saveStatus = 'saving';
    await projectRepo.saveProject(current);
    saveStatus = 'saved';

    if (activeScope === 'preload' && activePath === targetPath) {
      const entry = current.files.find((f) => f.path === current.entryFile);
      activeScope = 'files';
      activePath = current.entryFile;
      source = entry && entry.kind === 'text' ? entry.content : '';
    }
  }

  async function handleDiagClick(d: Diagnostic) {
    if (d.path && d.path !== activePath) {
      selectFile(d.path);
      await new Promise((r) => setTimeout(r, 0));
    }
    if (mode === 'slide' && slideEditView === 'cards') {
      slideEditView = 'raw';
      await new Promise((r) => setTimeout(r, 0));
    }
    editor?.jumpToLine(d.startLine);
  }

  async function handleOpenTyp(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file || activeFile?.kind !== 'text') return;
    source = await file.text();
    if (mode === 'slide') {
      rebuildDeckFromSource(source);
    }
  }

  function handleSaveTyp() {
    if (activeFile?.kind !== 'text') return;
    const blob = new Blob([source], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = activePath.split('/').pop() || 'main.typ';
    a.click();
    URL.revokeObjectURL(url);
  }

  async function refreshUserFonts() {
    userFonts = await listUserFonts();
  }

  async function handleSetDefaultFont(family: string | null) {
    if (savingDefaultFont) return;
    savingDefaultFont = true;
    fontMsg = '';
    fontErrMsg = '';
    try {
      const res = await fetch('/api/user/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ defaultFontFamily: family })
      });
      const body = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        defaultFontFamily?: string | null;
        error?: string;
      };
      if (!res.ok || body.ok === false) {
        throw new Error(body.error || `HTTP ${res.status}`);
      }
      defaultFontFamily = body.defaultFontFamily ?? null;
      fontMsg = defaultFontFamily
        ? `新規プロジェクトのデフォルトフォントを「${defaultFontFamily}」に設定しました。`
        : 'デフォルトフォント設定を解除しました。';
    } catch (err) {
      fontErrMsg =
        err instanceof Error ? err.message : 'デフォルトフォントの保存に失敗しました。';
    } finally {
      savingDefaultFont = false;
    }
  }

  async function handleInstallCatalogFont(entry: DistributedFontEntry) {
    if (installingCatalogId) return;
    installingCatalogId = entry.id;
    fontMsg = '';
    fontErrMsg = '';
    try {
      await installDistributedFont(entry);
      await refreshUserFonts();
      needsReload = true;
      fontMsg = `「${entry.label}」（指定名: ${entry.family}）を取得しました。`;
    } catch (err) {
      fontErrMsg =
        err instanceof Error ? err.message : `フォントの取得に失敗しました: ${String(err)}`;
    } finally {
      installingCatalogId = null;
    }
  }

  async function handleUninstallCatalogFont(entry: DistributedFontEntry) {
    fontMsg = '';
    fontErrMsg = '';
    try {
      await uninstallDistributedFont(entry.id);
      await refreshUserFonts();
      needsReload = true;
      fontMsg = `「${entry.label}」を削除しました。`;
    } catch (err) {
      fontErrMsg = `削除に失敗しました: ${String(err)}`;
    }
  }

  async function handleFileAdd(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;

    fontMsg = '';
    fontErrMsg = '';
    try {
      const added = await addUserFont(file, 'latin');
      await refreshUserFonts();
      needsReload = true;
      fontMsg = `「${added.family}」を追加しました。`;
    } catch (err) {
      fontErrMsg = `追加に失敗しました: ${String(err)}`;
    }
  }

  async function handleDelete(id: string) {
    fontMsg = '';
    fontErrMsg = '';
    await deleteUserFont(id);
    await refreshUserFonts();
    needsReload = true;
  }

  async function copyText(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      copiedName = text;
      setTimeout(() => {
        if (copiedName === text) copiedName = '';
      }, 1500);
    } catch {}
  }

  function formatBytes(bytes: number): string {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }

  function sanitizeAndSerializeSvg(svgEl: SVGSVGElement): string {
    for (const scriptEl of Array.from(svgEl.querySelectorAll('script'))) {
      scriptEl.remove();
    }

    // setAttribute ではなく setAttributeNS(XMLNS_NS, ...) で二重 xmlns を防ぐ
    if (!svgEl.getAttribute('xmlns')) {
      svgEl.setAttributeNS(XMLNS_NS, 'xmlns', SVG_NS);
    }

    const serialized = new XMLSerializer().serializeToString(svgEl);
    if (serialized.includes('xlink:href') && !serialized.includes('xmlns:xlink=')) {
      svgEl.setAttributeNS(XMLNS_NS, 'xmlns:xlink', XLINK_NS);
      return new XMLSerializer().serializeToString(svgEl);
    }
    return serialized;
  }

  function parseTranslateOffset(transform: string | null): { x: number; y: number } {
    if (!transform) return { x: 0, y: 0 };
    const match = transform.match(/translate\(\s*([+-]?[\d.]+)(?:[\s,]+([+-]?[\d.]+))?\s*\)/);
    if (!match) return { x: 0, y: 0 };
    return {
      x: Number(match[1]) || 0,
      y: Number(match[2] ?? 0) || 0
    };
  }

  function extractPagesFromTypstSvg(rawSvg: string): string[] {
    // typst.ts の <script> 内に XML 不正文字が含まれるため、XML パース前に除去する
    const scriptStripped = rawSvg.replace(/<script\b[\s\S]*?<\/script>/gi, '');

    const parser = new DOMParser();
    let topLevelSvgs: SVGSVGElement[] = [];

    // 1. まず image/svg+xml で厳密にパース（名前空間・大文字小文字を保持）
    const xmlDoc = parser.parseFromString(scriptStripped, 'image/svg+xml');
    if (
      !xmlDoc.querySelector('parsererror') &&
      xmlDoc.documentElement?.tagName.toLowerCase() === 'svg'
    ) {
      topLevelSvgs = [xmlDoc.documentElement as unknown as SVGSVGElement];
    } else {
      // 複数 <svg> が並んでいる場合や XML パース失敗時のフォールバック
      const htmlDoc = parser.parseFromString(scriptStripped, 'text/html');
      topLevelSvgs = Array.from(htmlDoc.body.children).filter(
        (el): el is SVGSVGElement => el.tagName.toLowerCase() === 'svg'
      );
    }

    if (topLevelSvgs.length === 0) {
      throw new Error('コンパイル結果に有効な SVG が含まれていません。');
    }

    // すでにページごとに独立したトップレベル <svg> が複数ある場合
    if (topLevelSvgs.length > 1) {
      return topLevelSvgs.map((el) => sanitizeAndSerializeSvg(el.cloneNode(true) as SVGSVGElement));
    }

    const rootSvg = topLevelSvgs[0];
    const pageCount = rootSvg.querySelectorAll('g.typst-page').length;

    if (pageCount === 0) {
      return [sanitizeAndSerializeSvg(rootSvg.cloneNode(true) as SVGSVGElement)];
    }

    const rootViewBox = rootSvg.getAttribute('viewBox')?.trim().split(/[\s,]+/).map(Number);
    const fallbackWidth = rootViewBox && rootViewBox.length === 4 ? rootViewBox[2] : 595.28;
    const fallbackHeight = rootViewBox && rootViewBox.length === 4 ? rootViewBox[3] : 841.89;

    return Array.from({ length: pageCount }, (_, targetIdx) => {
      // rootSvg ごと複製して class="typst-doc" / <style> / 全 <defs> を丸ごと維持する
      const pageSvg = rootSvg.cloneNode(true) as SVGSVGElement;
      const clonedPages = Array.from(pageSvg.querySelectorAll('g.typst-page'));

      let targetPage: SVGGElement | null = null;
      clonedPages.forEach((p, idx) => {
        if (idx === targetIdx) {
          targetPage = p as SVGGElement;
        } else {
          p.remove();
        }
      });

      if (!targetPage) {
        return sanitizeAndSerializeSvg(pageSvg);
      }

      const el = targetPage as SVGGElement;
      const width = Number(el.getAttribute('data-page-width')) || fallbackWidth;
      const height = Number(el.getAttribute('data-page-height')) || fallbackHeight;

      // transform を消さず、translate(x, y) の位置に合わせて viewBox を切り出す
      const offset = parseTranslateOffset(el.getAttribute('transform'));
      pageSvg.setAttribute('viewBox', `${offset.x} ${offset.y} ${width} ${height}`);
      pageSvg.setAttribute('width', String(width));
      pageSvg.setAttribute('height', String(height));

      // 対象ページの直前に白背景 <rect> を挿入
      const ownerDoc = pageSvg.ownerDocument ?? document;
      const bg = ownerDoc.createElementNS(SVG_NS, 'rect');
      bg.setAttribute('x', String(offset.x));
      bg.setAttribute('y', String(offset.y));
      bg.setAttribute('width', String(width));
      bg.setAttribute('height', String(height));
      bg.setAttribute('fill', '#ffffff');
      el.parentNode?.insertBefore(bg, el);

      return sanitizeAndSerializeSvg(pageSvg);
    });
  }

  async function compileCurrentProjectSvgPages(): Promise<string[]> {
    const current = project;
    if (!current) throw new Error('プロジェクトが読み込まれていません。');

    syncActiveTextToProject();
    const preparedFiles = applySlidePageSetting(
      current.files,
      current.entryFile,
      mode,
      slideAspect
    );
    const result = await compileProject(
      preparedFiles,
      current.entryFile,
      {},
      current.preloadFiles ?? []
    );
    if (!result || !result.ok) {
      throw new Error(
        (result && 'error' in result && result.error) ||
          'コンパイルエラーがあるため公開できません。エラーを解消してから再度お試しください。'
      );
    }

    return extractPagesFromTypstSvg(result.svg);
  }

  async function compileCurrentProjectPdfBytes(): Promise<Uint8Array> {
    const current = project;
    if (!current) throw new Error('プロジェクトが読み込まれていません。');

    syncActiveTextToProject();
    const preparedFiles = applySlidePageSetting(
      current.files,
      current.entryFile,
      mode,
      slideAspect
    );
    const res = await compileProjectToPdf(
      preparedFiles,
      current.entryFile,
      {},
      current.preloadFiles ?? []
    );
    if (!res.ok) {
      throw new Error(res.error || 'PDF の生成に失敗しました。');
    }
    return new Uint8Array(res.pdf);
  }

  async function handleArtifactPublished(result: PublishArtifactResult) {
    const current = project;
    if (!current) return;
    current.publishedArtifact = result;
    saveStatus = 'saving';
    await projectRepo.saveProject(current);
    saveStatus = 'saved';
  }
</script>

{#if notFound}
  <div class="not-found">
    <p>プロジェクトが見つかりませんでした。</p>
    <a href="/">← ホームに戻る</a>
  </div>
{:else if !project}
  <div class="loading">読み込み中...</div>
{:else}
  <div class="layout">
    <!-- 左：ファイルツリー -->
    <aside class="sidebar">
      <div class="sidebar-header">
        <a href="/" class="home-link" onclick={handleGoHome}>← ホーム</a>
        <span class="save-badge">{saveStatus === 'saving' ? '保存中...' : '保存済み'}</span>
      </div>
      <div class="project-name-box" title={project?.name}>{project?.name}</div>

      {#if githubLink}
        <div class="github-box">
          <div
            class="github-repo"
            title={`${githubLink.owner}/${githubLink.repoName} (${githubLink.branch})${githubLink.targetPath ? ` / ${githubLink.targetPath}` : ''}`}
          >
            {githubLink.owner}/{githubLink.repoName}
            <span class="github-branch">{githubLink.branch}</span>
          </div>
          <div class="github-status-row">
            {#if displaySyncStatus}
              <span class="sync-badge sync-{displaySyncStatus}">{syncStatusLabel}</span>
            {/if}
          </div>
          <select
            class="auto-push-select"
            aria-label="自動 Push 設定"
            value={githubLink.autoPushMode}
            disabled={updatingAutoPush || pushing || !githubStatus.connected}
            onchange={handleChangeAutoPushMode}
          >
            <option value="inherit">
              自動Push: デフォルト ({githubStatus.defaultAutoPush ? 'ON' : 'OFF'})
            </option>
            <option value="enabled">自動Push: 常にON</option>
            <option value="disabled">自動Push: 常にOFF</option>
          </select>
          <input
            type="text"
            class="commit-msg-input"
            aria-label="コミットメッセージ"
            placeholder={project ? `Update ${project.name}` : 'Update project'}
            bind:value={commitMessageInput}
            disabled={pushing || !githubStatus.connected}
            onkeydown={(e) => {
              if (e.key === 'Enter' && !e.isComposing) {
                e.preventDefault();
                pushToGitHub();
              }
            }}
          />
          <button
            type="button"
            class="push-btn"
            disabled={pushing || !githubStatus.connected}
            onclick={() => pushToGitHub()}
          >
            {pushing ? 'Push 中...' : 'GitHub へ Push'}
          </button>
        </div>
      {/if}

      <div class="sidebar-actions">
        <button type="button" class="side-btn" onclick={handleNewFile}>+ 新規ファイル</button>
        <label class="side-btn">
          + 画像 / 追加
          <input type="file" multiple hidden onchange={handleAddFiles} />
        </label>
      </div>

      <div class="file-list">
        {#each sortedFiles as f (f.path)}
          <div class="file-row" class:active={activeScope === 'files' && f.path === activePath}>
            <button type="button" class="file-select" onclick={() => selectFile(f.path, 'files')}>
              <span class="file-icon">{f.kind === 'binary' ? '🖼' : '📄'}</span>
              <span class="file-path" title={f.path}>{f.path}</span>
              {#if f.path === project?.entryFile}
                <span class="entry-badge">主</span>
              {/if}
            </button>
            {#if f.path !== project?.entryFile}
              <button
                type="button"
                class="file-del-btn"
                title="削除"
                onclick={() => handleDeleteFile(f.path)}
              >
                ×
              </button>
            {/if}
          </div>
        {/each}
      </div>

      <!-- フォルダ／プロジェクト内プリロード（GitHub Push 対象外） -->
      <div class="preload-section">
        <div class="preload-header">
          <span class="preload-title" title="コンパイル時のみ読み込まれ、GitHub Push には含まれません">
            プリロード (非Push)
          </span>
          <div class="preload-actions">
            <button
              type="button"
              class="preload-mini-btn"
              title="新規プリロードファイル"
              onclick={handleNewPreloadFile}
            >
              +作成
            </button>
            <label class="preload-mini-btn" title="プリロードファイルを追加">
              +追加
              <input type="file" multiple hidden onchange={handleAddPreloadFiles} />
            </label>
          </div>
        </div>

        {#if sortedPreloadFiles.length === 0}
          <div class="preload-empty">なし</div>
        {:else}
          <div class="preload-list">
            {#each sortedPreloadFiles as pf (pf.path)}
              <div
                class="file-row"
                class:active={activeScope === 'preload' && pf.path === activePath}
              >
                <button
                  type="button"
                  class="file-select"
                  onclick={() => selectFile(pf.path, 'preload')}
                >
                  <span class="file-icon">{pf.kind === 'binary' ? '🖼' : '📌'}</span>
                  <span class="file-path" title={pf.path}>{pf.path}</span>
                </button>
                <button
                  type="button"
                  class="file-del-btn"
                  title="削除"
                  onclick={() => handleDeletePreloadFile(pf.path)}
                >
                  ×
                </button>
              </div>
            {/each}
          </div>
        {/if}
      </div>
    </aside>

    <!-- 中央：コードエディタ / スライドカードエディタ / バイナリプレビュー -->
    <div class="editor-pane">
      <div class="active-file-bar">
        <span class="active-file-label">{activePath}</span>
        {#if activeFile?.kind === 'text'}
          <div class="active-file-actions">
            {#if mode === 'slide'}
              <div class="sub-switch" role="group" aria-label="スライド編集表示">
                <button
                  type="button"
                  class="sub-btn"
                  class:active={slideEditView === 'cards'}
                  onclick={() => switchSlideEditView('cards')}
                >
                  カード編集
                </button>
                <button
                  type="button"
                  class="sub-btn"
                  class:active={slideEditView === 'raw'}
                  onclick={() => switchSlideEditView('raw')}
                >
                  直接コード
                </button>
              </div>
            {/if}
            <label class="mini-btn">
              差し替え
              <input type="file" accept=".typ,.txt" hidden onchange={handleOpenTyp} />
            </label>
            <button type="button" class="mini-btn" onclick={handleSaveTyp}>書き出し</button>
          </div>
        {/if}
      </div>

      {#if activeFile?.kind === 'binary'}
        <div class="binary-view">
          <div class="binary-card">
            <div class="binary-title">{activeFile.path}</div>
            <div class="binary-meta">
              {activeFile.mimeType} ・ {formatBytes(activeFile.content.byteLength)}
            </div>
            {#if activeFile.mimeType.startsWith('image/') && binaryPreviewUrl}
              <img src={binaryPreviewUrl} alt={activeFile.path} class="binary-img" />
            {/if}
            <div class="snippet-box">
              <div class="snippet-label">Typst での挿入例:</div>
              <code>#image("{activeFile.path}")</code>
              <button
                type="button"
                class="copy-btn"
                onclick={() => copyText(`#image("${activeFile.path}")`)}
              >
                {copiedName === `#image("${activeFile.path}")` ? 'コピー済み' : 'コードをコピー'}
              </button>
            </div>
          </div>
        </div>
      {:else if mode === 'slide' && slideEditView === 'cards'}
        <div class="slide-cards-pane">
          <div class="slide-cards-hint">
            <span>区切り: <code>#pagebreak()</code> / <code>#slide</code>（並び替え・編集で自動結合）</span>
            <button
              type="button"
              class="mini-btn"
              onclick={() => addSlideAfter(deck.cards.length - 1)}
            >
              + スライド追加
            </button>
          </div>

          <div class="slide-cards-list">
            {#each deck.cards as card, idx (card.id)}
              {@const slideOnlyIndex = deck.cards
                .slice(0, idx + 1)
                .filter((c) => c.kind === 'slide').length - 1}
              {@const slideTotal = deck.cards.filter((c) => c.kind === 'slide').length}
              <!-- svelte-ignore a11y_click_events_have_key_events -->
              <!-- svelte-ignore a11y_no_static_element_interactions -->
              <div
                class="slide-card"
                class:raw-card={card.kind === 'raw'}
                class:selected={card.id === selectedCardId}
                onclick={() => selectCard(card.id)}
              >
                <div class="slide-card-header">
                  <div class="slide-card-title-group">
                    {#if card.kind === 'raw'}
                      <span class="card-badge raw-badge">設定 / 生コード</span>
                    {:else}
                      <span class="card-badge">#{slideOnlyIndex + 1}</span>
                    {/if}
                    <span class="slide-card-title">{getCardTitle(card, Math.max(0, slideOnlyIndex))}</span>
                  </div>

                  <div class="slide-card-actions">
                    <button
                      type="button"
                      class="card-icon-btn"
                      title="上へ移動"
                      disabled={idx === 0 || (idx === 1 && deck.cards[0]?.kind === 'raw')}
                      onclick={(e) => {
                        e.stopPropagation();
                        moveCard(idx, -1);
                      }}
                    >
                      ↑
                    </button>
                    <button
                      type="button"
                      class="card-icon-btn"
                      title="下へ移動"
                      disabled={idx >= deck.cards.length - 1}
                      onclick={(e) => {
                        e.stopPropagation();
                        moveCard(idx, 1);
                      }}
                    >
                      ↓
                    </button>
                    <button
                      type="button"
                      class="card-icon-btn"
                      title="この下にスライドを追加"
                      onclick={(e) => {
                        e.stopPropagation();
                        addSlideAfter(idx);
                      }}
                    >
                      +
                    </button>
                    <button
                      type="button"
                      class="card-icon-btn card-del"
                      title="削除"
                      disabled={card.kind === 'slide' && slideTotal <= 1}
                      onclick={(e) => {
                        e.stopPropagation();
                        deleteCard(idx);
                      }}
                    >
                      ×
                    </button>
                  </div>
                </div>

                <div class="slide-card-editor">
                  <Editor
                    bind:value={
                      () => card.content,
                      (val: string) => handleCardContentChange(card.id, val)
                    }
                  />
                </div>
              </div>
            {/each}
          </div>
        </div>
      {:else}
        <div class="editor-wrap">
          <Editor bind:this={editor} bind:value={source} diagnostics={editorDiagnostics} />
        </div>
      {/if}
    </div>

    <!-- 右：ツールバー ＆ プレビュー -->
    <div class="right">
      <div class="toolbar">
        <div class="mode-switch" role="group" aria-label="表示モード">
          <button
            type="button"
            class="mode-btn"
            class:active={mode === 'pdf'}
            onclick={() => setMode('pdf')}
          >
            PDF
          </button>
          <button
            type="button"
            class="mode-btn"
            class:active={mode === 'slide'}
            onclick={() => setMode('slide')}
          >
            スライド
          </button>
        </div>

        <div class="zoom-controls" role="group" aria-label="表示倍率">
          <button
            type="button"
            class="zoom-btn"
            title="縮小 (-10%)"
            disabled={zoomPercent <= MIN_ZOOM}
            onclick={() => applyZoom(zoomPercent - 10)}
          >
            -
          </button>
          <label class="zoom-input-wrap">
            <input
              type="number"
              class="zoom-input"
              min={MIN_ZOOM}
              max={MAX_ZOOM}
              step="5"
              aria-label="表示倍率（%）"
              bind:value={zoomInput}
              onchange={commitZoomInput}
              onkeydown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  commitZoomInput();
                }
              }}
            />
            <span class="zoom-unit">%</span>
          </label>
          <button
            type="button"
            class="zoom-btn"
            title="拡大 (+10%)"
            disabled={zoomPercent >= MAX_ZOOM}
            onclick={() => applyZoom(zoomPercent + 10)}
          >
            +
          </button>
          <button
            type="button"
            class="zoom-reset-btn"
            disabled={zoomPercent === 100}
            title="100% に戻す"
            onclick={() => applyZoom(100)}
          >
            100%
          </button>
        </div>

        <div class="toolbar-right">
          <button
            type="button"
            class="share-btn"
            class:has-published={Boolean(project.publishedArtifact)}
            onclick={() => {
              publishModalOpen = true;
            }}
          >
            {project.publishedArtifact ? '共有リンク更新' : '共有リンク発行'}
          </button>
          <button
            type="button"
            class="pdf-btn"
            disabled={exportingPdf}
            onclick={handleExportPdf}
          >
            {exportingPdf ? 'PDF 生成中...' : 'PDF 書き出し'}
          </button>
          <button
            type="button"
            class="manage-btn"
            class:panel-active={manageOpen}
            onclick={() => {
              manageOpen = !manageOpen;
            }}
          >
            フォント管理{totalExtraFontFamilies > 0 ? ` (${totalExtraFontFamilies})` : ''}
          </button>
        </div>
      </div>

      {#if pushNotice}
        <div class="push-banner push-banner-ok">
          <span>{pushNotice}</span>
          <button type="button" class="banner-close" onclick={() => (pushNotice = '')}>×</button>
        </div>
      {/if}

      {#if pushError}
        <div class="push-banner push-banner-err">
          <span>{pushError}</span>
          <button type="button" class="banner-close" onclick={() => (pushError = '')}>×</button>
        </div>
      {/if}

      {#if mode === 'slide'}
        <div class="slide-nav-bar">
          <div class="slide-nav-group">
            <button
              type="button"
              class="mini-btn"
              disabled={safeSlideIndex <= 0}
              onclick={() => (currentSlideIndex = Math.max(0, safeSlideIndex - 1))}
            >
              ◀ 前へ
            </button>
            <span class="slide-counter">
              {slidePages.length > 0 ? `${safeSlideIndex + 1} / ${slidePages.length} ページ` : '1 / 1 ページ'}
            </span>
            <button
              type="button"
              class="mini-btn"
              disabled={safeSlideIndex >= slidePages.length - 1}
              onclick={() => (currentSlideIndex = Math.min(slidePages.length - 1, safeSlideIndex + 1))}
            >
              次へ ▶
            </button>
          </div>

          <div class="sub-switch" role="group" aria-label="スライド比率">
            <button
              type="button"
              class="sub-btn"
              class:active={slideAspect === '16:9'}
              onclick={() => (slideAspect = '16:9')}
            >
              16:9
            </button>
            <button
              type="button"
              class="sub-btn"
              class:active={slideAspect === '4:3'}
              onclick={() => (slideAspect = '4:3')}
            >
              4:3
            </button>
            <button
              type="button"
              class="sub-btn"
              class:active={slideAspect === 'custom'}
              title="コード内の #set page(...) をそのまま使用"
              onclick={() => (slideAspect = 'custom')}
            >
              コード指定
            </button>
          </div>
        </div>
      {/if}

      {#if manageOpen}
        <div class="font-panel">
          {#if needsReload}
            <div class="reload-banner">
              <span>フォントの追加・取得・削除を反映するには、ページを再読み込みしてください。</span>
              <button type="button" class="reload-btn" onclick={() => location.reload()}>
                今すぐ再読み込み
              </button>
            </div>
          {/if}

          {#if fontMsg}<div class="msg">{fontMsg}</div>{/if}
          {#if fontErrMsg}<div class="err-msg">{fontErrMsg}</div>{/if}

          <div class="default-font-bar">
            <span class="default-font-label">
              新規プロジェクトの既定フォント:
              {#if defaultFontFamily}
                <code>{defaultFontFamily}</code>
              {:else}
                <span>未指定（標準）</span>
              {/if}
            </span>
            {#if defaultFontFamily}
              <button
                type="button"
                class="mini-btn"
                disabled={savingDefaultFont}
                onclick={() => handleSetDefaultFont(null)}
              >
                解除
              </button>
            {/if}
          </div>

          <div class="section-label">フォント一覧（クリックで指定名をコピー／★で新規作成時の既定に設定）</div>
          <div class="unified-font-list">
            {#each BUILTIN_FONTS as b (b.id)}
              {@const isDefault = defaultFontFamily === b.family}
              <div class="font-chip" class:font-chip-default={isDefault}>
                <button type="button" class="chip-copy-btn" onclick={() => copyText(b.family)}>
                  {b.label}: <code>{b.family}</code>
                  {copiedName === b.family ? ' ✓' : ''}
                </button>
                <button
                  type="button"
                  class="chip-star-btn"
                  class:active={isDefault}
                  title={isDefault ? '既定フォントを解除' : `${b.label} を新規作成時の既定フォントにする`}
                  disabled={savingDefaultFont}
                  onclick={() => handleSetDefaultFont(isDefault ? null : b.family)}
                >
                  {isDefault ? '★' : '☆'}
                </button>
              </div>
            {/each}

            {#each installedDistributedEntries as entry (entry.id)}
              {@const isDefault = defaultFontFamily === entry.family}
              <div class="font-chip font-chip-extra" class:font-chip-default={isDefault}>
                <button
                  type="button"
                  class="chip-copy-btn"
                  onclick={() => copyText(entry.family)}
                >
                  {entry.label}: <code>{entry.family}</code>
                  {copiedName === entry.family ? ' ✓' : ''}
                </button>
                <button
                  type="button"
                  class="chip-star-btn"
                  class:active={isDefault}
                  title={isDefault ? '既定フォントを解除' : `${entry.label} を新規作成時の既定フォントにする`}
                  disabled={savingDefaultFont}
                  onclick={() => handleSetDefaultFont(isDefault ? null : entry.family)}
                >
                  {isDefault ? '★' : '☆'}
                </button>
                <button
                  type="button"
                  class="chip-del-btn"
                  title={`${entry.label} を削除`}
                  disabled={Boolean(installingCatalogId)}
                  onclick={() => handleUninstallCatalogFont(entry)}
                >
                  ×
                </button>
              </div>
            {/each}

            {#each localUserFonts as f (f.id)}
              {@const displayName = f.fileName.replace(/\.(ttf|otf)$/i, '')}
              {@const isDefault = defaultFontFamily === f.family}
              <div class="font-chip font-chip-extra" class:font-chip-default={isDefault}>
                <button type="button" class="chip-copy-btn" onclick={() => copyText(f.family)}>
                  {displayName}: <code>{f.family}</code>
                  {copiedName === f.family ? ' ✓' : ''}
                </button>
                <button
                  type="button"
                  class="chip-star-btn"
                  class:active={isDefault}
                  title={isDefault ? '既定フォントを解除' : `${f.family} を新規作成時の既定フォントにする`}
                  disabled={savingDefaultFont}
                  onclick={() => handleSetDefaultFont(isDefault ? null : f.family)}
                >
                  {isDefault ? '★' : '☆'}
                </button>
                <button
                  type="button"
                  class="chip-del-btn"
                  title={`${displayName} を削除`}
                  onclick={() => handleDelete(f.id)}
                >
                  ×
                </button>
              </div>
            {/each}
          </div>

          <div class="section-label">追加配布フォント（横スクロールで選択・ブラウザに保存）</div>
          <div
            class="catalog-viewport"
            class:shadow-left={catalogScrollLeftShadow}
            class:shadow-right={catalogScrollRightShadow}
          >
            <div
              class="catalog-scroller"
              bind:this={catalogScroller}
              onscroll={updateCatalogScrollShadows}
            >
              {#each DISTRIBUTED_FONTS as entry (entry.id)}
                {@const installed = installedCatalogMap.get(entry.id)}
                {@const isInstalling = installingCatalogId === entry.id}
                <div class="catalog-card">
                  <div class="catalog-card-top">
                    <span class="catalog-label">{entry.label}</span>
                    <span class="license-pill">OFL 1.1</span>
                  </div>
                  <div class="catalog-family-row">
                    <code class="family-code">{entry.family}</code>
                    <span class="catalog-size">{entry.approxSizeLabel}</span>
                  </div>
                  <div class="catalog-desc" title={entry.description}>{entry.description}</div>
                  <div class="catalog-card-footer">
                    {#if installed}
                      <span class="installed-pill">取得済み</span>
                      <button
                        type="button"
                        class="del-btn"
                        disabled={Boolean(installingCatalogId)}
                        onclick={() => handleUninstallCatalogFont(entry)}
                      >
                        削除
                      </button>
                    {:else}
                      <button
                        type="button"
                        class="fetch-btn"
                        disabled={Boolean(installingCatalogId)}
                        onclick={() => handleInstallCatalogFont(entry)}
                      >
                        {isInstalling ? '取得中...' : '取得して追加'}
                      </button>
                    {/if}
                  </div>
                </div>
              {/each}
            </div>
          </div>

          <div class="add-row">
            <label class="file-label">
              手持ちフォントを追加（.ttf / .otf）:
              <input type="file" accept=".ttf,.otf" onchange={handleFileAdd} />
            </label>
          </div>

          <details class="license-details">
            <summary class="license-summary">配布フォントのライセンス・権利表記一覧</summary>
            <div class="license-list">
              {#each BUILTIN_FONTS as b (b.id)}
                <div class="license-item">
                  <div class="license-item-head">
                    <strong>{b.label}</strong> (<code>{b.family}</code>) —
                    <a href={b.licenseUrl} target="_blank" rel="noopener noreferrer">{b.licenseName}</a>
                  </div>
                  <div class="license-copy">{b.copyright}</div>
                </div>
              {/each}
              {#each DISTRIBUTED_FONTS as d (d.id)}
                <div class="license-item">
                  <div class="license-item-head">
                    <strong>{d.label}</strong> (<code>{d.family}</code> v{d.version}) —
                    <a href={d.licenseUrl} target="_blank" rel="noopener noreferrer">{d.licenseName}</a>
                    ・ <a href={d.sourceUrl} target="_blank" rel="noopener noreferrer">配布元</a>
                  </div>
                  <div class="license-copy">{d.copyright}</div>
                </div>
              {/each}
            </div>
          </details>
        </div>
      {/if}

      <div class="preview">
        {#if diagnostics.length > 0}
          <div class="diag-panel">
            {#each diagnostics as d, i (i)}
              <button
                type="button"
                class="diag-item"
                class:diag-warning={d.severity === 'warning'}
                onclick={() => handleDiagClick(d)}
              >
                <span class="diag-badge">{d.severity === 'warning' ? '警告' : 'エラー'}</span>
                {#if d.path}
                  <span class="diag-file">{d.path}</span>
                {/if}
                <span class="diag-line">{d.startLine}行目</span>
                <span class="diag-msg">{d.message}</span>
              </button>
            {/each}
          </div>
        {/if}
        {#if error}<pre class="error">{error}</pre>{/if}

        {#if mode === 'slide'}
          <div
            class="paper slide-stage"
            style="width: {zoomPercent}%; max-width: {Math.round((900 * zoomPercent) / 100)}px;"
          >
            {@html activeSlideSvg}
          </div>
        {:else}
          <div
            class="paper"
            style="width: {zoomPercent}%; max-width: {Math.round((900 * zoomPercent) / 100)}px;"
          >
            {@html svg}
          </div>
        {/if}
      </div>

      {#if mode === 'slide' && slidePages.length > 0}
        <div class="thumb-strip" role="listbox" aria-label="スライドサムネイル一覧">
          {#each slidePages as pageSvg, idx (idx)}
            <button
              type="button"
              class="thumb-item"
              class:active={idx === safeSlideIndex}
              onclick={() => (currentSlideIndex = idx)}
            >
              <div class="thumb-num">{idx + 1}</div>
              <div class="thumb-box">{@html pageSvg}</div>
            </button>
          {/each}
        </div>
      {/if}
    </div>
  </div>

  {#if pushConflict}
    <!-- svelte-ignore a11y_click_events_have_key_events -->
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div
      class="modal-backdrop"
      onclick={(e) => {
        if (e.target === e.currentTarget) closeConflictModal();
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
          <button type="button" class="modal-btn" disabled={pushing} onclick={closeConflictModal}>
            キャンセル
          </button>
          {#if pendingNavigateHome}
            <button
              type="button"
              class="modal-btn"
              disabled={pushing}
              onclick={handleLeaveWithoutPush}
            >
              Push せずにホームへ戻る
            </button>
          {/if}
          <button
            type="button"
            class="modal-btn modal-btn-danger"
            disabled={pushing}
            onclick={() => pushToGitHub({ force: true })}
          >
            {pushing ? '強制 Push 中...' : 'リモートを上書きして Push'}
          </button>
        </div>
      </div>
    </div>
  {/if}

  <PublishArtifactModal
    open={publishModalOpen}
    isLoggedIn={githubStatus.connected}
    defaultTitle={project.publishedArtifact?.title ?? project.name}
    defaultMode={project.publishedArtifact?.mode ?? mode}
    existingSlug={project.publishedArtifact?.slug}
    existingAllowPdfDownload={project.publishedArtifact?.allowPdfDownload ?? false}
    compileSvgPages={compileCurrentProjectSvgPages}
    compilePdfBytes={compileCurrentProjectPdfBytes}
    onPublished={handleArtifactPublished}
    onClose={() => {
      publishModalOpen = false;
    }}
  />
{/if}

<svelte:head>
  <style>
    body { margin: 0; }
  </style>
</svelte:head>

<style>
  .not-found,
  .loading {
    padding: 40px;
    font-family: system-ui, sans-serif;
    color: #3f3f46;
  }
  .layout {
    display: grid;
    grid-template-columns: 210px 1fr 1fr;
    height: 100%;
    overflow: hidden;
  }
  .sidebar {
    display: flex;
    flex-direction: column;
    background: #f4f4f5;
    border-right: 1px solid #d4d4d8;
    min-width: 0;
    min-height: 0;
    font-family: system-ui, -apple-system, sans-serif;
  }
  .sidebar-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 6px 10px;
    border-bottom: 1px solid #e4e4e7;
  }
  .home-link {
    text-decoration: none;
    color: #18181b;
    font-size: 12px;
    font-weight: 600;
    padding: 2px 6px;
    border-radius: 4px;
  }
  .home-link:hover {
    background: #e4e4e7;
  }
  .save-badge {
    font-size: 11px;
    color: #71717a;
  }
  .project-name-box {
    padding: 8px 10px 4px;
    font-size: 13px;
    font-weight: 700;
    color: #18181b;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .github-box {
    margin: 4px 8px 6px;
    padding: 7px 8px;
    background: #ffffff;
    border: 1px solid #e4e4e7;
    border-radius: 6px;
    display: flex;
    flex-direction: column;
    gap: 5px;
  }
  .github-repo {
    font-size: 11px;
    font-weight: 600;
    color: #27272a;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .github-branch {
    margin-left: 4px;
    padding: 0 4px;
    font-size: 10px;
    font-weight: 500;
    color: #52525b;
    background: #f4f4f5;
    border: 1px solid #e4e4e7;
    border-radius: 3px;
  }
  .github-status-row {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 4px;
  }
  .sync-badge {
    font-size: 10px;
    font-weight: 600;
    padding: 1px 6px;
    border-radius: 999px;
  }
  .sync-synced {
    color: #15803d;
    background: #dcfce7;
  }
  .sync-dirty {
    color: #92400e;
    background: #fef3c7;
  }
  .sync-syncing {
    color: #1d4ed8;
    background: #dbeafe;
  }
  .sync-conflict,
  .sync-error {
    color: #b91c1c;
    background: #fee2e2;
  }
  .auto-push-select,
  .commit-msg-input {
    width: 100%;
    box-sizing: border-box;
    padding: 4px 6px;
    font-size: 11px;
    color: #18181b;
    background: #ffffff;
    border: 1px solid #d4d4d8;
    border-radius: 4px;
  }
  .auto-push-select:focus,
  .commit-msg-input:focus {
    outline: none;
    border-color: #18181b;
  }
  .auto-push-select:disabled,
  .commit-msg-input:disabled {
    opacity: 0.6;
    background: #f4f4f5;
  }
  .push-btn {
    width: 100%;
    padding: 4px 8px;
    font-size: 11px;
    font-weight: 600;
    color: #ffffff;
    background: #18181b;
    border: 1px solid #18181b;
    border-radius: 4px;
    cursor: pointer;
  }
  .push-btn:hover:not(:disabled) {
    background: #27272a;
  }
  .push-btn:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }
  .sidebar-actions {
    display: flex;
    gap: 4px;
    padding: 6px 8px;
    border-bottom: 1px solid #e4e4e7;
  }
  .side-btn {
    flex: 1;
    text-align: center;
    padding: 4px 6px;
    font-size: 11px;
    color: #18181b;
    background: #ffffff;
    border: 1px solid #d4d4d8;
    border-radius: 4px;
    cursor: pointer;
    user-select: none;
  }
  .side-btn:hover {
    background: #e4e4e7;
  }
  .file-list {
    flex: 1;
    overflow-y: auto;
    padding: 6px;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .file-row {
    display: flex;
    align-items: center;
    border-radius: 4px;
  }
  .file-row:hover {
    background: #e4e4e7;
  }
  .file-row.active {
    background: #dbeafe;
  }
  .file-select {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 5px;
    padding: 5px 6px;
    background: transparent;
    border: none;
    text-align: left;
    font-size: 12px;
    color: #18181b;
    cursor: pointer;
  }
  .file-icon {
    font-size: 12px;
    flex-shrink: 0;
  }
  .file-path {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .entry-badge {
    font-size: 10px;
    font-weight: 700;
    color: #1d4ed8;
    background: #eff6ff;
    border: 1px solid #bfdbfe;
    border-radius: 3px;
    padding: 0 4px;
    flex-shrink: 0;
  }
  .file-del-btn {
    padding: 2px 6px;
    margin-right: 2px;
    font-size: 13px;
    color: #71717a;
    background: transparent;
    border: none;
    border-radius: 3px;
    cursor: pointer;
  }
  .file-del-btn:hover {
    color: #b91c1c;
    background: #fee2e2;
  }
  .editor-pane {
    display: flex;
    flex-direction: column;
    min-width: 0;
    min-height: 0;
    border-right: 1px solid #d4d4d8;
  }
  .active-file-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 6px 10px;
    background: #fafafa;
    border-bottom: 1px solid #e4e4e7;
    font-size: 12px;
  }
  .active-file-label {
    font-family: ui-monospace, monospace;
    color: #3f3f46;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .active-file-actions {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-shrink: 0;
  }
  .sub-switch {
    display: inline-flex;
    background: #e4e4e7;
    padding: 2px;
    border-radius: 4px;
    gap: 2px;
  }
  .sub-btn {
    padding: 2px 7px;
    font-size: 11px;
    font-weight: 600;
    color: #52525b;
    background: transparent;
    border: none;
    border-radius: 3px;
    cursor: pointer;
  }
  .sub-btn.active {
    color: #18181b;
    background: #ffffff;
  }
  .mini-btn {
    padding: 2px 7px;
    font-size: 11px;
    background: #ffffff;
    border: 1px solid #d4d4d8;
    border-radius: 4px;
    cursor: pointer;
    user-select: none;
  }
  .mini-btn:hover:not(:disabled) {
    background: #f4f4f5;
  }
  .mini-btn:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }
  .editor-wrap {
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
  }
  .editor-wrap :global(> *) {
    flex: 1;
    min-height: 0;
  }
  .slide-cards-pane {
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
    background: #f4f4f5;
  }
  .slide-cards-hint {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 6px 10px;
    font-size: 11px;
    color: #52525b;
    background: #fafafa;
    border-bottom: 1px solid #e4e4e7;
  }
  .slide-cards-list {
    flex: 1;
    overflow-y: auto;
    padding: 10px;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .slide-card {
    background: #ffffff;
    border: 1px solid #d4d4d8;
    border-radius: 6px;
    overflow: hidden;
    box-shadow: 0 1px 2px rgba(0, 0, 0, 0.04);
  }
  .slide-card.selected {
    border-color: #2563eb;
    box-shadow: 0 0 0 1px #2563eb;
  }
  .slide-card.raw-card {
    background: #fafafa;
    border-style: dashed;
  }
  .slide-card-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 5px 8px;
    background: #f8fafc;
    border-bottom: 1px solid #e4e4e7;
    font-size: 12px;
  }
  .slide-card-title-group {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
  }
  .card-badge {
    font-size: 11px;
    font-weight: 700;
    color: #1d4ed8;
    background: #dbeafe;
    padding: 1px 6px;
    border-radius: 4px;
    flex-shrink: 0;
  }
  .card-badge.raw-badge {
    color: #52525b;
    background: #e4e4e7;
  }
  .slide-card-title {
    font-weight: 600;
    color: #18181b;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .slide-card-actions {
    display: flex;
    align-items: center;
    gap: 3px;
    flex-shrink: 0;
  }
  .card-icon-btn {
    padding: 1px 6px;
    font-size: 12px;
    color: #3f3f46;
    background: #ffffff;
    border: 1px solid #d4d4d8;
    border-radius: 3px;
    cursor: pointer;
  }
  .card-icon-btn:hover:not(:disabled) {
    background: #e4e4e7;
  }
  .card-icon-btn:disabled {
    opacity: 0.35;
    cursor: not-allowed;
  }
  .card-icon-btn.card-del:hover:not(:disabled) {
    color: #b91c1c;
    background: #fee2e2;
    border-color: #fca5a5;
  }
  .slide-card-editor {
    min-height: 76px;
    max-height: 240px;
    overflow: auto;
  }
  .binary-view {
    flex: 1;
    overflow: auto;
    padding: 24px;
    background: #fafafa;
    display: flex;
    align-items: flex-start;
    justify-content: center;
  }
  .binary-card {
    max-width: 420px;
    width: 100%;
    background: #ffffff;
    border: 1px solid #e4e4e7;
    border-radius: 8px;
    padding: 16px;
    display: flex;
    flex-direction: column;
    gap: 10px;
    font-family: system-ui, sans-serif;
  }
  .binary-title {
    font-weight: 700;
    font-size: 14px;
    color: #18181b;
    word-break: break-all;
  }
  .binary-meta {
    font-size: 12px;
    color: #71717a;
  }
  .binary-img {
    max-width: 100%;
    max-height: 280px;
    object-fit: contain;
    background: #f4f4f5;
    border: 1px solid #e4e4e7;
    border-radius: 4px;
  }
  .snippet-box {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    padding: 8px 10px;
    background: #f4f4f5;
    border-radius: 6px;
    font-size: 12px;
  }
  .snippet-label {
    width: 100%;
    font-size: 11px;
    color: #52525b;
  }
  .right {
    display: flex;
    flex-direction: column;
    min-width: 0;
    min-height: 0;
  }
  .toolbar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 6px 12px;
    background: #f4f4f5;
    border-bottom: 1px solid #d4d4d8;
    font-size: 13px;
  }
  .push-banner {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 6px 12px;
    font-size: 12px;
    font-family: system-ui, -apple-system, sans-serif;
    border-bottom: 1px solid;
  }
  .push-banner-ok {
    color: #166534;
    background: #dcfce7;
    border-color: #86efac;
  }
  .push-banner-err {
    color: #991b1b;
    background: #fee2e2;
    border-color: #fca5a5;
  }
  .banner-close {
    background: transparent;
    border: none;
    color: inherit;
    font-size: 15px;
    line-height: 1;
    cursor: pointer;
    padding: 0 4px;
  }
  .mode-switch {
    display: inline-flex;
    background: #e4e4e7;
    padding: 2px;
    border-radius: 5px;
    gap: 2px;
  }
  .mode-btn {
    padding: 3px 10px;
    font-size: 12px;
    font-weight: 600;
    color: #52525b;
    background: transparent;
    border: none;
    border-radius: 4px;
    cursor: pointer;
  }
  .mode-btn:hover:not(:disabled):not(.active) {
    color: #18181b;
    background: rgba(255, 255, 255, 0.5);
  }
  .mode-btn.active {
    color: #18181b;
    background: #ffffff;
    box-shadow: 0 1px 2px rgba(0, 0, 0, 0.12);
  }
  .mode-btn:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }
  .zoom-controls {
    display: inline-flex;
    align-items: center;
    gap: 4px;
  }
  .zoom-btn {
    width: 22px;
    height: 22px;
    padding: 0;
    font-size: 13px;
    font-weight: 600;
    line-height: 1;
    color: #18181b;
    background: #ffffff;
    border: 1px solid #d4d4d8;
    border-radius: 4px;
    cursor: pointer;
  }
  .zoom-btn:hover:not(:disabled) {
    background: #e4e4e7;
  }
  .zoom-btn:disabled {
    opacity: 0.4;
    cursor: not-allowed;
  }
  .zoom-input-wrap {
    display: inline-flex;
    align-items: center;
    background: #ffffff;
    border: 1px solid #d4d4d8;
    border-radius: 4px;
    padding: 0 4px;
    height: 22px;
  }
  .zoom-input {
    width: 38px;
    border: none;
    outline: none;
    text-align: right;
    font-size: 12px;
    font-variant-numeric: tabular-nums;
    color: #18181b;
    background: transparent;
    appearance: textfield;
    -moz-appearance: textfield;
  }
  .zoom-input::-webkit-inner-spin-button,
  .zoom-input::-webkit-outer-spin-button {
    -webkit-appearance: none;
    margin: 0;
  }
  .zoom-unit {
    font-size: 11px;
    color: #71717a;
    margin-left: 1px;
  }
  .zoom-reset-btn {
    padding: 2px 7px;
    height: 22px;
    font-size: 11px;
    font-weight: 600;
    color: #ffffff;
    background: #3f3f46;
    border: 1px solid #3f3f46;
    border-radius: 4px;
    cursor: pointer;
  }
  .zoom-reset-btn:hover:not(:disabled) {
    background: #18181b;
    border-color: #18181b;
  }
  .zoom-reset-btn:disabled {
    color: #a1a1aa;
    background: #f4f4f5;
    border-color: #e4e4e7;
    font-weight: 500;
    cursor: default;
  }
  .slide-nav-bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 5px 12px;
    background: #fafafa;
    border-bottom: 1px solid #e4e4e7;
    font-size: 12px;
  }
  .slide-nav-group {
    display: flex;
    align-items: center;
    gap: 10px;
  }
  .slide-counter {
    font-variant-numeric: tabular-nums;
    font-weight: 600;
    color: #3f3f46;
  }
  .toolbar-right {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .pdf-btn {
    padding: 3px 10px;
    font-size: 12px;
    font-weight: 600;
    color: #ffffff;
    background: #18181b;
    border: 1px solid #18181b;
    border-radius: 4px;
    cursor: pointer;
  }
  .pdf-btn:hover:not(:disabled) {
    background: #27272a;
  }
  .pdf-btn:disabled {
    opacity: 0.6;
    cursor: wait;
  }
  .manage-btn {
    padding: 3px 8px;
    font-size: 12px;
    background: #ffffff;
    border: 1px solid #a1a1aa;
    border-radius: 4px;
    cursor: pointer;
  }
  .manage-btn:hover {
    background: #e4e4e7;
  }
  .manage-btn.panel-active {
    background: #e4e4e7;
    border-color: #52525b;
    font-weight: 600;
  }
  .font-panel {
    padding: 10px 12px;
    background: #fafafa;
    border-bottom: 1px solid #d4d4d8;
    font-size: 13px;
    font-family: system-ui, -apple-system, sans-serif;
    display: flex;
    flex-direction: column;
    gap: 8px;
    max-height: 380px;
    overflow-y: auto;
  }
  .default-font-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 5px 8px;
    background: #ffffff;
    border: 1px solid #e4e4e7;
    border-radius: 5px;
    font-size: 12px;
    color: #3f3f46;
  }
  .default-font-label {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
  }
  .add-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
  }
  .file-label {
    font-size: 12px;
    color: #27272a;
  }
  .file-label input {
    margin-left: 6px;
    font-size: 12px;
  }
  .msg {
    color: #15803d;
    font-size: 12px;
  }
  .err-msg {
    color: #b91c1c;
    font-size: 12px;
  }
  .section-label {
    font-size: 11px;
    font-weight: 600;
    color: #71717a;
    margin-top: 2px;
  }
  .unified-font-list {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
  .font-chip {
    display: inline-flex;
    align-items: stretch;
    background: #ffffff;
    border: 1px solid #d4d4d8;
    border-radius: 4px;
    overflow: hidden;
  }
  .font-chip-extra {
    border-color: #a1a1aa;
  }
  .font-chip-default {
    border-color: #2563eb;
    box-shadow: 0 0 0 1px #2563eb;
  }
  .chip-copy-btn {
    padding: 3px 8px;
    font-size: 12px;
    color: #18181b;
    background: transparent;
    border: none;
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    gap: 4px;
  }
  .chip-copy-btn:hover {
    background: #f4f4f5;
  }
  .chip-star-btn {
    padding: 0 6px;
    font-size: 12px;
    line-height: 1;
    color: #a1a1aa;
    background: #fafafa;
    border: none;
    border-left: 1px solid #e4e4e7;
    cursor: pointer;
  }
  .chip-star-btn:hover:not(:disabled) {
    color: #d97706;
    background: #fef3c7;
  }
  .chip-star-btn.active {
    color: #d97706;
    background: #fef3c7;
  }
  .chip-star-btn:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }
  .chip-del-btn {
    padding: 0 7px;
    font-size: 13px;
    line-height: 1;
    color: #71717a;
    background: #fafafa;
    border: none;
    border-left: 1px solid #e4e4e7;
    cursor: pointer;
  }
  .chip-del-btn:hover:not(:disabled) {
    color: #b91c1c;
    background: #fee2e2;
  }
  .chip-del-btn:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }
  /* 上下に見えない横線（クリッピング境界）を置き、境界とブロックが重なる部分に影を出す横スクロール枠 */
  .catalog-viewport {
    position: relative;
    overflow: hidden;
    background: #f4f4f5;
    border-radius: 4px;
  }
  .catalog-viewport::before,
  .catalog-viewport::after {
    content: '';
    position: absolute;
    left: 0;
    right: 0;
    height: 7px;
    pointer-events: none;
    z-index: 2;
  }
  .catalog-viewport::before {
    top: 0;
    background: linear-gradient(to bottom, rgba(24, 24, 27, 0.14), rgba(24, 24, 27, 0));
  }
  .catalog-viewport::after {
    bottom: 7px;
    background: linear-gradient(to top, rgba(24, 24, 27, 0.14), rgba(24, 24, 27, 0));
  }
  .catalog-viewport.shadow-left .catalog-scroller {
    box-shadow: inset 12px 0 10px -10px rgba(24, 24, 27, 0.28);
  }
  .catalog-viewport.shadow-right .catalog-scroller {
    box-shadow: inset -12px 0 10px -10px rgba(24, 24, 27, 0.28);
  }
  .catalog-viewport.shadow-left.shadow-right .catalog-scroller {
    box-shadow:
      inset 12px 0 10px -10px rgba(24, 24, 27, 0.28),
      inset -12px 0 10px -10px rgba(24, 24, 27, 0.28);
  }
  .catalog-scroller {
    display: flex;
    flex-direction: row;
    gap: 8px;
    overflow-x: scroll;
    overflow-y: hidden;
    padding: 3px 6px 5px;
    scrollbar-width: thin;
    scrollbar-color: #a1a1aa #e4e4e7;
  }
  .catalog-scroller::-webkit-scrollbar {
    height: 7px;
  }
  .catalog-scroller::-webkit-scrollbar-track {
    background: #e4e4e7;
  }
  .catalog-scroller::-webkit-scrollbar-thumb {
    background: #a1a1aa;
    border-radius: 999px;
  }
  .catalog-scroller::-webkit-scrollbar-thumb:hover {
    background: #71717a;
  }
  .catalog-card {
    flex: 0 0 215px;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    gap: 4px;
    padding: 7px 9px;
    background: #ffffff;
    border: 1px solid #d4d4d8;
    border-radius: 5px;
    box-shadow: 0 1px 3px rgba(0, 0, 0, 0.08);
  }
  .catalog-card-top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
  }
  .catalog-label {
    font-size: 12px;
    font-weight: 700;
    color: #18181b;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .catalog-family-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
  }
  .catalog-size {
    font-size: 10px;
    color: #71717a;
    white-space: nowrap;
  }
  .license-pill {
    font-size: 10px;
    font-weight: 600;
    color: #52525b;
    background: #f4f4f5;
    border: 1px solid #e4e4e7;
    padding: 0 5px;
    border-radius: 3px;
    flex-shrink: 0;
  }
  .installed-pill {
    font-size: 10px;
    font-weight: 600;
    color: #15803d;
    background: #dcfce7;
    padding: 1px 6px;
    border-radius: 999px;
  }
  .catalog-desc {
    font-size: 11px;
    color: #52525b;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .catalog-card-footer {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: 6px;
    margin-top: 2px;
  }
  .fetch-btn {
    padding: 2px 8px;
    font-size: 11px;
    font-weight: 600;
    color: #ffffff;
    background: #18181b;
    border: 1px solid #18181b;
    border-radius: 4px;
    cursor: pointer;
    white-space: nowrap;
  }
  .fetch-btn:hover:not(:disabled) {
    background: #27272a;
  }
  .fetch-btn:disabled {
    opacity: 0.55;
    cursor: wait;
  }
  .license-details {
    margin-top: 2px;
    padding: 6px 8px;
    background: #ffffff;
    border: 1px solid #e4e4e7;
    border-radius: 5px;
  }
  .license-summary {
    font-size: 11px;
    font-weight: 600;
    color: #3f3f46;
    cursor: pointer;
    user-select: none;
  }
  .license-list {
    margin-top: 6px;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .license-item {
    font-size: 11px;
    color: #3f3f46;
    padding-top: 4px;
    border-top: 1px solid #f4f4f5;
  }
  .license-item:first-child {
    border-top: none;
    padding-top: 0;
  }
  .license-item-head a {
    color: #1d4ed8;
    text-decoration: none;
  }
  .license-item-head a:hover {
    text-decoration: underline;
  }
  .license-copy {
    color: #71717a;
    margin-top: 1px;
  }
  .reload-banner {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 6px 10px;
    background: #fef3c7;
    border: 1px solid #f59e0b;
    border-radius: 4px;
    font-size: 12px;
    color: #92400e;
  }
  .reload-btn {
    padding: 3px 8px;
    font-size: 12px;
    background: #f59e0b;
    color: #ffffff;
    border: none;
    border-radius: 4px;
    cursor: pointer;
    white-space: nowrap;
  }
  .reload-btn:hover {
    background: #d97706;
  }
  .family-code {
    background: #e4e4e7;
    padding: 1px 5px;
    border-radius: 3px;
    font-size: 11px;
  }
  .copy-btn {
    padding: 2px 7px;
    font-size: 11px;
    background: #ffffff;
    border: 1px solid #a1a1aa;
    border-radius: 3px;
    cursor: pointer;
  }
  .copy-btn:hover {
    background: #e4e4e7;
  }
  .del-btn {
    padding: 2px 7px;
    font-size: 11px;
    color: #b91c1c;
    background: #ffffff;
    border: 1px solid #fca5a5;
    border-radius: 3px;
    cursor: pointer;
  }
  .del-btn:hover:not(:disabled) {
    background: #fee2e2;
  }
  .del-btn:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }
  .preview {
    flex: 1;
    overflow: auto;
    padding: 24px;
    background: #d4d4d8;
    min-width: 0;
  }
  .diag-panel {
    max-width: 900px;
    margin: 0 auto 12px;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .diag-item {
    display: flex;
    align-items: baseline;
    gap: 8px;
    width: 100%;
    padding: 6px 10px;
    text-align: left;
    font-size: 12px;
    color: #991b1b;
    background: #fee2e2;
    border: 1px solid #fca5a5;
    border-radius: 4px;
    cursor: pointer;
  }
  .diag-item:hover {
    background: #fecaca;
  }
  .diag-item.diag-warning {
    color: #92400e;
    background: #fef3c7;
    border-color: #fcd34d;
  }
  .diag-item.diag-warning:hover {
    background: #fde68a;
  }
  .diag-badge {
    font-weight: 700;
    white-space: nowrap;
  }
  .diag-file {
    font-family: ui-monospace, monospace;
    font-weight: 600;
    white-space: nowrap;
  }
  .diag-line {
    font-variant-numeric: tabular-nums;
    font-weight: 600;
    white-space: nowrap;
  }
  .diag-msg {
    word-break: break-word;
  }
  .paper {
    width: 100%;
    max-width: 900px;
    margin: 0 auto;
    background: white;
    box-shadow: 0 2px 12px rgba(0, 0, 0, 0.35);
  }
  .paper :global(svg) {
    display: block;
    width: 100%;
    height: auto;
  }
  .thumb-strip {
    display: flex;
    gap: 8px;
    padding: 8px 12px;
    overflow-x: auto;
    background: #e4e4e7;
    border-top: 1px solid #d4d4d8;
    flex-shrink: 0;
  }
  .thumb-item {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 3px;
    padding: 4px;
    background: #ffffff;
    border: 2px solid transparent;
    border-radius: 5px;
    cursor: pointer;
    flex-shrink: 0;
  }
  .thumb-item:hover {
    border-color: #a1a1aa;
  }
  .thumb-item.active {
    border-color: #2563eb;
    background: #eff6ff;
  }
  .thumb-num {
    font-size: 10px;
    font-weight: 700;
    color: #52525b;
  }
  .thumb-box {
    width: 112px;
    height: 64px;
    overflow: hidden;
    background: #ffffff;
    border: 1px solid #e4e4e7;
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .thumb-box :global(svg) {
    width: 100%;
    height: 100%;
    object-fit: contain;
  }
  .error {
    color: #b91c1c;
    background: #fee2e2;
    padding: 8px;
    white-space: pre-wrap;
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
    font-family: system-ui, -apple-system, sans-serif;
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
  .preload-section {
    border-top: 1px solid #d4d4d8;
    background: #fafafa;
    padding: 6px;
    max-height: 36%;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .preload-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 4px;
    padding: 0 2px;
  }
  .preload-title {
    font-size: 11px;
    font-weight: 700;
    color: #52525b;
  }
  .preload-actions {
    display: flex;
    gap: 3px;
  }
  .preload-mini-btn {
    padding: 1px 5px;
    font-size: 10px;
    color: #3f3f46;
    background: #ffffff;
    border: 1px solid #d4d4d8;
    border-radius: 3px;
    cursor: pointer;
    user-select: none;
  }
  .preload-mini-btn:hover {
    background: #e4e4e7;
  }
  .preload-empty {
    font-size: 11px;
    color: #a1a1aa;
    padding: 2px 6px;
  }
  .preload-list {
    overflow-y: auto;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .share-btn {
    padding: 3px 10px;
    font-size: 12px;
    font-weight: 600;
    color: #1d4ed8;
    background: #eff6ff;
    border: 1px solid #93c5fd;
    border-radius: 4px;
    cursor: pointer;
  }
  .share-btn:hover {
    background: #dbeafe;
  }
  .share-btn.has-published {
    color: #15803d;
    background: #f0fdf4;
    border-color: #86efac;
  }
  .share-btn.has-published:hover {
    background: #dcfce7;
  }
</style>