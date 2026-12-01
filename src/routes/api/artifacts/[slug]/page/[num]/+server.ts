import { env } from 'cloudflare:workers';
import { error } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import {
	buildArtifactPageKey,
	getPublishedArtifactBySlug,
	isArtifactExpired,
	SAFE_SVG_RESPONSE_HEADERS
} from '../../../../../../lib/server/artifacts';

function getBindings(platform: App.Platform | undefined) {
	const workerEnv = env as Partial<App.Platform['env']>;
	return {
		db: workerEnv.DB ?? platform?.env?.DB,
		bucket: workerEnv.BUCKET ?? platform?.env?.BUCKET
	};
}

/**
 * GET /api/artifacts/[slug]/page/[num]
 * R2 から指定ページの SVG を配信する
 */
export const GET: RequestHandler = async ({ params, platform }) => {
	if (!/^[1-9]\d*$/.test(params.num)) {
		throw error(400, 'Invalid page number');
	}
	const pageNum = Number.parseInt(params.num, 10);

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
	if (pageNum > row.page_count) {
		throw error(404, 'Page out of range');
	}

	const object = await bucket.get(buildArtifactPageKey(row.r2_prefix, pageNum));
	if (!object) {
		throw error(404, 'Page asset not found');
	}

	const headers = new Headers(SAFE_SVG_RESPONSE_HEADERS);
	headers.set('Cache-Control', 'public, max-age=300');
	if (object.httpEtag) {
		headers.set('ETag', object.httpEtag);
	}

	return new Response(object.body, { headers });
};