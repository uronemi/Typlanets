import { t } from '#lib/ui/i18n.svelte.ts';
/**
 * プロジェクト内の検索・置換（純粋関数）。
 * 位置は 1 始まりの行・列（エディタの jumpTo と診断に合わせる）。
 */

export interface SearchOptions {
	caseSensitive: boolean;
	wholeWord: boolean;
	regex: boolean;
}

export interface SearchMatch {
	line: number;
	col: number;
	length: number;
	/** 表示用の行テキスト（長い行はマッチの前後だけ） */
	preview: string;
	/** preview 内でのマッチの開始位置と長さ */
	previewStart: number;
	previewLength: number;
}

export interface SearchFile<S extends string = string> {
	scope: S;
	path: string;
	content: string;
}

export interface FileMatches<S extends string = string> {
	scope: S;
	path: string;
	matches: SearchMatch[];
}

export interface SearchResult<S extends string = string> {
	files: FileMatches<S>[];
	total: number;
	truncated: boolean;
}

export const SEARCH_LIMIT = 500;
const PREVIEW_CONTEXT = 40;

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** 検索語から正規表現を作る。正規表現モードで構文が誤っていれば例外を投げる */
export function buildSearchRegExp(query: string, opts: SearchOptions): RegExp {
	let source = opts.regex ? query : escapeRegExp(query);
	if (opts.wholeWord) source = `(?<![\\p{L}\\p{N}_])(?:${source})(?![\\p{L}\\p{N}_])`;
	return new RegExp(source, `gmu${opts.caseSensitive ? '' : 'i'}`);
}

/** 正規表現の誤りを日本語のメッセージにする（正しければ null） */
export function validateQuery(query: string, opts: SearchOptions): string | null {
	if (!query) return null;
	try {
		buildSearchRegExp(query, opts);
		return null;
	} catch {
		return t('正規表現が正しくありません。');
	}
}

function lineStarts(text: string): number[] {
	const starts = [0];
	for (let i = 0; i < text.length; i += 1) if (text[i] === '\n') starts.push(i + 1);
	return starts;
}

/** index を含む行の番号（0 始まり）を二分探索で求める */
function lineIndexOf(starts: number[], index: number): number {
	let lo = 0;
	let hi = starts.length - 1;
	while (lo < hi) {
		const mid = (lo + hi + 1) >> 1;
		if (starts[mid] <= index) lo = mid;
		else hi = mid - 1;
	}
	return lo;
}

export function searchProject<S extends string>(
	files: SearchFile<S>[],
	query: string,
	opts: SearchOptions,
	limit = SEARCH_LIMIT
): SearchResult<S> {
	const result: SearchResult<S> = { files: [], total: 0, truncated: false };
	if (!query) return result;
	const re = buildSearchRegExp(query, opts);

	for (const file of files) {
		const matches: SearchMatch[] = [];
		const starts = lineStarts(file.content);
		re.lastIndex = 0;
		let m: RegExpExecArray | null;
		while ((m = re.exec(file.content)) !== null) {
			if (m[0].length === 0) {
				// 空文字にマッチする正規表現で止まらないようにする
				re.lastIndex += 1;
				continue;
			}
			if (result.total >= limit) {
				result.truncated = true;
				break;
			}
			const li = lineIndexOf(starts, m.index);
			const lineStart = starts[li];
			const lineEnd = li + 1 < starts.length ? starts[li + 1] - 1 : file.content.length;
			const lineText = file.content.slice(lineStart, lineEnd).replace(/\r$/, '');
			const col = m.index - lineStart;
			const length = Math.min(m[0].length, lineText.length - col);
			const from = Math.max(0, col - PREVIEW_CONTEXT);
			const to = Math.min(lineText.length, col + length + PREVIEW_CONTEXT);
			const prefix = from > 0 ? '…' : '';
			const raw = lineText.slice(from, to);
			// 先頭の空白は詰めて表示する
			const trimmed = raw.replace(/^\s+/, '');
			const cut = raw.length - trimmed.length;
			matches.push({
				line: li + 1,
				col: col + 1,
				length: m[0].length,
				preview: prefix + trimmed + (to < lineText.length ? '…' : ''),
				previewStart: prefix.length + Math.max(0, col - from - cut),
				previewLength: Math.max(0, length)
			});
			result.total += 1;
		}
		if (matches.length > 0) result.files.push({ scope: file.scope, path: file.path, matches });
		if (result.truncated) break;
	}
	return result;
}

/** 正規表現モードの置換文字列（$1, $&, $<name>, $$）を展開する */
function expandReplacement(replacement: string, match: string, groups: (string | undefined)[], named?: Record<string, string>): string {
	return replacement.replace(/\$(\$|&|\d{1,2}|<[^>]+>)/g, (token, key: string) => {
		if (key === '$') return '$';
		if (key === '&') return match;
		if (key.startsWith('<')) return named?.[key.slice(1, -1)] ?? '';
		const n = Number(key);
		return n >= 1 && n <= groups.length ? (groups[n - 1] ?? '') : token;
	});
}

/** content 中の一致をすべて置き換える */
export function replaceAllInText(
	content: string,
	query: string,
	opts: SearchOptions,
	replacement: string
): { content: string; count: number } {
	if (!query) return { content, count: 0 };
	const re = buildSearchRegExp(query, opts);
	let count = 0;
	const next = content.replace(re, (...args: unknown[]) => {
		const match = args[0] as string;
		if (match.length === 0) return match;
		count += 1;
		if (!opts.regex) return replacement;
		const last = args[args.length - 1];
		const named = typeof last === 'object' && last !== null ? (last as Record<string, string>) : undefined;
		const groupEnd = named ? args.length - 3 : args.length - 2;
		return expandReplacement(replacement, match, args.slice(1, groupEnd) as (string | undefined)[], named);
	});
	return { content: next, count };
}
