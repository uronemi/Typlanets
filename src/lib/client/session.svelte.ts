import { invalidateAll } from '$app/navigation';

export interface SessionState {
	authenticated: boolean;
	userId: string | null;
	username: string | null;
	/** GitHub トークンが有効に連携されているか */
	connected: boolean;
	githubUsername: string | null;
	avatarUrl: string | null;
	defaultAutoPush: boolean;
}

const EMPTY: SessionState = {
	authenticated: false,
	userId: null,
	username: null,
	connected: false,
	githubUsername: null,
	avatarUrl: null,
	defaultAutoPush: false
};

/** ログイン状態（/api/github/status の内容）をアプリ全体で共有する */
class SessionStore {
	state = $state<SessionState>({ ...EMPTY });
	loaded = $state(false);
	private pending: Promise<void> | null = null;

	get user() {
		return this.state.authenticated
			? { name: this.state.githubUsername ?? this.state.username ?? '', avatarUrl: this.state.avatarUrl }
			: null;
	}

	load(force = false): Promise<void> {
		if (this.loaded && !force) return Promise.resolve();
		if (this.pending && !force) return this.pending;
		this.pending = (async () => {
			try {
				const res = await fetch('/api/github/status');
				if (res.ok) {
					this.state = { ...EMPTY, ...((await res.json()) as Partial<SessionState>) };
				}
			} catch {
				// オフライン時などは未ログイン扱いで続行
			} finally {
				this.loaded = true;
				this.pending = null;
			}
		})();
		return this.pending;
	}

	/** サインイン URL（ログイン後に現在のページへ戻る） */
	loginUrl(returnTo?: string): string {
		const target = returnTo ?? (typeof location !== 'undefined' ? location.pathname + location.search : '/');
		return `/api/auth/github/login?return_to=${encodeURIComponent(target)}`;
	}

	async logout(): Promise<void> {
		await fetch('/api/auth/github/logout', { method: 'POST' });
		this.state = { ...EMPTY };
		await invalidateAll();
	}

	async disconnect(): Promise<void> {
		const res = await fetch('/api/auth/github/disconnect', { method: 'POST' });
		if (!res.ok) throw new Error(`HTTP ${res.status}`);
		this.state = { ...EMPTY };
		await invalidateAll();
	}

	setDefaultAutoPush(value: boolean) {
		this.state.defaultAutoPush = value;
	}
}

export const session = new SessionStore();
