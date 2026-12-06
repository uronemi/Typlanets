import { t } from '#lib/ui/i18n.svelte.ts';
/**
 * サインイン中の端末間同期（プロジェクト・共通テンプレート・一覧のフォルダ）。
 * 項目ごとに編集時刻（stamp）を比べ、食い違えば新しい方で上書きする（sync/plan.ts）。
 * 未サインインのときは何も通信しない。
 */
import { session } from './session.svelte';
import { projectFolders } from './projectFolders.svelte';
import { dialogs } from '#lib/ui/dialogs.svelte.ts';
import { indexedDbRepo, projectStamp } from '#lib/storage/indexedDbRepo.ts';
import { deleteSyncedPreloadFile, listGlobalPreloadFiles, putSyncedPreloadFile } from '#lib/preloadFiles.ts';
import { clearDeletion, onLocalChange, readDeletions } from '#lib/sync/changes.ts';
import { planSync, type LocalItem, type RemoteItem, type SyncAction, type SyncedItem } from '#lib/sync/plan.ts';
import { FOLDERS_KEY, parseSyncKey, projectKey, templateKey } from '#lib/sync/keys.ts';
import {
	decodeFolders,
	decodeProject,
	decodeTemplate,
	encodeFolders,
	encodeProject,
	encodeTemplate
} from '#lib/sync/codec.ts';

const STATE_PREFIX = 'typlanets-sync:';
/** 項目を最後に同期したアカウント。別のアカウントのデータはアップロードしない */
const OWNERS_KEY = 'typlanets-sync-owners';
const CHANGE_DELAY_MS = 5000;
const openLock = (key: string) => `typlanets-open:${key}`;

interface UserState {
	/** undefined はまだ確認していない */
	enabled?: boolean;
	lastSyncedAt?: number;
	items: Record<string, SyncedItem>;
}

export interface SyncOptions {
	/** 初回の確認ダイアログを出してよいか */
	prompt?: boolean;
	/** 開いていても差し替えてよいプロジェクト ID（呼び出し側はあとで外せる） */
	allow?: string;
}

function readJson<T>(key: string, fallback: T): T {
	try {
		return (JSON.parse(localStorage.getItem(key) ?? 'null') as T | null) ?? fallback;
	} catch {
		return fallback;
	}
}

function writeJson(key: string, value: unknown) {
	try {
		localStorage.setItem(key, JSON.stringify(value));
	} catch {
		// 保存できない環境では無視
	}
}

function readState(userId: string): UserState {
	const saved = readJson<Partial<UserState>>(STATE_PREFIX + userId, {});
	return { ...saved, items: saved.items ?? {} };
}

function setOwner(key: string, userId: string) {
	writeJson(OWNERS_KEY, { ...readJson<Record<string, string>>(OWNERS_KEY, {}), [key]: userId });
}

/** この端末にある項目の編集時刻 */
async function localStamps(): Promise<Map<string, number>> {
	const out = new Map<string, number>();
	for (const p of await indexedDbRepo.listStamps()) out.set(projectKey(p.id), p.stamp);
	for (const f of await listGlobalPreloadFiles()) out.set(templateKey(f.path), f.updatedAt);
	const folders = projectFolders.snapshot();
	if (folders.changedAt > 0 || folders.list.length > 0) out.set(FOLDERS_KEY, Math.max(folders.changedAt, 1));
	return out;
}

async function currentStamp(key: string): Promise<number | undefined> {
	const parsed = parseSyncKey(key);
	if (parsed?.kind === 'project') {
		const p = await indexedDbRepo.getProject(parsed.id);
		return p ? projectStamp(p) : undefined;
	}
	return (await localStamps()).get(key);
}

async function isOpen(key: string): Promise<boolean> {
	if (!navigator.locks) return false;
	const { held } = await navigator.locks.query();
	return Boolean(held?.some((l) => l.name === openLock(key)));
}

async function failure(res: Response): Promise<Error> {
	const body = (await res.json().catch(() => ({}))) as { error?: string };
	return new Error(body.error ?? t`同期できませんでした（HTTP ${res.status}）。`);
}

const itemUrl = (key: string, stamp?: number) =>
	`/api/sync/item?key=${encodeURIComponent(key)}${stamp ? `&stamp=${stamp}` : ''}`;

class Sync {
	running = $state(false);
	error = $state('');
	lastSyncedAt = $state<number | null>(null);
	/** この端末でのオン・オフ（現在のアカウント）。null はまだ確認していない */
	enabled = $state<boolean | null>(null);
	/** 同期でこの端末のデータが変わるたびに増える。一覧の読み直しに使う */
	dataVersion = $state(0);

	private queue: Promise<void> = Promise.resolve();
	private timer: ReturnType<typeof setTimeout> | null = null;
	private started = false;

	get active(): boolean {
		return session.state.authenticated && this.enabled === true;
	}

	/** 保存・タブの切り替え・オンライン復帰で同期するようにする（何度呼んでもよい） */
	start(): void {
		if (this.started) return;
		this.started = true;
		onLocalChange(() => this.schedule());
		document.addEventListener('visibilitychange', () => {
			if (document.visibilityState === 'visible') this.run();
			else if (this.timer) this.run();
		});
		window.addEventListener('online', async () => {
			await session.load(true);
			this.run();
		});
	}

	schedule(): void {
		if (this.timer) clearTimeout(this.timer);
		this.timer = setTimeout(() => this.run(), CHANGE_DELAY_MS);
	}

	/** 同期する。実行中なら終わってからもう一度行う。失敗は error に入り、例外にはしない */
	run(options: SyncOptions = {}): Promise<void> {
		if (this.timer) {
			clearTimeout(this.timer);
			this.timer = null;
		}
		this.queue = this.queue.then(async () => {
			try {
				await session.load();
				const userId = session.state.userId;
				if (!session.state.authenticated || !userId) return;
				const task = () => this.syncAll(userId, options);
				// 別のタブと同時に動かさない
				await (navigator.locks ? navigator.locks.request('typlanets-sync', task) : task());
			} catch (err) {
				this.error = err instanceof Error ? err.message : t('同期できませんでした。');
			} finally {
				this.running = false;
			}
		});
		return this.queue;
	}

	async setEnabled(value: boolean): Promise<void> {
		const userId = session.state.userId;
		if (!userId) return;
		writeJson(STATE_PREFIX + userId, { ...readState(userId), enabled: value });
		this.enabled = value;
		this.error = '';
		if (value) await this.run();
	}

	/** エディタで開いている間、他のタブも含めて同期がこのプロジェクトを差し替えないようにする。戻り値で解除 */
	hold(projectId: string): () => void {
		if (!navigator.locks) return () => {};
		let release = () => {};
		const acquire = () => {
			const held = new Promise<void>((resolve) => (release = resolve));
			navigator.locks.request(openLock(projectKey(projectId)), { mode: 'shared' }, () => held);
		};
		// ページを離れると戻る用のキャッシュ（bfcache）に残ることがあり、ロックを持ったままになるので手放す
		const onHide = () => release();
		const onShow = (e: PageTransitionEvent) => {
			if (e.persisted) acquire();
		};
		acquire();
		window.addEventListener('pagehide', onHide);
		window.addEventListener('pageshow', onShow);
		return () => {
			release();
			window.removeEventListener('pagehide', onHide);
			window.removeEventListener('pageshow', onShow);
		};
	}

	private async syncAll(userId: string, options: SyncOptions): Promise<void> {
		const state = readState(userId);
		this.enabled = state.enabled ?? null;
		this.lastSyncedAt = state.lastSyncedAt ?? null;
		if (state.enabled === false) return;

		const owners = readJson<Record<string, string>>(OWNERS_KEY, {});
		const mine = (key: string) => !owners[key] || owners[key] === userId;
		const local = new Map<string, LocalItem>();
		for (const [key, stamp] of await localStamps()) if (mine(key)) local.set(key, { stamp, deleted: false });

		if (state.enabled === undefined) {
			if (local.size > 0) {
				if (!options.prompt) return;
				const projects = [...local.keys()].filter((k) => k.startsWith('project:')).length;
				const templates = [...local.keys()].filter((k) => k.startsWith('template:')).length;
				state.enabled = await dialogs.confirm({
					title: t('この端末のデータをアカウントに保存して同期しますか？'),
					message: t`プロジェクト ${projects} 件と共通テンプレート ${templates} 件をサーバーに保存し、他の端末でも使えるようにします。同じものを別々に編集した場合は、新しい方で上書きされます。\n\n同期のオン・オフは設定で変えられます。`,
					confirmLabel: t('同期する'),
					cancelLabel: t('同期しない')
				});
			} else {
				state.enabled = true;
			}
			this.enabled = state.enabled;
			writeJson(STATE_PREFIX + userId, state);
			if (!state.enabled) return;
		}

		this.running = true;
		// 削除の記録は、このアカウントとそろえたことのある項目にだけ適用する
		for (const [key, deletedAt] of Object.entries(readDeletions())) {
			if (state.items[key] && !local.has(key)) local.set(key, { stamp: deletedAt, deleted: true });
		}

		const res = await fetch('/api/sync');
		if (!res.ok) throw await failure(res);
		const remote = ((await res.json()) as { items: RemoteItem[] }).items.filter((r) => parseSyncKey(r.key));

		const errors: string[] = [];
		let changed = false;
		for (const action of planSync(local, remote, state.items)) {
			if (readState(userId).enabled === false) return; // 途中でオフにされた
			try {
				if (await this.apply(userId, state, action, options)) changed = true;
			} catch (err) {
				errors.push(err instanceof Error ? err.message : t('同期できませんでした。'));
			}
			writeJson(STATE_PREFIX + userId, { ...state, enabled: readState(userId).enabled });
		}
		if (changed) this.dataVersion += 1;
		if (errors.length === 0) {
			state.lastSyncedAt = Date.now();
			this.lastSyncedAt = state.lastSyncedAt;
			writeJson(STATE_PREFIX + userId, { ...state, enabled: readState(userId).enabled });
		}
		this.error = errors.length > 1 ? t`${errors[0]}（ほか ${errors.length - 1} 件）` : (errors[0] ?? '');
	}

	/** 1 項目を処理する。この端末のデータが変わったら true */
	private async apply(userId: string, state: UserState, action: SyncAction, options: SyncOptions): Promise<boolean> {
		const { key, local, remote } = action;
		const done = (l: number, r: number) => {
			state.items[key] = { l, r };
			setOwner(key, userId);
		};
		const forget = () => {
			delete state.items[key];
			clearDeletion(key);
		};
		// フォルダの一覧は、初めてそろえるときはどちらが新しくても両方を合わせる
		const merge = key === FOLDERS_KEY && !state.items[key] && remote && !remote.deleted && action.type === 'upload';
		switch (merge ? 'download' : action.type) {
			case 'mark':
				done(local!.stamp, remote!.stamp);
				return false;
			case 'forget':
				forget();
				return false;
			case 'upload':
				await this.upload(key, done);
				return false;
			case 'deleteRemote': {
				const response = await fetch(itemUrl(key, local!.stamp), { method: 'DELETE' });
				if (response.status === 409) return this.retryLater();
				if (!response.ok) throw await failure(response);
				forget();
				return false;
			}
			case 'download':
			case 'deleteLocal': {
				const parsed = parseSyncKey(key)!;
				const replaceable = async () =>
					!(parsed.kind === 'project' && parsed.id !== options.allow && (await isOpen(key)));
				if (!(await replaceable())) return false;
				const before = local && !local.deleted ? local.stamp : undefined;
				if (action.type === 'deleteLocal') {
					if ((await currentStamp(key)) !== before) return this.retryLater();
					if (parsed.kind === 'project') await indexedDbRepo.removeSyncedProject(parsed.id);
					else if (parsed.kind === 'template') await deleteSyncedPreloadFile(parsed.path);
					forget();
					return true;
				}
				const response = await fetch(itemUrl(key));
				if (!response.ok) throw await failure(response);
				const stamp = Number(response.headers.get('X-Sync-Stamp')) || remote!.stamp;
				const bytes = new Uint8Array(await response.arrayBuffer());
				// 取得している間にこの端末で編集されていたら、上書きせず次の回に比べ直す
				if ((await currentStamp(key)) !== before || !(await replaceable())) return this.retryLater();
				if (parsed.kind === 'project') {
					const project = decodeProject(bytes, parsed.id);
					await indexedDbRepo.putSyncedProject(project);
					done(projectStamp(project), stamp);
				} else if (parsed.kind === 'template') {
					const file = decodeTemplate(bytes, parsed.path);
					await putSyncedPreloadFile(file);
					done(file.updatedAt, stamp);
				} else {
					const incoming = decodeFolders(bytes);
					if (!state.items[key]) {
						// 初めてそろえるときは、両方のフォルダを残す
						const own = projectFolders.snapshot().list;
						const merged = [...new Set([...incoming, ...own])];
						const extra = merged.length > incoming.length;
						projectFolders.replace(merged, extra ? Math.max(Date.now(), stamp + 1) : stamp);
						if (extra) await this.upload(key, done);
						else done(stamp, stamp);
					} else {
						projectFolders.replace(incoming, stamp);
						done(stamp, stamp);
					}
				}
				clearDeletion(key);
				return true;
			}
		}
	}

	private async upload(key: string, done: (l: number, r: number) => void): Promise<void> {
		const parsed = parseSyncKey(key)!;
		let bytes: Uint8Array;
		let stamp: number;
		let name = t('共通テンプレート');
		if (parsed.kind === 'project') {
			const project = await indexedDbRepo.getProject(parsed.id);
			if (!project) return;
			name = `「${project.name}」`;
			stamp = projectStamp(project);
			bytes = encodeProject(project);
		} else if (parsed.kind === 'template') {
			const file = (await listGlobalPreloadFiles()).find((f) => f.path === parsed.path);
			if (!file) return;
			name = t`共通テンプレート「${file.path}」`;
			stamp = file.updatedAt;
			bytes = encodeTemplate(file);
		} else {
			const folders = projectFolders.snapshot();
			name = t('フォルダの一覧');
			stamp = Math.max(folders.changedAt, 1);
			bytes = encodeFolders(folders.list);
		}
		const res = await fetch(itemUrl(key, stamp), {
			method: 'PUT',
			headers: { 'Content-Type': 'application/octet-stream' },
			body: new Uint8Array(bytes)
		});
		if (res.status === 409) {
			this.retryLater();
			return;
		}
		if (!res.ok) throw new Error(`${name}: ${(await failure(res)).message}`);
		done(stamp, ((await res.json()) as { stamp: number }).stamp);
	}

	/** 途中で状況が変わった場合は、少し待ってから比べ直す */
	private retryLater(): false {
		this.schedule();
		return false;
	}
}

export const sync = new Sync();
