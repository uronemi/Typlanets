import { t } from '#lib/ui/i18n.svelte.ts';
export type ArtifactMode = 'slide' | 'pdf';

export interface ArtifactPageDimension {
	page: number;
	width: number;
	height: number;
}

export interface PublishArtifactPayload {
	slug?: string;
	title: string;
	mode: ArtifactMode;
	allowPdfDownload: boolean;
	svgPages: string[];
	pdfBytes?: Uint8Array | null;
	/** ISO 8601。null で無期限、undefined で既存設定を維持 */
	expiresAt?: string | null;
}

export interface PublishArtifactResult {
	id: string;
	slug: string;
	title: string;
	mode: ArtifactMode;
	pageCount: number;
	allowPdfDownload: boolean;
	expiresAt?: string | null;
	updatedAt: string;
}

const MAX_PAGES = 200;
const MAX_SVG_BYTES = 5 * 1024 * 1024; // 5MB
const MAX_PDF_BYTES = 30 * 1024 * 1024; // 30MB（サーバ側の上限と揃える）
const MAX_TOTAL_SVG_BYTES = 40 * 1024 * 1024; // 40MB

/**
 * ページ SVG の寸法（pt）を、先頭の <svg> タグの viewBox（なければ width / height 属性）から取り出す。
 * typst.ts の root には文書全体の大きさを表す data-width / data-height が残るため、
 * 属性名の直前が空白のものだけを見る（\bwidth だと data-width にも一致してしまう）。
 */
export function extractSvgDimensions(svgText: string, pageNumber: number): ArtifactPageDimension {
	const tag = svgText.match(/<svg\b[^>]*>/i)?.[0] ?? '';
	const valid = (w: number, h: number) => Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0;

	const viewBox = tag.match(/\sviewBox=["']\s*[-0-9.]+[\s,]+[-0-9.]+[\s,]+([0-9.]+)[\s,]+([0-9.]+)/i);
	if (viewBox) {
		const width = Number.parseFloat(viewBox[1]);
		const height = Number.parseFloat(viewBox[2]);
		if (valid(width, height)) return { page: pageNumber, width, height };
	}

	const w = tag.match(/\swidth=["']([0-9.]+)/i);
	const h = tag.match(/\sheight=["']([0-9.]+)/i);
	if (w && h) {
		const width = Number.parseFloat(w[1]);
		const height = Number.parseFloat(h[1]);
		if (valid(width, height)) return { page: pageNumber, width, height };
	}

	// フォールバック（A4 縦相当）
	return { page: pageNumber, width: 595.28, height: 841.89 };
}

/**
 * コンパイル済み SVG ページ群と任意 PDF を POST /api/artifacts へ送信する
 */
export async function publishArtifact(payload: PublishArtifactPayload): Promise<PublishArtifactResult> {
	const trimmedTitle = payload.title.trim();
	if (!trimmedTitle) {
		throw new Error(t('タイトルを入力してください。'));
	}
	if (payload.svgPages.length === 0) {
		throw new Error(t('公開するページがありません。コンパイルエラーを解消してから再度お試しください。'));
	}
	if (payload.svgPages.length > MAX_PAGES) {
		throw new Error(t`公開できる最大ページ数（${MAX_PAGES}ページ）を超えています。`);
	}

	const formData = new FormData();
	const pagesMeta: ArtifactPageDimension[] = [];

	let totalSvgBytes = 0;
	payload.svgPages.forEach((svgText, index) => {
		const pageNum = index + 1;
		const svgBlob = new Blob([svgText], { type: 'image/svg+xml;charset=utf-8' });
		if (svgBlob.size > MAX_SVG_BYTES) {
			throw new Error(t`${pageNum} ページ目の SVG サイズが上限（5MB）を超えています。`);
		}
		totalSvgBytes += svgBlob.size;
		if (totalSvgBytes > MAX_TOTAL_SVG_BYTES) {
			throw new Error(t('ページの合計サイズが上限（40MB）を超えています。ページ数や画像サイズを減らしてください。'));
		}
		pagesMeta.push(extractSvgDimensions(svgText, pageNum));
		formData.append('pages', svgBlob, `page-${pageNum}.svg`);
	});

	if (payload.allowPdfDownload) {
		if (!payload.pdfBytes || payload.pdfBytes.byteLength === 0) {
			throw new Error(t('配布用 PDF の生成に失敗しました。'));
		}
		if (payload.pdfBytes.byteLength > MAX_PDF_BYTES) {
			throw new Error(t('PDF ファイルサイズが上限（30MB）を超えています。'));
		}
		const normalizedPdfBytes = new Uint8Array(payload.pdfBytes);
		const pdfBlob = new Blob([normalizedPdfBytes], { type: 'application/pdf' });
 		formData.append('pdf', pdfBlob, 'output.pdf');
	}

	const metadata = {
		...(payload.slug ? { slug: payload.slug } : {}),
		title: trimmedTitle,
		mode: payload.mode,
		allowPdfDownload: payload.allowPdfDownload,
		...(payload.expiresAt !== undefined ? { expiresAt: payload.expiresAt } : {}),
		pageCount: payload.svgPages.length,
		pageDimensions: pagesMeta.map(({ width, height }) => ({ width, height }))
	};

	formData.append('metadata', JSON.stringify(metadata));

	const response = await fetch('/api/artifacts', {
		method: 'POST',
		body: formData
	});

	if (response.status === 401) {
		throw new Error(t('共有リンクの発行にはサインインが必要です。'));
	}

	if (!response.ok) {
		const errBody = (await response.json().catch(() => null)) as {
			error?: unknown;
			message?: unknown;
		} | null;
		const detail =
			typeof errBody?.error === 'string'
				? errBody.error
				: typeof errBody?.message === 'string'
					? errBody.message
					: `HTTP ${response.status}`;
		throw new Error(detail);
	}

	const body = (await response.json()) as { artifact: PublishArtifactResult };
  return body.artifact;
}
export type ExpiryChoice = 'keep' | 'never' | '1d' | '7d' | '30d';

/** 選んだ有効期限を日時にする（keep は今の期限のまま） */
export function expiresAtFor(choice: ExpiryChoice, current: string | null | undefined, now = Date.now()): string | null {
	if (choice === 'keep') return current ?? null;
	if (choice === 'never') return null;
	const days = choice === '1d' ? 1 : choice === '7d' ? 7 : 30;
	return new Date(now + days * 24 * 60 * 60 * 1000).toISOString();
}
