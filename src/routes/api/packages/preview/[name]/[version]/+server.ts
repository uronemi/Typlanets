import { env } from 'cloudflare:workers';
import type { RequestHandler } from './$types';

const PACKAGE_NAME_RE = /^[a-zA-Z0-9_-]+$/;
const PACKAGE_VERSION_RE = /^\d+\.\d+\.\d+(?:-[a-zA-Z0-9.-]+)?$/;

export const GET: RequestHandler = async ({ params }) => {
	const name = params.name?.trim() ?? '';
	const version = params.version?.trim() ?? '';

	if (!PACKAGE_NAME_RE.test(name) || !PACKAGE_VERSION_RE.test(version)) {
		return new Response('Invalid package name or version.', { status: 400 });
	}

	const r2Key = `packages/preview/${name}-${version}.tar.gz`;

	// 1. R2 キャッシュを確認
	const cached = await env.BUCKET.get(r2Key);
	if (cached) {
		const bytes = await cached.arrayBuffer();
		return new Response(bytes, {
			status: 200,
			headers: {
				'Content-Type': 'application/gzip',
				'Cache-Control': 'public, max-age=31536000, immutable',
				'X-Cache': 'HIT'
			}
		});
	}

	// 2. 未キャッシュの場合は公式配布元から取得
	const upstreamUrl = `https://packages.typst.org/preview/${encodeURIComponent(name)}-${encodeURIComponent(version)}.tar.gz`;
	let upstreamRes: Response;
	try {
		upstreamRes = await fetch(upstreamUrl, {
			headers: {
				'User-Agent': 'typlanets-app'
			}
		});
	} catch {
		return new Response('Failed to reach upstream package registry.', { status: 502 });
	}

	if (upstreamRes.status === 404) {
		return new Response('Package not found.', { status: 404 });
	}
	if (!upstreamRes.ok) {
		return new Response(`Upstream registry error (${upstreamRes.status}).`, { status: 502 });
	}

	// R2 を際限なく消費されないよう、パッケージサイズに上限を設ける
	const MAX_PACKAGE_BYTES = 30 * 1024 * 1024;
	const declared = Number(upstreamRes.headers.get('content-length') ?? '0');
	if (declared > MAX_PACKAGE_BYTES) {
		return new Response('Package is too large.', { status: 413 });
	}
	const bytes = await upstreamRes.arrayBuffer();
	if (bytes.byteLength > MAX_PACKAGE_BYTES) {
		return new Response('Package is too large.', { status: 413 });
	}

	// 3. バージョン固定のため R2 に永続キャッシュ
	await env.BUCKET.put(r2Key, bytes, {
		httpMetadata: {
			contentType: 'application/gzip'
		}
	});

	return new Response(bytes, {
		status: 200,
		headers: {
			'Content-Type': 'application/gzip',
			'Cache-Control': 'public, max-age=31536000, immutable',
			'X-Cache': 'MISS'
		}
	});
};