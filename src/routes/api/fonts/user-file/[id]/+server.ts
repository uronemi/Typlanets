import { env } from 'cloudflare:workers';
import { getUserResidentFontById } from '../../../../../lib/server/db';
import { fontContentType } from '../../../../../lib/fontName';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ params, locals }) => {
	if (!locals.user) {
		return new Response('Unauthorized', { status: 401 });
	}

	const font = await getUserResidentFontById(locals.user.id, params.id);
	if (!font || font.sourceType !== 'upload' || !font.r2Key) {
		return new Response('Not Found', { status: 404 });
	}

	const obj = await env.BUCKET.get(font.r2Key);
	if (!obj) {
		return new Response('Not Found', { status: 404 });
	}

	return new Response(obj.body, {
		headers: {
			'Content-Type':
				obj.httpMetadata?.contentType ?? fontContentType(font.fileName ?? ''),
			'Cache-Control': 'private, max-age=31536000, immutable'
		}
	});
};