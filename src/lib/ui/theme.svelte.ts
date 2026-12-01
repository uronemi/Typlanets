export type ThemePreference = 'system' | 'light' | 'dark';

const STORAGE_KEY = 'typlanets-theme';

function readPreference(): ThemePreference {
	if (typeof localStorage === 'undefined') return 'system';
	try {
		const v = localStorage.getItem(STORAGE_KEY);
		return v === 'light' || v === 'dark' ? v : 'system';
	} catch {
		return 'system';
	}
}

class ThemeStore {
	preference = $state<ThemePreference>('system');
	systemDark = $state(false);

	get resolved(): 'light' | 'dark' {
		if (this.preference === 'system') return this.systemDark ? 'dark' : 'light';
		return this.preference;
	}

	/** ブラウザで一度だけ呼ぶ */
	init() {
		this.preference = readPreference();
		const mq = window.matchMedia('(prefers-color-scheme: dark)');
		this.systemDark = mq.matches;
		mq.addEventListener('change', (e) => (this.systemDark = e.matches));
	}

	set(pref: ThemePreference) {
		this.preference = pref;
		try {
			if (pref === 'system') localStorage.removeItem(STORAGE_KEY);
			else localStorage.setItem(STORAGE_KEY, pref);
		} catch {
			// 保存できない環境でも、このタブ内では切り替える
		}
		if (pref === 'system') delete document.documentElement.dataset.theme;
		else document.documentElement.dataset.theme = pref;
	}

	toggle() {
		this.set(this.resolved === 'dark' ? 'light' : 'dark');
	}
}

export const theme = new ThemeStore();
