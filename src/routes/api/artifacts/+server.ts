// src/routes/api/artifacts/+server.ts
import { env } from 'cloudflare:workers';
import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { resolveActorUserId } from '../../../lib/server/auth';
import {
	buildArtifactMetaKey,
	buildArtifactPageKey,
	buildArtifactPdfKey,
	buildArtifactR2Prefix,
	cleanupStaleArtifactObjects,
	createPublishedArtifact,
	deleteAllArtifactObjects,
	getPublishedArtifactBySlug,
	listPublishedArtifactsByUser,
	toArtifactSummary,
	updatePublishedArtifact
} from '../../../lib/server/artifacts';
import type {
	ArtifactMode,
	ArtifactPageDimension,
	PublishedArtifactR2Meta
} from '../../../lib/types/artifacts';

const MAX_PAGES = 200;
const MAX_SVG_BYTES = 5 * 1024 * 1024; // 5 MB / page
const MAX_PDF_BYTES = 50 * 1024 * 1024; // 50 MB
const MAX_TITLE_LENGTH = 200;

interface PublishMetadataPayload {
	slug?: string;
	title?: string;
	mode?: ArtifactMode;
	allowPdfDownload?: boolean;
	expiresAt?: string | null;
	pageDimensions?: Array<{ width: number; height: number }>;
}

function getBindings(platform: App.Platform | undefined) {
	const workerEnv = env as Partial<App.Platform['env']>;
	return {
		db: workerEnv.DB ?? platform?.env?.DB,
		bucket: workerEnv.BUCKET ?? platform?.env?.BUCKET
	};
}

function extractSvgDimensions(svg: string, page: number): ArtifactPageDimension {
	const svgTagMatch = svg.match(/<svg\b[^>]*>/i);
	const tag = svgTagMatch?.[0] ?? '';

	const viewBoxMatch = tag.match(/\bviewBox\s*=\s*["']\s*([-\d.]+)\s+([-\d.]+)\s+([\d.]+)\s+([\d.]+)\s*["']/i);
	if (viewBoxMatch) {
		const width = Number.parseFloat(viewBoxMatch[3]);
		const height = Number.parseFloat(viewBoxMatch[4]);
		if (width > 0 && height > 0) {
			return { page, width, height };
		}
	}

	const widthMatch = tag.match(/\bwidth\s*=\s*["']\s*([\d.]+)/i);
	const heightMatch = tag.match(/\bheight\s*=\s*["']\s*([\d.]+)/i);
	if (widthMatch && heightMatch) {
		const width = Number.parseFloat(widthMatch[1]);
		const height = Number.parseFloat(heightMatch[1]);
		if (width > 0 && height > 0) {
			return { page, width, height };
		}
	}

	return { page, width: 595.28, height: 841.89 };
}

/**
 * GET /api/artifacts
 * 現在のユーザー（未ログイン時はローカルユーザー）が発行した公開リンク一覧を取得する
 */
export const GET: RequestHandler = async ({ locals, platform }) => {
	const { db } = getBindings(platform);
	if (!db) {
		return json({ error: 'Database binding is unavailable' }, { status: 500 });
	}

	const userId = await resolveActorUserId(locals);
	const rows = await listPublishedArtifactsByUser(db, userId);
	return json({
		artifacts: rows.map(toArtifactSummary)
	});
};

/**
 * POST /api/artifacts
 * コンパイル済み SVG ページ群（＋任意 PDF）を R2 へ保存し、新規発行または上書き更新する
 */
export const POST: RequestHandler = async ({ request, locals, platform }) => {
	const { db, bucket } = getBindings(platform);
	if (!db || !bucket) {
		return json({ error: 'Storage bindings are unavailable' }, { status: 500 });
	}

	const userId = await resolveActorUserId(locals);

	const contentType = request.headers.get('content-type') ?? '';
	if (!contentType.includes('multipart/form-data')) {
		return json({ error: 'Expected multipart/form-data request' }, { status: 400 });
	}

	const formData = await request.formData();
	const rawMetadata = formData.get('metadata');
	if (typeof rawMetadata !== 'string') {
		return json({ error: 'Missing metadata payload' }, { status: 400 });
	}

	let metaPayload: PublishMetadataPayload;
	try {
		metaPayload = JSON.parse(rawMetadata) as PublishMetadataPayload;
	} catch {
		return json({ error: 'Invalid metadata JSON' }, { status: 400 });
	}

	const title = (metaPayload.title ?? '').trim();
	if (!title || title.length > MAX_TITLE_LENGTH) {
		return json(
			{ error: `Title must be between 1 and ${MAX_TITLE_LENGTH} characters` },
			{ status: 400 }
		);
	}

	const mode: ArtifactMode = metaPayload.mode === 'pdf' ? 'pdf' : 'slide';
	const allowPdfDownload = Boolean(metaPayload.allowPdfDownload);
	const targetSlug = metaPayload.slug?.trim() || undefined;

	let expiresAt: string | null | undefined = undefined;
	if (metaPayload.expiresAt === null) {
		expiresAt = null;
	} else if (typeof metaPayload.expiresAt === 'string' && metaPayload.expiresAt.trim()) {
		const parsedExpiry = Date.parse(metaPayload.expiresAt);
		if (Number.isNaN(parsedExpiry) || parsedExpiry <= Date.now()) {
			return json({ error: 'expiresAt must be a valid future ISO timestamp' }, { status: 400 });
		}
		expiresAt = new Date(parsedExpiry).toISOString();
	}

	const rawPages = formData.getAll('pages');
	if (rawPages.length === 0 || rawPages.length > MAX_PAGES) {
		return json({ error: `Page count must be between 1 and ${MAX_PAGES}` }, { status: 400 });
	}

	const svgTexts: string[] = [];
	const pageDimensions: ArtifactPageDimension[] = [];
	const encoder = new TextEncoder();

	for (let i = 0; i < rawPages.length; i++) {
		const entry = rawPages[i];
		const svgText = typeof entry === 'string' ? entry : await entry.text();
		const byteLength = encoder.encode(svgText).byteLength;

		if (byteLength === 0 || byteLength > MAX_SVG_BYTES) {
			return json({ error: `Page ${i + 1} SVG exceeds allowed size` }, { status: 400 });
		}
		if (!/<svg\b/i.test(svgText) || /<script\b/i.test(svgText)) {
			return json({ error: `Page ${i + 1} contains invalid or disallowed SVG markup` }, { status: 400 });
		}

		svgTexts.push(svgText);

		const providedDim = metaPayload.pageDimensions?.[i];
		if (providedDim && providedDim.width > 0 && providedDim.height > 0) {
			pageDimensions.push({
				page: i + 1,
				width: providedDim.width,
				height: providedDim.height
			});
		} else {
			pageDimensions.push(extractSvgDimensions(svgText, i + 1));
		}
	}

	let pdfBytes: ArrayBuffer | null = null;
	if (allowPdfDownload) {
		const pdfEntry = formData.get('pdf');
		if (!(pdfEntry instanceof File) || pdfEntry.size === 0) {
			return json({ error: 'PDF binary is required when allowPdfDownload is enabled' }, { status: 400 });
		}
		if (pdfEntry.size > MAX_PDF_BYTES) {
			return json({ error: 'PDF file exceeds 50 MB limit' }, { status: 400 });
		}
		pdfBytes = await pdfEntry.arrayBuffer();
		const header = new TextDecoder().decode(new Uint8Array(pdfBytes, 0, Math.min(5, pdfBytes.byteLength)));
		if (header !== '%PDF-') {
			return json({ error: 'Uploaded file is not a valid PDF' }, { status: 400 });
		}
	}

	// 既存リンクの上書き更新フロー
	if (targetSlug) {
		const existing = await getPublishedArtifactBySlug(db, targetSlug);
		if (!existing) {
			return json({ error: 'Artifact not found' }, { status: 404 });
		}
		if (existing.user_id !== userId) {
			return json({ error: 'You do not have permission to update this artifact' }, { status: 403 });
		}

		const updatedRow = await updatePublishedArtifact(db, {
			slug: targetSlug,
			userId,
			title,
			mode,
			pageCount: svgTexts.length,
			allowPdfDownload,
			expiresAt
		});
		if (!updatedRow) {
			return json({ error: 'Failed to update artifact' }, { status: 404 });
		}

		const r2Meta: PublishedArtifactR2Meta = {
			id: updatedRow.id,
			slug: updatedRow.slug,
			title: updatedRow.title,
			mode: updatedRow.mode,
			pageCount: svgTexts.length,
			pages: pageDimensions,
			updatedAt: updatedRow.updated_at
		};

		await Promise.all([
			bucket.put(buildArtifactMetaKey(updatedRow.r2_prefix), JSON.stringify(r2Meta), {
				httpMetadata: { contentType: 'application/json; charset=utf-8' }
			}),
			...svgTexts.map((svg, idx) =>
				bucket.put(buildArtifactPageKey(updatedRow.r2_prefix, idx + 1), svg, {
					httpMetadata: { contentType: 'image/svg+xml; charset=utf-8' }
				})
			),
			...(allowPdfDownload && pdfBytes
				? [
						bucket.put(buildArtifactPdfKey(updatedRow.r2_prefix), pdfBytes, {
							httpMetadata: { contentType: 'application/pdf' }
						})
					]
				: [])
		]);

		await cleanupStaleArtifactObjects(
			bucket,
			updatedRow.r2_prefix,
			existing.page_count,
			svgTexts.length,
			!allowPdfDownload && existing.allow_pdf_download === 1
		);

		return json({
			artifact: toArtifactSummary(updatedRow),
			pages: pageDimensions
		});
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
		expiresAt: expiresAt ?? null
	});

	const r2Meta: PublishedArtifactR2Meta = {
		id: createdRow.id,
		slug: createdRow.slug,
		title: createdRow.title,
		mode: createdRow.mode,
		pageCount: svgTexts.length,
		pages: pageDimensions,
		updatedAt: createdRow.updated_at
	};

	try {
		await Promise.all([
			bucket.put(buildArtifactMetaKey(r2Prefix), JSON.stringify(r2Meta), {
				httpMetadata: { contentType: 'application/json; charset=utf-8' }
			}),
			...svgTexts.map((svg, idx) =>
				bucket.put(buildArtifactPageKey(r2Prefix, idx + 1), svg, {
					httpMetadata: { contentType: 'image/svg+xml; charset=utf-8' }
				})
			),
			...(allowPdfDownload && pdfBytes
				? [
						bucket.put(buildArtifactPdfKey(r2Prefix), pdfBytes, {
							httpMetadata: { contentType: 'application/pdf' }
						})
					]
				: [])
		]);
	} catch (err) {
		await deleteAllArtifactObjects(bucket, r2Prefix).catch(() => {});
		throw err;
	}

	return json(
		{
			artifact: toArtifactSummary(createdRow),
			pages: pageDimensions
		},
		{ status: 201 }
	);
};