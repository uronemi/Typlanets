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
 * アプリの設定として localStorage に保存する。
 */
class Preferences {
	defaultFonts = $state<DefaultFonts>({ ...INITIAL_DEFAULT_FONTS });
	loaded = $state(false);

	async load(): Promise<void> {
		this.defaultFonts = readLocal();
		this.loaded = true;
	}

	/** 不正なフォント名なら例外を投げる */
	async setDefaultFonts(next: DefaultFonts): Promise<void> {
		const normalized = validateDefaultFonts(next);
		this.defaultFonts = normalized;
		writeLocal(normalized);
	}
}

export const preferences = new Preferences();
