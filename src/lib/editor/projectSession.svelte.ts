import { t } from '#lib/ui/i18n.svelte.ts';
import { dialogs } from '#lib/ui/dialogs.svelte.ts';
import { projectRepo, withContent, type EditorMode, type Project, type ProjectFile } from '#lib/storage/index.ts';
import type { CompileInput } from '#lib/compiler.ts';
import {
	createEmptySlideCard,
	ensurePreambleCard,
	getCardName,
	setCardName,
	normalizeDeck,
	parseSlides,
	serializeSlides,
	slidePagePreset,
	type ParsedDeck,
	type SlideAspect
} from '#lib/slideParser.ts';
import { listGlobalPreloadFiles } from '#lib/preloadFiles.ts';
import { collectLabels, type CompletionData } from './completion';
import { ancestorDirs, dirname, isInside, reparent } from '#lib/paths.ts';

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

	/** 明示的に作ったフォルダ（空のフォルダを含む） */
	private explicitFolders(scope: FileScope): string[] {
		if (!this.project) return [];
		return (scope === 'preload' ? this.project.preloadFolders : this.project.folders) ?? [];
	}

	/** フォルダの一覧（明示的に作ったものと、ファイルのパスから分かるもの） */
	folders(scope: FileScope): string[] {
		const set = new Set<string>();
		for (const dir of this.explicitFolders(scope)) {
			set.add(dir);
			for (const a of ancestorDirs(dir)) set.add(a);
		}
		for (const f of this.list(scope)) for (const a of ancestorDirs(f.path)) set.add(a);
		return [...set];
	}

	folderExists(scope: FileScope, path: string): boolean {
		return this.folders(scope).includes(path);
	}

	/** files / folders を scope に応じて差し替えたプロジェクト */
	private withScope(p: Project, scope: FileScope, files: ProjectFile[], folders: string[]): Project {
		return scope === 'preload'
			? { ...p, preloadFiles: files, preloadFolders: folders }
			: { ...p, files, folders };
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

	/** 内容を持たないバイナリに、ディスクから内容を読み込んで返す */
	async withContent(file: ProjectFile): Promise<ProjectFile> {
		return this.project ? withContent(this.project, file) : file;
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
			root: this.project?.root ?? '',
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

	/** 同期で保存内容が差し替わったあとに読み直す。開いていたファイルが残っていればそのまま開く */
	async reload(): Promise<void> {
		const id = this.project?.id;
		if (!id) return;
		const loaded = await projectRepo.getProject(id);
		if (!loaded) {
			this.project = null;
			this.notFound = true;
			return;
		}
		const previous = { ...this.active };
		this.project = loaded;
		const keep = this.find(previous);
		this.openInternal(keep ? previous : { scope: 'files', path: loaded.entryFile });
		this.saveStatus = 'saved';
	}

	/**
	 * ディスク上の変更（外部エディタ・git など）を取り込む。
	 * 自分の保存による変化は内容が同じなので何も起きない。編集中のファイルが外部でも変わった場合は確認する。
	 */
	async applyExternalChanges(): Promise<void> {
		const id = this.project?.id;
		if (!id || this.syncingExternal) return;
		this.syncingExternal = true;
		try {
			await this.settle();
			const fresh = await projectRepo.getProject(id);
			const current = this.project;
			if (!fresh || !current) return;

			const typing = this.saveTimer !== null || this.saveStatus === 'dirty';
			const isEditing = (path: string) =>
				this.active.scope === 'files' && this.active.path === path && (typing || this.activeFile?.kind === 'text' && this.activeFile.content !== this.source);
			// 差し替えの前に、開いているファイルを編集中かどうかを決めておく（差し替え後は内容が食い違って見える）
			const activeEditing = isEditing(this.active.path);
			const local = new Map(current.files.map((f) => [f.path, f]));
			const conflicts: ProjectFile[] = [];
			let changed = false;
			const files: ProjectFile[] = [];

			for (const f of fresh.files) {
				const mine = local.get(f.path);
				if (!mine) {
					files.push(f);
					changed = true;
				} else if (f.kind === 'text' && mine.kind === 'text') {
					if (f.content === mine.content) {
						files.push(mine);
					} else if (isEditing(f.path)) {
						files.push(mine);
						conflicts.push(f);
					} else {
						files.push(f);
						changed = true;
					}
				} else if (f.kind === 'binary' && mine.kind === 'binary') {
					// 内容を持つもの（追加直後）はそのまま。ディスクから読んだだけのものはメタ情報を更新する
					if (mine.content || (mine.size === f.size && mine.updatedAt === f.updatedAt)) {
						files.push(mine);
					} else {
						files.push(f);
						changed = true;
					}
				} else {
					files.push(f);
					changed = true;
				}
			}
			if (files.length !== current.files.length || fresh.files.some((f) => !local.has(f.path))) changed = true;
			const sameFolders =
				fresh.folders?.length === current.folders?.length && (fresh.folders ?? []).every((d) => current.folders?.includes(d));

			if (changed || !sameFolders) {
				const entryFile = files.some((f) => f.path === current.entryFile) ? current.entryFile : fresh.entryFile;
				this.project = { ...current, files, folders: fresh.folders, entryFile };
				const active = this.activeFile;
				if (!active) {
					this.openInternal({ scope: 'files', path: entryFile });
				} else if (active.kind === 'text' && active.content !== this.source && !activeEditing) {
					this.source = active.content;
					this.rebuildDeck();
				}
				this.bumpGeneration();
			}

			for (const f of conflicts) {
				if (f.kind !== 'text') continue;
				const reload = await dialogs.confirm({
					title: t`「${f.path}」が外部で変更されました`,
					message: t('外部の内容を読み込みますか？ 読み込まない場合は、今の編集内容を保存したときに外部の変更を上書きします。'),
					confirmLabel: t('外部の内容を読み込む')
				});
				if (reload && this.project) {
					this.project = { ...this.project, files: this.project.files.map((x) => (x.path === f.path ? f : x)) };
					if (this.active.path === f.path) {
						this.source = f.content;
						this.rebuildDeck();
					}
					this.bumpGeneration();
				}
			}
		} finally {
			this.syncingExternal = false;
		}
	}

	private syncingExternal = false;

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

	/** 実行中の保存が終わるまで待つ（追加したファイルがディスクに書かれてからコンパイルするため） */
	async settle(): Promise<void> {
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
	async addFiles(scope: FileScope, files: ProjectFile[], open = true): Promise<void> {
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
		if (!open) return;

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

		// 最後のファイルを消してもフォルダは残す
		const parent = dirname(ref.path);
		const folders = this.explicitFolders(ref.scope);
		this.project = this.withScope(
			p,
			ref.scope,
			this.list(ref.scope).filter((f) => f.path !== ref.path),
			parent && !folders.includes(parent) ? [...folders, parent] : folders
		);
		if (ref.scope === 'files') this.bumpGeneration();
		await this.saveNow();
		this.ensureActiveExists();
	}

	/** フォルダを作る（親フォルダも含めて表示される） */
	async createFolder(scope: FileScope, path: string): Promise<void> {
		const p = this.project;
		if (!p || this.exists(scope, path) || this.folderExists(scope, path)) return;
		this.commitSource();
		this.project = this.withScope(p, scope, this.list(scope), [...this.explicitFolders(scope), path]);
		await this.saveNow();
	}

	/** フォルダの名前を変える（配下のファイル・フォルダ、起点ファイル、開いているファイルも追従する） */
	async renameFolder(scope: FileScope, from: string, to: string): Promise<void> {
		const p = this.project;
		if (!p || from === to || isInside(to, from)) return;
		if (this.exists(scope, to) || this.folderExists(scope, to)) {
			throw new Error(t('同じ名前のファイルまたはフォルダがすでにあります。'));
		}
		this.commitSource();
		const now = Date.now();
		const files = this.list(scope).map((f) =>
			isInside(f.path, from) ? { ...f, path: reparent(f.path, from, to), updatedAt: now } : f
		);
		const folders = this.explicitFolders(scope).map((d) => reparent(d, from, to));
		if (!folders.includes(to)) folders.push(to);
		let next = this.withScope(p, scope, files, folders);
		if (scope === 'files') {
			next = { ...next, entryFile: reparent(next.entryFile, from, to) };
			this.bumpGeneration();
		}
		this.project = next;
		if (this.active.scope === scope && isInside(this.active.path, from)) {
			this.active = { scope, path: reparent(this.active.path, from, to) };
		}
		await this.saveNow();
	}

	/** フォルダを中身ごと削除する。起点ファイルを含むフォルダは削除できない */
	async deleteFolder(scope: FileScope, path: string): Promise<void> {
		const p = this.project;
		if (!p) return;
		if (scope === 'files' && isInside(p.entryFile, path)) {
			throw new Error(t('コンパイルの起点ファイルが含まれているため、削除できません。'));
		}
		this.commitSource();
		const files = this.list(scope).filter((f) => !isInside(f.path, path));
		const parent = dirname(path);
		const folders = this.explicitFolders(scope).filter((d) => !isInside(d, path));
		if (parent && !folders.includes(parent)) folders.push(parent);
		const removedFiles = files.length !== this.list(scope).length;
		this.project = this.withScope(p, scope, files, folders);
		if (scope === 'files' && removedFiles) this.bumpGeneration();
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
		const parsed = ensurePreambleCard(parseSlides(this.source));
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
		const deck = ensurePreambleCard(structural ? normalizeDeck(next) : next);
		this.deck = deck;
		this.setSource(serializeSlides(deck));
	}

	updateCard(cardId: string, content: string) {
		let cards = this.deck.cards.map((c) => (c.id === cardId ? { ...c, content } : c));
		// 空だった共通設定に書き始めたとき、次のカードと同じ行に連結されないよう区切りを補う
		const prev = this.deck.cards[0];
		if (prev?.id === cardId && prev.kind === 'raw' && prev.content === '' && content !== '' && cards[1]) {
			if (!cards[1].leadingDelimiter.includes('\n')) {
				cards = cards.map((c, i) => (i === 1 ? { ...c, leadingDelimiter: '\n\n' + c.leadingDelimiter } : c));
			}
		}
		this.commitDeck({ ...this.deck, cards }, false);
	}

	/** ユーザーが付けたスライド名（なければ null） */
	cardName(cardId: string): string | null {
		const c = this.deck.cards.find((x) => x.id === cardId);
		return c ? getCardName(c, this.deck.dialect) : null;
	}

	/** スライドに名前を付ける（空文字で解除） */
	renameCard(cardId: string, name: string) {
		const cards = this.deck.cards.map((c) => (c.id === cardId ? setCardName(c, this.deck.dialect, name) : c));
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
		const card = createEmptySlideCard(this.deck.dialect, slideCount + 1, this.deck.cards.length === 0, {
			title: t`スライド ${slideCount + 1}`,
			body: t('ここに内容を入力')
		});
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
