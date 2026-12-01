import { env } from 'cloudflare:workers';
import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import {
	buildArtifactPdfKey,
	getPublishedArtifactBySlug,
	isArtifactExpired
} from '../../../../../lib/server/artifacts';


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
	if (row.allow_pdf_download !== 1) {
		return json({ error: 'PDF download is not enabled for this artifact' }, { status: 403 });
	}

	const object = await bucket.get(buildArtifactPdfKey(row.r2_prefix));
	if (!object) {
		return json({ error: 'PDF asset not found' }, { status: 404 });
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