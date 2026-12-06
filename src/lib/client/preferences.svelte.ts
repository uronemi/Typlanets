import { session } from './session.svelte';
import {
	INITIAL_DEFAULT_FONTS,
	parseDefaultFonts,
	validateDefaultFonts,
	type DefaultFonts
} from '#lib/fontCatalog.ts';

const LOCAL_KEY = 'typlanets-default-fonts';

function readLocal(): DefaultFonts {
	try {
		const raw = localStorage.getItem(LOCAL_KEY);
		return raw ? parseDefaultFonts(raw) : { ...INITIAL_DEFAULT_FONTS };
	} catch {
		return { ...INITIAL_DEFAULT_FONTS };
	}
}

function writeLocal(value: DefaultFonts) {
	try {
		localStorage.setItem(LOCAL_KEY, JSON.stringify(value));
	} catch {
		// 保存できない環境では無視
	}
}

/**
 * 新規プロジェクトの既定フォント（英文・和文・数式。null は「指定しない」）。
 * 未ログイン時はこのブラウザ（localStorage）に、ログイン時はアカウント（サーバ）にも保存する。
 */
class Preferences {
	defaultFonts = $state<DefaultFonts>({ ...INITIAL_DEFAULT_FONTS });
	loaded = $state(false);

	async load(): Promise<void> {
		this.defaultFonts = readLocal();
		await session.load();
		if (session.state.authenticated) {
			try {
				const res = await fetch('/api/user/settings');
				if (res.ok) {
					const data = (await res.json()) as { defaultFonts?: unknown };
					if (data.defaultFonts) {
						this.defaultFonts = parseDefaultFonts(data.defaultFonts);
						writeLocal(this.defaultFonts);
					}
				}
			} catch {
				// ローカルの値で続行
			}
		}
		this.loaded = true;
	}

	/** 不正なフォント名なら例外を投げる */
	async setDefaultFonts(next: DefaultFonts): Promise<void> {
		const normalized = validateDefaultFonts(next);
		if (session.state.authenticated) {
			const res = await fetch('/api/user/settings', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ defaultFonts: normalized })
			});
			const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
			if (!res.ok || data.ok === false) throw new Error(data.error || `HTTP ${res.status}`);
		}
		this.defaultFonts = normalized;
		writeLocal(normalized);
	}
}

export const preferences = new Preferences();
