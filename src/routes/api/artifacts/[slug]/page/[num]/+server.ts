import { env } from 'cloudflare:workers';
import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import {
	buildArtifactPageKey,
	getPublishedArtifactBySlug,
	isArtifactExpired,
	SAFE_SVG_RESPONSE_HEADERS
} from '../../../../../../lib/server/artifacts';


/**
 * GET /api/artifacts/[slug]/page/[num]
 * R2 から指定ページの SVG を配信する
 */
export const GET: RequestHandler = async ({ params }) => {
	if (!/^[1-9]\d*$/.test(params.num)) {
		return json({ error: 'Invalid page number' }, { status: 400 });
	}
	const pageNum = Number.parseInt(params.num, 10);

	const db = env.DB;
	const bucket = env.BUCKET;

	const row = await getPublishedArtifactBySlug(db, params.slug);
	if (!row) {
		return json({ error: 'Artifact not found' }, { status: 404 });
	}
	if (isArtifactExpired(row.expires_at)) {
		return json({ error: 'This shared link has expired' }, { status: 410 });
	}
	if (pageNum > row.page_count) {
		return json({ error: 'Page out of range' }, { status: 404 });
	}

	const object = await bucket.get(buildArtifactPageKey(row.r2_prefix, pageNum));
	if (!object) {
		return json({ error: 'Page asset not found' }, { status: 404 });
	}

	const headers = new Headers(SAFE_SVG_RESPONSE_HEADERS);
	headers.set('Cache-Control', 'public, max-age=300');
	if (object.httpEtag) {
		headers.set('ETag', object.httpEtag);
	}

	return new Response(object.body, { headers });
};