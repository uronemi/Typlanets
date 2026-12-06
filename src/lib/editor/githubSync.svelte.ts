import {
	effectiveAutoPush,
	fetchLink,
	patchLink,
	pushProject,
	type AutoPushMode,
	type GitHubLinkInfo,
	type PushConflictInfo,
	type SyncStatus
} from '#lib/client/github.ts';
import { session } from '#lib/client/session.svelte.ts';
import type { ProjectSession } from './projectSession.svelte';

const DIRTY_NOTIFY_DELAY_MS = 1000;

/**
 * エディタで開いているプロジェクトの GitHub 同期状態。
 * 「未 Push の変更があるか」は ProjectSession.changeGeneration と、
 * 最後に Push に成功した時点の世代を比べて判定する（Push 中の編集を取りこぼさない）。
 */
export class GitHubSync {
	link = $state<GitHubLinkInfo | null>(null);
	pushing = $state(false);
	updatingSettings = $state(false);
	conflict = $state<PushConflictInfo | null>(null);
	error = $state('');
	commitMessage = $state('');

	/** 最後に Push した時点の変更世代 */
	private pushedGeneration = $state(0);
	/** サーバ側で dirty として記録済みか（前回セッションの未 Push 変更を含む） */
	private serverDirty = $state(false);
	private dirtyTimer: ReturnType<typeof setTimeout> | null = null;

	constructor(private readonly project: ProjectSession) {}

	get hasLocalChanges(): boolean {
		if (!this.link) return false;
		return this.serverDirty || this.project.changeGeneration > this.pushedGeneration;
	}

	get autoPush(): boolean {
		return effectiveAutoPush(this.link, session.state.defaultAutoPush);
	}

	get displayStatus(): SyncStatus | null {
		if (!this.link) return null;
		if (this.pushing) return 'syncing';
		if (this.conflict) return 'conflict';
		if (this.error) return 'error';
		if (this.hasLocalChanges) return 'dirty';
		return this.link.syncStatus === 'dirty' ? 'synced' : this.link.syncStatus;
	}

	async load(resourceId: string): Promise<void> {
		this.pushedGeneration = this.project.changeGeneration;
		if (!session.state.authenticated) {
			this.link = null;
			return;
		}
		const link = await fetchLink(resourceId);
		this.link = link;
		this.serverDirty = link?.syncStatus === 'dirty';
		if (link?.syncStatus === 'error' && link.lastErrorMessage) {
			this.error = link.lastErrorMessage;
		}
	}

	setLink(link: GitHubLinkInfo | null) {
		this.link = link;
		this.conflict = null;
		this.error = '';
		if (link) {
			// 新しく紐づけた直後は、現在の内容をまだ Push していない状態として扱う
			this.serverDirty = link.syncStatus !== 'synced' || !link.lastCommitSha;
		}
	}

	/** Push 対象ファイルが変わったときに呼ぶ。サーバへ dirty を記録する（間引きあり） */
	notifyChange() {
		if (!this.link) return;
		this.error = '';
		if (this.serverDirty || this.dirtyTimer) return;
		this.dirtyTimer = setTimeout(async () => {
			this.dirtyTimer = null;
			const link = this.link;
			if (!link || this.pushing || this.serverDirty) return;
			try {
				this.link = await patchLink(link.resourceId, { markDirty: true });
				this.serverDirty = true;
			} catch {
				// オフライン等。次回の編集・Push 時に整合する
			}
		}, DIRTY_NOTIFY_DELAY_MS);
	}

	async setAutoPushMode(mode: AutoPushMode): Promise<void> {
		const prev = this.link;
		if (!prev || this.updatingSettings) return;
		this.updatingSettings = true;
		this.link = { ...prev, autoPushMode: mode };
		try {
			this.link = await patchLink(prev.resourceId, { autoPushMode: mode });
		} catch (err) {
			this.link = prev;
			throw err;
		} finally {
			this.updatingSettings = false;
		}
	}

	/** Push を実行する。成功（差分なしを含む）なら true */
	async push(options: { force?: boolean } = {}): Promise<{ ok: boolean; noChanges?: boolean; commitUrl?: string | null }> {
		const p = this.project.project;
		if (!p || !this.link || this.pushing) return { ok: false };

		if (this.dirtyTimer) {
			clearTimeout(this.dirtyTimer);
			this.dirtyTimer = null;
		}

		this.pushing = true;
		this.error = '';
		try {
			await this.project.flush();
			const snapshot = this.project.project!;
			const generationAtStart = this.project.changeGeneration;

			const outcome = await pushProject(snapshot, {
				force: options.force,
				commitMessage: this.commitMessage
			});

			if (outcome.kind === 'conflict') {
				this.conflict = outcome.conflict;
				this.link = outcome.link ?? { ...this.link!, syncStatus: 'conflict' };
				return { ok: false };
			}
			if (outcome.kind === 'error') {
				this.error = outcome.message;
				if (!outcome.busy && this.link) {
					this.link = { ...this.link, syncStatus: 'error', lastErrorMessage: outcome.message };
				}
				return { ok: false };
			}

			this.conflict = null;
			this.commitMessage = '';
			this.pushedGeneration = generationAtStart;
			// Push 中に編集されていなければ、サーバ側の dirty も解消済み
			this.serverDirty = this.project.changeGeneration > generationAtStart;
			this.link = outcome.link ?? { ...this.link!, syncStatus: 'synced', lastErrorMessage: null };
			return { ok: true, noChanges: outcome.kind === 'no_changes', commitUrl: outcome.commitUrl };
		} finally {
			this.pushing = false;
		}
	}

	dismissConflict() {
		this.conflict = null;
	}
}
