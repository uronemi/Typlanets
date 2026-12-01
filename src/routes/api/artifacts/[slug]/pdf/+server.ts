import { env } from 'cloudflare:workers';
import { error } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import {
	buildArtifactPdfKey,
	getPublishedArtifactBySlug,
	isArtifactExpired
} from '../../../../../lib/server/artifacts';

function getBindings(platform: App.Platform | undefined) {
	const workerEnv = env as Partial<App.Platform['env']>;
	return {
		db: workerEnv.DB ?? platform?.env?.DB,
		bucket: workerEnv.BUCKET ?? platform?.env?.BUCKET
	};
}

function buildPdfContentDisposition(title: string): string {
	const safeBase = title.replace(/[/\\?%*:|"<>]/g, '_').trim() || 'document';
	const asciiFallback = safeBase.replace(/[^\x20-\x7E]/g, '_') + '.pdf';
	const utf8Encoded = encodeURIComponent(`${safeBase}.pdf`);
	return `attachment; filename="${asciiFallback}"; filename*=UTF-8''${utf8Encoded}`;
}

/**
 * GET /api/artifacts/[slug]/pdf
 * allow_pdf_download = 1 の場合のみ R2 から output.pdf を配信する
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
	if (row.allow_pdf_download !== 1) {
		throw error(403, 'PDF download is not enabled for this artifact');
	}

	const object = await bucket.get(buildArtifactPdfKey(row.r2_prefix));
	if (!object) {
		throw error(404, 'PDF asset not found');
	}

	const headers = new Headers({
		'Content-Type': 'application/pdf',
		'Content-Disposition': buildPdfContentDisposition(row.title),
		'X-Content-Type-Options': 'nosniff',
		'Cache-Control': 'public, max-age=300'
	});
	if (object.httpEtag) {
		headers.set('ETag', object.httpEtag);
	}

	return new Response(object.body, { headers });
};