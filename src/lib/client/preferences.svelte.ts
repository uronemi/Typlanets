import { session } from './session.svelte';

const LOCAL_KEY = 'typlanets-default-font';

function readLocal(): string | null {
	try {
		return localStorage.getItem(LOCAL_KEY);
	} catch {
		return null;
	}
}

function writeLocal(value: string | null) {
	try {
		if (value) localStorage.setItem(LOCAL_KEY, value);
		else localStorage.removeItem(LOCAL_KEY);
	} catch {
		// 保存できない環境では無視
	}
}

/**
 * 新規プロジェクトの既定フォント。
 * 未ログイン時はこのブラウザ（localStorage）に、ログイン時はアカウント（サーバ）にも保存する。
 */
class Preferences {
	defaultFontFamily = $state<string | null>(null);
	loaded = $state(false);

	async load(): Promise<void> {
		this.defaultFontFamily = readLocal();
		await session.load();
		if (session.state.authenticated) {
			try {
				const res = await fetch('/api/user/settings');
				if (res.ok) {
					const data = (await res.json()) as { defaultFontFamily?: string | null };
					this.defaultFontFamily = data.defaultFontFamily ?? this.defaultFontFamily;
					writeLocal(this.defaultFontFamily);
				}
			} catch {
				// ローカルの値で続行
			}
		}
		this.loaded = true;
	}

	async setDefaultFontFamily(value: string | null): Promise<void> {
		const normalized = value?.trim() || null;
		if (normalized && /["\\\r\n\0]/.test(normalized)) {
			throw new Error('フォント名にダブルクォート・バックスラッシュ・改行は使えません。');
		}
		if (session.state.authenticated) {
			const res = await fetch('/api/user/settings', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ defaultFontFamily: normalized })
			});
			const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
			if (!res.ok || data.ok === false) throw new Error(data.error || `HTTP ${res.status}`);
		}
		this.defaultFontFamily = normalized;
		writeLocal(normalized);
	}
}

export const preferences = new Preferences();
