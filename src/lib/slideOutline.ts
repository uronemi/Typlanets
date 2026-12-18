import { t } from '#lib/ui/i18n.svelte.ts';

/** 発表者ビューのアウトライン 1 項目（ページ番号は 0 始まり、end を含む） */
export type OutlineItem = { title: string; start: number; end: number };

const perPage = (pageCount: number): OutlineItem[] =>
	Array.from({ length: pageCount }, (_, i) => ({ title: t`スライド ${i + 1}`, start: i, end: i }));

/**
 * カードの見出しと開始ページから、アウトラインを作る。
 * - 1 カードが複数ページにまたがる場合は、ページ範囲で表す。
 * - 先頭カードより前にページがある（表紙など）場合は「表紙」を補う。
 * - カードに分割されていない文書（カード 1 つ以下でページが複数）や、開始ページが不整合な場合は、ページ単位にする。
 */
export function buildOutline(titles: string[], starts: number[], pageCount: number): OutlineItem[] {
	if (pageCount <= 0) return [];
	const consistent =
		titles.length > 0 &&
		titles.length === starts.length &&
		starts.every((s, i) => Number.isInteger(s) && s >= 0 && s < pageCount && (i === 0 || s > starts[i - 1]));
	if (!consistent || (titles.length <= 1 && pageCount > 1)) return perPage(pageCount);

	const items: OutlineItem[] = [];
	if (starts[0] > 0) items.push({ title: t('表紙'), start: 0, end: starts[0] - 1 });
	titles.forEach((title, i) => {
		items.push({ title, start: starts[i], end: (i + 1 < starts.length ? starts[i + 1] : pageCount) - 1 });
	});
	return items;
}

/** ページ番号に対応する項目の位置（なければ -1） */
export function outlineIndexOf(items: OutlineItem[], page: number): number {
	return items.findIndex((it) => page >= it.start && page <= it.end);
}
