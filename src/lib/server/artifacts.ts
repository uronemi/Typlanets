// src/lib/server/artifacts.ts
import type {
	ArtifactMode,
	PublishedArtifactR2Meta,
	PublishedArtifactRow,
	PublishedArtifactSummary
} from '../../lib/types/artifacts';

const SLUG_ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
const DEFAULT_SLUG_LENGTH = 10;

/**
 * 外部依存なしで偏りのないランダムスラッグ（英数字10文字）を生成する
 */
export function generateArtifactSlug(length = DEFAULT_SLUG_LENGTH): string {
	const chars: string[] = [];
	const maxValidByte = 256 - (256 % SLUG_ALPHABET.length); // 248 (棄却サンプリング用)

	while (chars.length < length) {
		const buf = new Uint8Array(length * 2);
		crypto.getRandomValues(buf);
		for (const byte of buf) {
			if (byte < maxValidByte) {
				chars.push(SLUG_ALPHABET[byte % SLUG_ALPHABET.length]);
				if (chars.length === length) break;
			}
		}
	}

	return chars.join('');
}

/**
 * R2 オブジェクトキー構築ヘルパー
 */
export function buildArtifactR2Prefix(artifactId: string): string {
	return `published/${artifactId}`;
}

export function buildArtifactMetaKey(r2Prefix: string): string {
	return `${r2Prefix}/meta.json`;
}

export function buildArtifactPageKey(r2Prefix: string, pageNum: number): string {
	return `${r2Prefix}/page-${pageNum}.svg`;
}

export function buildArtifactPdfKey(r2Prefix: string): string {
	return `${r2Prefix}/output.pdf`;
}

/**
 * 公開 SVG 配信時の XSS 防止レスポンスヘッダ
 * Typst 生成 SVG のスタイル・埋め込み画像（data: URI）を許可しつつスクリプト実行を完全遮断する
 */
export const SAFE_SVG_RESPONSE_HEADERS: Record<string, string> = {
	'Content-Type': 'image/svg+xml; charset=utf-8',
	'Content-Security-Policy':
		"default-src 'none'; style-src 'unsafe-inline'; img-src data:; script-src 'none'; object-src 'none'; base-uri 'none'; frame-ancestors 'none';",
	'X-Content-Type-Options': 'nosniff'
};

/**
 * D1 行データをクライアント向け DTO に変換
 */
export function toArtifactSummary(row: PublishedArtifactRow): PublishedArtifactSummary {
	return {
		id: row.id,
		slug: row.slug,
		title: row.title,
		mode: row.mode,
		pageCount: row.page_count,
		allowPdfDownload: row.allow_pdf_download === 1,
		expiresAt: row.expires_at,
		createdAt: row.created_at,
		updatedAt: row.updated_at
	};
}

export function isArtifactExpired(expiresAt: string | null): boolean {
	if (!expiresAt) return false;
	const expiryTime = Date.parse(expiresAt);
	if (Number.isNaN(expiryTime)) return false;
	return Date.now() > expiryTime;
}

/**
 * D1: ユーザー別の公開一覧を取得
 */
export async function listPublishedArtifactsByUser(
	db: D1Database,
	userId: string
): Promise<PublishedArtifactRow[]> {
	const result = await db
		.prepare(
			`SELECT id, slug, user_id, title, mode, page_count, allow_pdf_download,
			        r2_prefix, expires_at, created_at, updated_at, byte_size
			   FROM published_artifacts
			  WHERE user_id = ?
			  ORDER BY updated_at DESC`
		)
		.bind(userId)
		.all<PublishedArtifactRow>();

	return result.results ?? [];
}

/**
 * D1: スラッグ指定で取得（閲覧ビューア・ページ配信用）
 */
export async function getPublishedArtifactBySlug(
	db: D1Database,
	slug: string
): Promise<PublishedArtifactRow | null> {
	const row = await db
		.prepare(
			`SELECT id, slug, user_id, title, mode, page_count, allow_pdf_download,
			        r2_prefix, expires_at, created_at, updated_at, byte_size
			   FROM published_artifacts
			  WHERE slug = ?
			  LIMIT 1`
		)
		.bind(slug)
		.first<PublishedArtifactRow>();

	return row ?? null;
}

/**
 * D1: 新規レコード作成（slug 衝突時は最大3回まで再生成してリトライ）
 */
export async function createPublishedArtifact(
	db: D1Database,
	params: {
		id: string;
		userId: string;
		title: string;
		mode: ArtifactMode;
		pageCount: number;
		allowPdfDownload: boolean;
		r2Prefix: string;
		expiresAt?: string | null;
		byteSize: number;
	}
): Promise<PublishedArtifactRow> {
	const now = new Date().toISOString();
	const allowPdfInt: 0 | 1 = params.allowPdfDownload ? 1 : 0;
	const expiresAt = params.expiresAt ?? null;

	for (let attempt = 0; attempt < 3; attempt++) {
		const slug = generateArtifactSlug();
		try {
			await db
				.prepare(
					`INSERT INTO published_artifacts (
						id, slug, user_id, title, mode, page_count,
						allow_pdf_download, r2_prefix, expires_at, created_at, updated_at, byte_size
					) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
				)
				.bind(
					params.id,
					slug,
					params.userId,
					params.title,
					params.mode,
					params.pageCount,
					allowPdfInt,
					params.r2Prefix,
					expiresAt,
					now,
					now,
					params.byteSize
				)
				.run();

			return {
				id: params.id,
				slug,
				user_id: params.userId,
				title: params.title,
				mode: params.mode,
				page_count: params.pageCount,
				allow_pdf_download: allowPdfInt,
				r2_prefix: params.r2Prefix,
				expires_at: expiresAt,
				created_at: now,
				updated_at: now
			};
		} catch (err) {
			const message = err instanceof Error ? err.message : String(err);
			if (message.includes('UNIQUE constraint failed') && attempt < 2) {
				continue;
			}
			throw err;
		}
	}

	throw new Error('Failed to allocate a unique artifact slug');
}

/**
 * D1: 既存レコードの上書き更新（本人所有チェック込み）
 */
export async function updatePublishedArtifact(
	db: D1Database,
	params: {
		slug: string;
		userId: string;
		title: string;
		mode: ArtifactMode;
		pageCount: number;
		allowPdfDownload: boolean;
		expiresAt?: string | null;
		byteSize: number;
	}
): Promise<PublishedArtifactRow | null> {
	const existing = await getPublishedArtifactBySlug(db, params.slug);
	if (!existing || existing.user_id !== params.userId) {
		return null;
	}

	const now = new Date().toISOString();
	const allowPdfInt: 0 | 1 = params.allowPdfDownload ? 1 : 0;
	const expiresAt = params.expiresAt !== undefined ? params.expiresAt : existing.expires_at;

	await db
		.prepare(
			`UPDATE published_artifacts
			    SET title = ?,
			        mode = ?,
			        page_count = ?,
			        allow_pdf_download = ?,
			        expires_at = ?,
			        updated_at = ?,
			        byte_size = ?
			  WHERE slug = ? AND user_id = ?`
		)
		.bind(
			params.title,
			params.mode,
			params.pageCount,
			allowPdfInt,
			expiresAt,
			now,
			params.byteSize,
			params.slug,
			params.userId
		)
		.run();

	return {
		...existing,
		title: params.title,
		mode: params.mode,
		page_count: params.pageCount,
		allow_pdf_download: allowPdfInt,
		expires_at: expiresAt,
		updated_at: now
	};
}

/**
 * D1: ユーザーの公開リンク件数と合計バイト数（クォータ判定用）
 */
export async function getUserArtifactUsage(
	db: D1Database,
	userId: string
): Promise<{ count: number; totalBytes: number }> {
	const row = await db
		.prepare(
			`SELECT COUNT(*) AS count, COALESCE(SUM(byte_size), 0) AS total_bytes
			   FROM published_artifacts
			  WHERE user_id = ?`
		)
		.bind(userId)
		.first<{ count: number; total_bytes: number }>();
	return { count: row?.count ?? 0, totalBytes: row?.total_bytes ?? 0 };
}

/**
 * SVG の簡易検証。
 * 公開 SVG は <img> でのみ表示し、配信時も script-src 'none' の CSP を付けるため
 * スクリプトは実行されないが、多層防御として明らかに危険なマークアップは受け付けない。
 */
export function isDisallowedSvg(svg: string): boolean {
	return (
		/<script\b/i.test(svg) ||
		/<foreignObject\b/i.test(svg) ||
		/<[^>]*\son[a-z]+\s*=/i.test(svg) ||
		/(?:href|src)\s*=\s*["']?\s*javascript:/i.test(svg)
	);
}

/**
 * D1: レコード削除
 */
export async function deletePublishedArtifactRecord(
	db: D1Database,
	slug: string,
	userId: string
): Promise<boolean> {
	const result = await db
		.prepare(`DELETE FROM published_artifacts WHERE slug = ? AND user_id = ?`)
		.bind(slug, userId)
		.run();

	return (result.meta?.changes ?? 0) > 0;
}

/**
 * R2: 上書き更新時に不要になった旧ページ SVG や PDF をクリーンアップする
 */
export async function cleanupStaleArtifactObjects(
	bucket: R2Bucket,
	r2Prefix: string,
	oldPageCount: number,
	newPageCount: number,
	removePdf: boolean
): Promise<void> {
	const keysToDelete: string[] = [];

	if (oldPageCount > newPageCount) {
		for (let page = newPageCount + 1; page <= oldPageCount; page++) {
			keysToDelete.push(buildArtifactPageKey(r2Prefix, page));
		}
	}

	if (removePdf) {
		keysToDelete.push(buildArtifactPdfKey(r2Prefix));
	}

	if (keysToDelete.length > 0) {
		await bucket.delete(keysToDelete);
	}
}

/**
 * R2: 公開停止時に published/{artifactId}/ 配下のオブジェクトをすべて削除する
 */
export async function deleteAllArtifactObjects(
	bucket: R2Bucket,
	r2Prefix: string
): Promise<void> {
	const prefix = r2Prefix.endsWith('/') ? r2Prefix : `${r2Prefix}/`;
	let cursor: string | undefined;

	do {
		const listed = await bucket.list({ prefix, cursor });
		if (listed.objects.length > 0) {
			await bucket.delete(listed.objects.map((obj) => obj.key));
		}
		cursor = listed.truncated ? listed.cursor : undefined;
	} while (cursor);
}

/**
 * R2: meta.json を読み込む
 */
export async function readArtifactR2Meta(
	bucket: R2Bucket,
	r2Prefix: string
): Promise<PublishedArtifactR2Meta | null> {
	const obj = await bucket.get(buildArtifactMetaKey(r2Prefix));
	if (!obj) return null;
	return (await obj.json()) as PublishedArtifactR2Meta;
}