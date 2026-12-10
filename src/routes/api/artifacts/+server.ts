// src/routes/api/artifacts/+server.ts
import { env } from 'cloudflare:workers';
import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { requireUser } from '#lib/server/auth.ts';
import {
	buildArtifactMetaKey,
	buildArtifactPageKey,
	buildArtifactPdfKey,
	buildArtifactR2Prefix,
	cleanupStaleArtifactObjects,
	createPublishedArtifact,
	deleteAllArtifactObjects,
	deletePublishedArtifactRecord,
	getPublishedArtifactBySlug,
	getUserArtifactUsage,
	isDisallowedSvg,
	listPublishedArtifactsByUser,
	toArtifactSummary,
	updatePublishedArtifact
} from '#lib/server/artifacts.ts';
import type {
	ArtifactMode,
	ArtifactPageDimension,
	PublishedArtifactR2Meta
} from '#lib/types/artifacts.ts';

// Workers Free プランのリクエストボディ上限（100MB）を十分下回るように設定
const MAX_PAGES = 200;
const PUT_CONCURRENCY = 6;
const MAX_SVG_BYTES = 5 * 1024 * 1024; // 1 ページあたり 5 MB
const MAX_TOTAL_SVG_BYTES = 40 * 1024 * 1024; // SVG 合計 40 MB
const MAX_PDF_BYTES = 30 * 1024 * 1024; // PDF 30 MB
const MAX_TITLE_LENGTH = 200;

// ユーザーあたりのクォータ
const MAX_ARTIFACTS_PER_USER = 50;
const MAX_TOTAL_BYTES_PER_USER = 300 * 1024 * 1024;

// ページ寸法（pt）として妥当な範囲
const MIN_PAGE_DIM = 1;
const MAX_PAGE_DIM = 14400;
const DEFAULT_DIM = { width: 595.28, height: 841.89 };

interface PublishMetadataPayload {
	slug?: unknown;
	title?: unknown;
	mode?: unknown;
	allowPdfDownload?: unknown;
	expiresAt?: unknown;
	pageDimensions?: unknown;
}

function isValidDim(n: unknown): n is number {
	return typeof n === 'number' && Number.isFinite(n) && n >= MIN_PAGE_DIM && n <= MAX_PAGE_DIM;
}

function extractSvgDimensions(svg: string, page: number): ArtifactPageDimension {
	const tag = svg.match(/<svg\b[^>]*>/i)?.[0] ?? '';

	const viewBoxMatch = tag.match(
		/\sviewBox\s*=\s*["']\s*([-\d.]+)[\s,]+([-\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)\s*["']/i
	);
	if (viewBoxMatch) {
		const width = Number.parseFloat(viewBoxMatch[3]);
		const height = Number.parseFloat(viewBoxMatch[4]);
		if (isValidDim(width) && isValidDim(height)) return { page, width, height };
	}

	const widthMatch = tag.match(/\swidth\s*=\s*["']\s*([\d.]+)/i);
	const heightMatch = tag.match(/\sheight\s*=\s*["']\s*([\d.]+)/i);
	if (widthMatch && heightMatch) {
		const width = Number.parseFloat(widthMatch[1]);
		const height = Number.parseFloat(heightMatch[1]);
		if (isValidDim(width) && isValidDim(height)) return { page, width, height };
	}

	return { page, ...DEFAULT_DIM };
}

function pickProvidedDim(raw: unknown, index: number): { width: number; height: number } | null {
	if (!Array.isArray(raw)) return null;
	const item = raw[index] as { width?: unknown; height?: unknown } | undefined;
	if (!item || typeof item !== 'object') return null;
	if (!isValidDim(item.width) || !isValidDim(item.height)) return null;
	return { width: item.width, height: item.height };
}

/**
 * GET /api/artifacts
 * ログインユーザーが発行した公開リンク一覧を取得する
 */
export const GET: RequestHandler = async ({ locals }) => {
	const userId = requireUser(locals).id;
	const rows = await listPublishedArtifactsByUser(env.DB, userId);
	return json({ artifacts: rows.map(toArtifactSummary) });
};

/**
 * POST /api/artifacts
 * コンパイル済み SVG ページ群（＋任意 PDF）を R2 へ保存し、新規発行または上書き更新する
 */
export const POST: RequestHandler = async ({ request, locals }) => {
	const userId = requireUser(locals).id;
	const db = env.DB;
	const bucket = env.BUCKET;

	const contentType = request.headers.get('content-type') ?? '';
	if (!contentType.includes('multipart/form-data')) {
		return json({ error: 'multipart/form-data で送信してください。' }, { status: 400 });
	}

	const declaredLength = Number(request.headers.get('content-length') ?? '0');
	if (declaredLength > MAX_TOTAL_SVG_BYTES + MAX_PDF_BYTES + 1024 * 1024) {
		return json({ error: '送信データが大きすぎます。' }, { status: 413 });
	}

	const formData = await request.formData();
	const rawMetadata = formData.get('metadata');
	if (typeof rawMetadata !== 'string') {
		return json({ error: 'メタデータがありません。' }, { status: 400 });
	}

	let meta: PublishMetadataPayload;
	try {
		meta = JSON.parse(rawMetadata) as PublishMetadataPayload;
	} catch {
		return json({ error: 'メタデータの JSON が不正です。' }, { status: 400 });
	}

	const title = typeof meta.title === 'string' ? meta.title.trim() : '';
	if (!title || title.length > MAX_TITLE_LENGTH) {
		return json(
			{ error: `タイトルは 1〜${MAX_TITLE_LENGTH} 文字で指定してください。` },
			{ status: 400 }
		);
	}

	const mode: ArtifactMode = meta.mode === 'pdf' ? 'pdf' : 'slide';
	const allowPdfDownload = meta.allowPdfDownload === true;
	const targetSlug = typeof meta.slug === 'string' && meta.slug.trim() ? meta.slug.trim() : undefined;

	let expiresAt: string | null | undefined = undefined;
	if (meta.expiresAt === null) {
		expiresAt = null;
	} else if (typeof meta.expiresAt === 'string' && meta.expiresAt.trim()) {
		const parsedExpiry = Date.parse(meta.expiresAt);
		if (Number.isNaN(parsedExpiry) || parsedExpiry <= Date.now()) {
			return json({ error: '有効期限には未来の日時を指定してください。' }, { status: 400 });
		}
		expiresAt = new Date(parsedExpiry).toISOString();
	}

	const rawPages = formData.getAll('pages');
	if (rawPages.length === 0 || rawPages.length > MAX_PAGES) {
		return json({ error: `ページ数は 1〜${MAX_PAGES} にしてください。` }, { status: 400 });
	}

	const svgTexts: string[] = [];
	const pageDimensions: ArtifactPageDimension[] = [];
	const encoder = new TextEncoder();
	let totalBytes = 0;

	for (let i = 0; i < rawPages.length; i++) {
		const entry = rawPages[i];
		const svgText = typeof entry === 'string' ? entry : await entry.text();
		// File は大きさが分かるので、数えるためだけに作り直さない
		const byteLength = typeof entry === 'string' ? encoder.encode(entry).byteLength : entry.size;
		totalBytes += byteLength;

		if (byteLength === 0 || byteLength > MAX_SVG_BYTES) {
			return json({ error: `${i + 1} ページ目のサイズが上限（5 MB）を超えています。` }, { status: 400 });
		}
		if (totalBytes > MAX_TOTAL_SVG_BYTES) {
			return json({ error: 'ページの合計サイズが上限（40 MB）を超えています。' }, { status: 413 });
		}
		if (!/<svg\b/i.test(svgText) || isDisallowedSvg(svgText)) {
			return json({ error: `${i + 1} ページ目に許可されていない SVG 要素が含まれています。` }, { status: 400 });
		}

		svgTexts.push(svgText);
		const provided = pickProvidedDim(meta.pageDimensions, i);
		pageDimensions.push(provided ? { page: i + 1, ...provided } : extractSvgDimensions(svgText, i + 1));
	}

	let pdfBytes: ArrayBuffer | null = null;
	if (allowPdfDownload) {
		const pdfEntry = formData.get('pdf');
		if (!(pdfEntry instanceof File) || pdfEntry.size === 0) {
			return json({ error: 'PDF ダウンロードを許可する場合は PDF が必要です。' }, { status: 400 });
		}
		if (pdfEntry.size > MAX_PDF_BYTES) {
			return json({ error: 'PDF のサイズが上限（30 MB）を超えています。' }, { status: 413 });
		}
		pdfBytes = await pdfEntry.arrayBuffer();
		const header = new TextDecoder().decode(new Uint8Array(pdfBytes, 0, Math.min(5, pdfBytes.byteLength)));
		if (header !== '%PDF-') {
			return json({ error: 'PDF ファイルが不正です。' }, { status: 400 });
		}
		totalBytes += pdfBytes.byteLength;
	}

	// クォータ判定（上書き時は既存分を差し引く）
	// 更新先が消えている（削除済み・別環境で作成など）か他人のリンクなら、上書きせず新規発行に切り替える
	const found = targetSlug ? await getPublishedArtifactBySlug(db, targetSlug) : null;
	const existing = found && found.user_id === userId ? found : null;

	const usage = await getUserArtifactUsage(db, userId);
	if (!existing && usage.count >= MAX_ARTIFACTS_PER_USER) {
		return json(
			{ error: `公開リンクは 1 ユーザーあたり ${MAX_ARTIFACTS_PER_USER} 件までです。不要なリンクを削除してください。` },
			{ status: 403 }
		);
	}
	const existingBytes = existing?.byte_size ?? 0;
	if (usage.totalBytes - existingBytes + totalBytes > MAX_TOTAL_BYTES_PER_USER) {
		return json(
			{ error: '公開リンクの合計容量の上限（300 MB）を超えます。不要なリンクを削除してください。' },
			{ status: 403 }
		);
	}

	// 一度に大量の put を始めるとメモリを使い切るので、少しずつ書く
	const putAll = async (r2Prefix: string, r2Meta: PublishedArtifactR2Meta) => {
		const puts: Array<[string, string | ArrayBuffer, string]> = [
			[buildArtifactMetaKey(r2Prefix), JSON.stringify(r2Meta), 'application/json; charset=utf-8'],
			...svgTexts.map(
				(svg, idx): [string, string, string] => [buildArtifactPageKey(r2Prefix, idx + 1), svg, 'image/svg+xml; charset=utf-8']
			)
		];
		if (pdfBytes) puts.push([buildArtifactPdfKey(r2Prefix), pdfBytes, 'application/pdf']);
		for (let i = 0; i < puts.length; i += PUT_CONCURRENCY) {
			await Promise.all(
				puts
					.slice(i, i + PUT_CONCURRENCY)
					.map(([key, body, contentType]) => bucket.put(key, body, { httpMetadata: { contentType } }))
			);
		}
	};

	// 既存リンクの上書き更新フロー
	if (existing && targetSlug) {
		// R2 への保存に失敗しても一覧の情報がずれないよう、D1 はあとで更新する
		await putAll(existing.r2_prefix, {
			id: existing.id,
			slug: existing.slug,
			title,
			mode,
			pageCount: svgTexts.length,
			pages: pageDimensions,
			updatedAt: new Date().toISOString()
		});

		const updatedRow = await updatePublishedArtifact(db, {
			slug: targetSlug,
			userId,
			title,
			mode,
			pageCount: svgTexts.length,
			allowPdfDownload,
			expiresAt,
			byteSize: totalBytes
		});
		if (!updatedRow) {
			return json({ error: '公開リンクの更新に失敗しました。' }, { status: 404 });
		}

		await cleanupStaleArtifactObjects(
			bucket,
			updatedRow.r2_prefix,
			existing.page_count,
			svgTexts.length,
			!allowPdfDownload && existing.allow_pdf_download === 1
		);

		return json({ artifact: toArtifactSummary(updatedRow), pages: pageDimensions });
	}

	// 新規公開リンク発行フロー
	const artifactId = crypto.randomUUID();
	const r2Prefix = buildArtifactR2Prefix(artifactId);

	const createdRow = await createPublishedArtifact(db, {
		id: artifactId,
		userId,
		title,
		mode,
		pageCount: svgTexts.length,
		allowPdfDownload,
		r2Prefix,
		expiresAt: expiresAt ?? null,
		byteSize: totalBytes
	});

	try {
		await putAll(r2Prefix, {
			id: createdRow.id,
			slug: createdRow.slug,
			title: createdRow.title,
			mode: createdRow.mode,
			pageCount: svgTexts.length,
			pages: pageDimensions,
			updatedAt: createdRow.updated_at
		});
	} catch (err) {
		await deleteAllArtifactObjects(bucket, r2Prefix).catch(() => {});
		// レコードが残ると公開数と容量の枠を使い続ける
		await deletePublishedArtifactRecord(db, createdRow.slug, userId).catch(() => {});
		throw err;
	}

	return json({ artifact: toArtifactSummary(createdRow), pages: pageDimensions }, { status: 201 });
};
