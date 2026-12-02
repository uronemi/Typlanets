import { env } from 'cloudflare:workers';
import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import {
	deleteAllArtifactObjects,
	deletePublishedArtifactRecord,
	getPublishedArtifactBySlug,
	isArtifactExpired,
	readArtifactR2Meta,
	toArtifactSummary
} from '../../../../lib/server/artifacts';
import { requireUser } from '../../../../lib/server/auth';
import type { ArtifactPageDimension, PublishedArtifactDetail } from '../../../../lib/types/artifacts';


/**
 * GET /api/artifacts/[slug]
 * 閲覧ビューア用のメタデータ（タイトル、モード、ページ数、PDF ダウンロード可否、各ページ寸法）を取得
 */
export const GET: RequestHandler = async ({ params }) => {
	const db = env.DB;
	const bucket = env.BUCKET;

	const row = await getPublishedArtifactBySlug(db, params.slug);
	if (!row) {
		return json({ error: 'Artifact not found' }, { status: 404 });
	}
	if (isArtifactExpired(row.expires_at)) {
		return json({ error: 'This shared link has expired' }, { status: 410 });
	}

	const r2Meta = await readArtifactR2Meta(bucket, row.r2_prefix);
	const pages: ArtifactPageDimension[] =
		r2Meta?.pages && r2Meta.pages.length === row.page_count
			? r2Meta.pages
			: Array.from({ length: row.page_count }, (_, i) => ({
					page: i + 1,
					width: 595.28,
					height: 841.89
				}));

	const detail: PublishedArtifactDetail = {
		...toArtifactSummary(row),
		pages
	};

	return json(
		{ artifact: detail },
		{
			headers: {
				// 発行し直すとページ数・寸法・更新日時が変わる。古い情報を使うと画像と枠がずれるので、毎回確かめる
				'Cache-Control': 'no-cache'
			}
		}
	);
};

/**
 * DELETE /api/artifacts/[slug]
 * 投稿者本人確認の上での公開停止・R2 オブジェクト一括削除
 */
export const DELETE: RequestHandler = async ({ params, locals }) => {
	const userId = requireUser(locals).id;

	const db = env.DB;
	const bucket = env.BUCKET;

	const row = await getPublishedArtifactBySlug(db, params.slug);
	if (!row) {
		return json({ error: 'Artifact not found' }, { status: 404 });
	}
	if (row.user_id !== userId) {
		return json({ error: 'You do not have permission to delete this artifact' }, { status: 403 });
	}

	await deleteAllArtifactObjects(bucket, row.r2_prefix);
	await deletePublishedArtifactRecord(db, params.slug, userId);

	return json({ ok: true });
};