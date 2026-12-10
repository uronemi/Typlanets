import { en } from './i18n.en.ts';

export type Locale = 'ja' | 'en';

const STORAGE_KEY = 'typlanets-lang';

const dictionaries: Record<Locale, Record<string, string>> = { ja: {}, en };

function readLocale(): Locale {
	if (typeof localStorage === 'undefined') return 'ja';
	try {
		const v = localStorage.getItem(STORAGE_KEY);
		if (v === 'ja' || v === 'en') return v;
	} catch {
		// 読めない環境では既定を使う
	}
	return typeof navigator !== 'undefined' && navigator.language?.toLowerCase().startsWith('ja') ? 'ja' : 'en';
}

class I18n {
	locale = $state<Locale>('ja');

	/** ブラウザで一度だけ呼ぶ */
	init() {
		this.apply(readLocale());
	}

	set(locale: Locale) {
		this.apply(locale);
		try {
			localStorage.setItem(STORAGE_KEY, locale);
		} catch {
			// 保存できなくても、このタブ内では切り替える
		}
	}

	toggle() {
		this.set(this.locale === 'ja' ? 'en' : 'ja');
	}

	private apply(locale: Locale) {
		this.locale = locale;
		if (typeof document !== 'undefined') document.documentElement.lang = locale;
	}
}

export const i18n = new I18n();

/** 日付の書式に使う言語タグ */
export function dateLocale(): string {
	return i18n.locale === 'ja' ? 'ja-JP' : 'en-US';
}

/**
 * 翻訳する。
 * - `t('原文')` / `t('原文 {n}', { n })`: `{name}` を params で置き換える
 * - `` t`原文 ${x}` ``: 埋め込みは位置に応じて `{0}` `{1}` … として辞書を引く
 * locale を読むので、テンプレート内ではリアクティブに更新される
 */
export function t(ja: string | TemplateStringsArray, ...rest: unknown[]): string {
	const dict = dictionaries[i18n.locale];
	if (typeof ja !== 'string') {
		const key = ja.reduce((acc, part, i) => acc + (i > 0 ? `{${i - 1}}` : '') + part, '');
		let text = dict[key] ?? key;
		rest.forEach((v, i) => (text = text.replaceAll(`{${i}}`, String(v))));
		return text;
	}
	let text = dict[ja] ?? ja;
	const params = rest[0] as Record<string, string | number> | undefined;
	if (params) for (const [k, v] of Object.entries(params)) text = text.replaceAll(`{${k}}`, String(v));
	return text;
}
