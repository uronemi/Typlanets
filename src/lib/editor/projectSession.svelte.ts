import { projectRepo, type EditorMode, type Project, type ProjectFile } from '../storage';
import type { CompileInput } from '../compiler';
import {
	createEmptySlideCard,
	normalizeDeck,
	parseSlides,
	serializeSlides,
	slidePagePreset,
	type ParsedDeck,
	type SlideAspect
} from '../slideParser';
import type { PublishArtifactResult } from '../client/publishArtifact';
import { listGlobalPreloadFiles } from '../preloadFiles';
import { collectLabels, type CompletionData } from './completion';

export type FileScope = 'files' | 'preload';
export interface FileRef {
	scope: FileScope;
	path: string;
}
export type SaveStatus = 'saved' | 'dirty' | 'saving' | 'error';

const SAVE_DEBOUNCE_MS = 400;

const emptyDeck = (): ParsedDeck => ({ dialect: 'pagebreak', cards: [], trailing: '' });

/**
 * エディタで開いているプロジェクトの状態と操作をまとめたもの。
 *
 * - project は不変データとして扱い、変更時は常に新しいオブジェクトに差し替える（$state.raw）
 * - 編集中テキスト（source）は打鍵ごとに project へは書き戻さず、保存時・ファイル切替時にまとめて反映する
 * - GitHub に Push される「通常ファイル」が変わるたびに changeGeneration を進める
 */
export class ProjectSession {
	project = $state.raw<Project | null>(null);
	notFound = $state(false);

	active = $state<FileRef>({ scope: 'files', path: '' });
	/** 開いているテキストファイルの編集中内容 */
	source = $state('');

	saveStatus = $state<SaveStatus>('saved');
	saveError = $state('');

	/** Push 対象ファイルの変更世代（GitHub の未 Push 判定に使う） */
	changeGeneration = $state(0);

	/** スライドモード */
	deck = $state.raw<ParsedDeck>(emptyDeck());
	selectedCardId = $state('');
	slideView = $state<'cards' | 'code'>('cards');

	/** Push 対象ファイルが変わったときに呼ばれる（GitHub の dirty 通知用） */
	onPushableChange: (() => void) | null = null;

	private saveTimer: ReturnType<typeof setTimeout> | null = null;
	private savePromise: Promise<void> | null = null;

	/* ---------------------------------------------------------------- */
	/* 派生値                                                            */
	/* ---------------------------------------------------------------- */

	get mode(): EditorMode {
		return this.project?.mode === 'slide' ? 'slide' : 'pdf';
	}

	get slideAspect(): SlideAspect {
		return this.project?.slideAspect ?? '16:9';
	}

	get entryFile(): string {
		return this.project?.entryFile ?? 'main.typ';
	}

	list(scope: FileScope): ProjectFile[] {
		if (!this.project) return [];
		return scope === 'preload' ? (this.project.preloadFiles ?? []) : this.project.files;
	}

	find(ref: FileRef): ProjectFile | null {
		return this.list(ref.scope).find((f) => f.path === ref.path) ?? null;
	}

	get activeFile(): ProjectFile | null {
		return this.find(this.active);
	}

	exists(scope: FileScope, path: string): boolean {
		return this.list(scope).some((f) => f.path === path);
	}

	/** 編集中テキストを反映したファイル一覧（コンパイル・Push 用） */
	private withSource(scope: FileScope): ProjectFile[] {
		const list = this.list(scope);
		if (this.active.scope !== scope) return list;
		return list.map((f) =>
			f.path === this.active.path && f.kind === 'text' && f.content !== this.source
				? { ...f, content: this.source, updatedAt: Date.now() }
				: f
		);
	}

	/** 検索・補完用: 編集中の内容を反映したテキストファイルの一覧（通常ファイル → プリロードの順） */
	textFiles(): { scope: FileScope; path: string; content: string }[] {
		const out: { scope: FileScope; path: string; content: string }[] = [];
		for (const scope of ['files', 'preload'] as const) {
			for (const f of this.withSource(scope)) {
				if (f.kind === 'text') out.push({ scope, path: f.path, content: f.content });
			}
		}
		return out;
	}

	/** 共通テンプレート（全プロジェクト共通のプリロード）のパス。補完に使う */
	globalPreloadPaths = $state<string[]>([]);

	async refreshGlobalPreloadPaths(): Promise<void> {
		try {
			this.globalPreloadPaths = (await listGlobalPreloadFiles()).map((f) => f.path);
		} catch {
			this.globalPreloadPaths = [];
		}
	}

	/** 補完用のデータ（currentPath は補完しているファイル） */
	completionData(currentPath: string = this.active.path): CompletionData {
		const texts = this.textFiles();
		const paths = [...this.list('files'), ...this.list('preload')].map((f) => f.path).concat(this.globalPreloadPaths);
		const labels = texts.flatMap((f) => collectLabels(f.content).map((name) => ({ name, path: f.path })));
		return { currentPath, paths, labels };
	}

	compileInput(): CompileInput {
		return {
			files: this.withSource('files'),
			preloadFiles: this.withSource('preload'),
			entryFile: this.entryFile,
			pagePreset: slidePagePreset(this.mode, this.slideAspect),
			trackSlides: this.mode === 'slide'
		};
	}

	/* ---------------------------------------------------------------- */
	/* 読み込み・保存                                                    */
	/* ---------------------------------------------------------------- */

	async load(id: string): Promise<void> {
		const loaded = await projectRepo.getProject(id);
		if (!loaded) {
			this.notFound = true;
			return;
		}
		this.project = loaded;
		const entry = loaded.files.find((f) => f.path === loaded.entryFile) ?? loaded.files[0];
		this.openInternal({ scope: 'files', path: entry?.path ?? loaded.entryFile });
	}

	/** source の変更を project に反映する（保存はしない）。変更があれば true */
	private commitSource(): boolean {
		const p = this.project;
		const file = this.activeFile;
		if (!p || !file || file.kind !== 'text' || file.content === this.source) return false;

		const next: ProjectFile = { ...file, content: this.source, updatedAt: Date.now() };
		this.replaceFile(this.active.scope, file.path, next);
		return true;
	}

	private replaceFile(scope: FileScope, path: string, next: ProjectFile) {
		const p = this.project!;
		if (scope === 'preload') {
			this.project = { ...p, preloadFiles: (p.preloadFiles ?? []).map((f) => (f.path === path ? next : f)) };
		} else {
			this.project = { ...p, files: p.files.map((f) => (f.path === path ? next : f)) };
			this.bumpGeneration();
		}
	}

	private bumpGeneration() {
		this.changeGeneration += 1;
		this.onPushableChange?.();
	}

	private async persist(): Promise<void> {
		const p = this.project;
		if (!p) return;
		this.saveStatus = 'saving';
		try {
			await projectRepo.saveProject(p);
			// 保存中にさらに編集されていなければ saved に戻す
			if (this.saveTimer === null && this.activeFile?.kind === 'text' && this.activeFile.content !== this.source) {
				this.saveStatus = 'dirty';
			} else if (this.saveTimer === null) {
				this.saveStatus = 'saved';
			}
			this.saveError = '';
		} catch (err) {
			this.saveStatus = 'error';
			this.saveError = err instanceof Error ? err.message : String(err);
		}
	}

	/** 保留中の変更を即座に保存する（ページ離脱・Push 前など） */
	async flush(): Promise<void> {
		if (this.saveTimer) {
			clearTimeout(this.saveTimer);
			this.saveTimer = null;
		}
		const changed = this.commitSource();
		if (!changed && this.saveStatus !== 'dirty' && this.saveStatus !== 'error') {
			await this.savePromise;
			return;
		}
		this.savePromise = this.persist();
		await this.savePromise;
	}

	/** エディタからの入力 */
	setSource(text: string) {
		if (text === this.source) return;
		this.source = text;
		const file = this.activeFile;
		if (!file || file.kind !== 'text') return;
		if (file.content === text) return;

		this.saveStatus = 'dirty';
		if (this.saveTimer) clearTimeout(this.saveTimer);
		this.saveTimer = setTimeout(() => {
			this.saveTimer = null;
			this.commitSource();
			this.savePromise = this.persist();
		}, SAVE_DEBOUNCE_MS);
	}

	/**
	 * 複数のテキストファイルの内容をまとめて書き換えて保存する（プロジェクト内の置換）。
	 * 開いているファイルが含まれていれば、エディタの内容も更新する。
	 */
	async replaceInFiles(edits: { scope: FileScope; path: string; content: string }[]): Promise<void> {
		const p = this.project;
		if (!p || edits.length === 0) return;
		this.commitSource();
		const now = Date.now();
		const apply = (scope: FileScope, list: ProjectFile[]) =>
			list.map((f) => {
				const edit = edits.find((e) => e.scope === scope && e.path === f.path);
				return edit && f.kind === 'text' && f.content !== edit.content ? { ...f, content: edit.content, updatedAt: now } : f;
			});
		const current = this.project!;
		const files = apply('files', current.files);
		const preloadFiles = apply('preload', current.preloadFiles ?? []);
		this.project = { ...current, files, preloadFiles };
		if (files.some((f, i) => f !== current.files[i])) this.bumpGeneration();

		const activeEdit = edits.find((e) => e.scope === this.active.scope && e.path === this.active.path);
		if (activeEdit) {
			this.source = activeEdit.content;
			if (this.mode === 'slide' && this.slideView === 'cards') this.rebuildDeck();
		}
		await this.saveNow();
	}

	/** 構造変更（ファイル追加・削除など）を即保存する */
	private async saveNow(): Promise<void> {
		if (this.saveTimer) {
			clearTimeout(this.saveTimer);
			this.saveTimer = null;
		}
		this.savePromise = this.persist();
		await this.savePromise;
	}

	/* ---------------------------------------------------------------- */
	/* ファイル操作                                                      */
	/* ---------------------------------------------------------------- */

	private openInternal(ref: FileRef) {
		const file = this.find(ref);
		this.active = { ...ref };
		this.source = file?.kind === 'text' ? file.content : '';
		// 開くファイルが変わったら必ずデッキを作り直す（別ファイルの内容で上書きしないため）
		this.rebuildDeck();
	}

	open(ref: FileRef) {
		if (ref.scope === this.active.scope && ref.path === this.active.path) return;
		if (!this.find(ref)) return;
		this.commitSource();
		if (this.saveTimer) {
			clearTimeout(this.saveTimer);
			this.saveTimer = null;
			this.savePromise = this.persist();
		}
		this.openInternal(ref);
	}

	/** 開いているファイルが消えた場合はエントリファイルに戻る */
	private ensureActiveExists() {
		if (this.activeFile) return;
		this.openInternal({ scope: 'files', path: this.entryFile });
	}

	async createFile(scope: FileScope, path: string, content = ''): Promise<void> {
		const p = this.project;
		if (!p || this.exists(scope, path)) return;
		this.commitSource();
		const file: ProjectFile = { path, kind: 'text', content, updatedAt: Date.now() };
		if (scope === 'preload') {
			this.project = { ...p, preloadFiles: [...(p.preloadFiles ?? []), file] };
		} else {
			this.project = { ...p, files: [...p.files, file] };
			this.bumpGeneration();
		}
		await this.saveNow();
		this.openInternal({ scope, path });
	}

	/** ファイルを追加・上書きし、最初のファイルを開く */
	async addFiles(scope: FileScope, files: ProjectFile[]): Promise<void> {
		const p = this.project;
		if (!p || files.length === 0) return;
		this.commitSource();

		const merged = new Map(this.list(scope).map((f) => [f.path, f]));
		for (const f of files) merged.set(f.path, f);
		const nextList = [...merged.values()];

		if (scope === 'preload') {
			this.project = { ...this.project!, preloadFiles: nextList };
		} else {
			this.project = { ...this.project!, files: nextList };
			this.bumpGeneration();
		}
		await this.saveNow();

		const first = files[0];
		if (this.active.scope === scope && this.active.path === first.path) {
			// 開いているファイルが上書きされた場合は内容を読み直す
			this.openInternal({ scope, path: first.path });
		} else {
			this.openInternal({ scope, path: first.path });
		}
	}

	async deleteFile(ref: FileRef): Promise<void> {
		const p = this.project;
		if (!p) return;
		if (ref.scope === 'files' && ref.path === p.entryFile) return;
		this.commitSource();

		if (ref.scope === 'preload') {
			this.project = { ...p, preloadFiles: (p.preloadFiles ?? []).filter((f) => f.path !== ref.path) };
		} else {
			this.project = { ...this.project!, files: this.project!.files.filter((f) => f.path !== ref.path) };
			this.bumpGeneration();
		}
		await this.saveNow();
		this.ensureActiveExists();
	}

	async renameFile(ref: FileRef, nextPath: string): Promise<void> {
		const p = this.project;
		if (!p || ref.path === nextPath || this.exists(ref.scope, nextPath)) return;
		this.commitSource();

		const rename = (f: ProjectFile): ProjectFile =>
			f.path === ref.path ? { ...f, path: nextPath, updatedAt: Date.now() } : f;

		if (ref.scope === 'preload') {
			this.project = { ...p, preloadFiles: (p.preloadFiles ?? []).map(rename) };
		} else {
			const cur = this.project!;
			this.project = {
				...cur,
				files: cur.files.map(rename),
				entryFile: cur.entryFile === ref.path ? nextPath : cur.entryFile
			};
			this.bumpGeneration();
		}
		if (this.active.scope === ref.scope && this.active.path === ref.path) {
			this.active = { scope: ref.scope, path: nextPath };
		}
		await this.saveNow();
	}

	async setEntry(path: string): Promise<void> {
		const p = this.project;
		const file = p?.files.find((f) => f.path === path);
		if (!p || !file || file.kind !== 'text') return;
		this.commitSource();
		this.project = { ...this.project!, entryFile: path };
		await this.saveNow();
	}

	/** 開いているテキストファイルの内容を差し替える（外部ファイルからの読み込み） */
	replaceActiveContent(text: string) {
		this.setSource(text);
		this.rebuildDeck();
	}

	/* ---------------------------------------------------------------- */
	/* プロジェクト設定                                                  */
	/* ---------------------------------------------------------------- */

	async rename(name: string): Promise<void> {
		const p = this.project;
		const trimmed = name.trim();
		if (!p || !trimmed || trimmed === p.name) return;
		this.commitSource();
		this.project = { ...this.project!, name: trimmed };
		await this.saveNow();
	}

	async setMode(mode: EditorMode): Promise<void> {
		const p = this.project;
		if (!p || this.mode === mode) return;
		this.commitSource();
		this.project = { ...this.project!, mode };
		if (mode === 'slide') {
			this.slideView = 'cards';
			this.rebuildDeck();
		}
		await this.saveNow();
	}

	async setSlideAspect(aspect: SlideAspect): Promise<void> {
		const p = this.project;
		if (!p || this.slideAspect === aspect) return;
		this.commitSource();
		this.project = { ...this.project!, slideAspect: aspect };
		await this.saveNow();
	}

	async setPublished(result: PublishArtifactResult | undefined): Promise<void> {
		if (!this.project) return;
		this.commitSource();
		this.project = { ...this.project, publishedArtifact: result };
		await this.saveNow();
	}

	/* ---------------------------------------------------------------- */
	/* スライドデッキ                                                    */
	/* ---------------------------------------------------------------- */

	rebuildDeck() {
		const file = this.activeFile;
		if (!file || file.kind !== 'text') {
			this.deck = emptyDeck();
			this.selectedCardId = '';
			return;
		}
		const parsed = parseSlides(this.source);
		this.deck = parsed;
		if (!parsed.cards.some((c) => c.id === this.selectedCardId)) {
			const first = parsed.cards.find((c) => c.kind === 'slide') ?? parsed.cards[0];
			this.selectedCardId = first?.id ?? '';
		}
	}

	setSlideView(view: 'cards' | 'code') {
		if (this.slideView === view) return;
		if (view === 'cards') this.rebuildDeck();
		this.slideView = view;
	}

	private commitDeck(next: ParsedDeck, structural: boolean) {
		const deck = structural ? normalizeDeck(next) : next;
		this.deck = deck;
		this.setSource(serializeSlides(deck));
	}

	updateCard(cardId: string, content: string) {
		const cards = this.deck.cards.map((c) => (c.id === cardId ? { ...c, content } : c));
		this.commitDeck({ ...this.deck, cards }, false);
	}

	/** スライド（raw を除く）としての通し番号（0 始まり）。スライドでなければ -1 */
	slideIndexOf(cardId: string): number {
		return this.deck.cards.filter((c) => c.kind === 'slide').findIndex((c) => c.id === cardId);
	}

	moveCard(index: number, target: number) {
		const cards = [...this.deck.cards];
		if (target < 0 || target >= cards.length || index === target) return;
		// 先頭の共通設定（raw）より前には移動させない
		if (cards[0]?.kind === 'raw' && target === 0) return;
		const [moving] = cards.splice(index, 1);
		cards.splice(target, 0, moving);
		this.commitDeck({ ...this.deck, cards }, true);
	}

	addSlideAfter(index: number): string {
		const slideCount = this.deck.cards.filter((c) => c.kind === 'slide').length;
		const card = createEmptySlideCard(this.deck.dialect, slideCount + 1, this.deck.cards.length === 0);
		const cards = [...this.deck.cards];
		cards.splice(index + 1, 0, card);
		this.commitDeck({ ...this.deck, cards }, true);
		this.selectedCardId = card.id;
		return card.id;
	}

	deleteCard(index: number) {
		const cards = [...this.deck.cards];
		const target = cards[index];
		if (!target) return;
		if (target.kind === 'slide' && cards.filter((c) => c.kind === 'slide').length <= 1) return;
		cards.splice(index, 1);
		this.commitDeck({ ...this.deck, cards }, true);
		if (this.selectedCardId === target.id) {
			const fallback = cards[Math.min(index, cards.length - 1)];
			this.selectedCardId = fallback?.id ?? '';
		}
	}
}
