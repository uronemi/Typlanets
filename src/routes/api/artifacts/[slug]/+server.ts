import { env } from 'cloudflare:workers'
import { error, json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import {
	deleteAllArtifactObjects,
	deletePublishedArtifactRecord,
	getPublishedArtifactBySlug,
	isArtifactExpired,
	readArtifactR2Meta,
	toArtifactSummary
} from '../../../../lib/server/artifacts';
import { resolveActorUserId } from '../../../../lib/server/auth.ts';
import type { ArtifactPageDimension, PublishedArtifactDetail } from '../../../../lib/types/artifacts';

function getBindings(platform: App.Platform | undefined) {
	const workerEnv = env as Partial<App.Platform['env']>;
	return {
		db: workerEnv.DB ?? platform?.env?.DB,
		bucket: workerEnv.BUCKET ?? platform?.env?.BUCKET
	};
}

/**
 * GET /api/artifacts/[slug]
 * 閲覧ビューア用のメタデータ（タイトル、モード、ページ数、PDF ダウンロード可否、各ページ寸法）を取得
 */
export const GET: RequestHandler = async ({ params, platform }) => {
	const { db, bucket } = getBindings(platform);
	if (!db || !bucket) {
		throw error(500, 'Storage bindings are unavailable');
	}

	const row = await getPublishedArtifactBySlug(db, params.slug);
	if (!row) {
		throw error(404, 'Artifact not found');
	}
	if (isArtifactExpired(row.expires_at)) {
		throw error(410, 'This shared link has expired');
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
				'Cache-Control': 'public, max-age=60'
			}
		}
	);
};

/**
 * DELETE /api/artifacts/[slug]
 * 投稿者本人確認の上での公開停止・R2 オブジェクト一括削除
 */
export const DELETE: RequestHandler = async ({ params, locals, platform }) => {
	const userId = await resolveActorUserId(locals);
	if (!userId) {
		throw error(401, 'Authentication required');
	}

	const { db, bucket } = getBindings(platform);
	if (!db || !bucket) {
		throw error(500, 'Storage bindings are unavailable');
	}

	const row = await getPublishedArtifactBySlug(db, params.slug);
	if (!row) {
		throw error(404, 'Artifact not found');
	}
	if (row.user_id !== userId) {
		throw error(403, 'You do not have permission to delete this artifact');
	}

	await deleteAllArtifactObjects(bucket, row.r2_prefix);
	await deletePublishedArtifactRecord(db, params.slug, userId);

	return json({ ok: true });
};