import { isHttpError, json } from '@sveltejs/kit';
import type { Handle } from '@sveltejs/kit/hooks';
import { getSessionUser } from './lib/server/auth';
import { decodePathname, isCrossSiteMutation, isPublicApi } from './lib/server/requestGuard';

const NOINDEX_PREFIXES = ['/v', '/api', '/editor', '/settings', '/open'];

function applySecurityHeaders(response: Response, url: URL, pathname: string): void {
	const h = response.headers;
	const set = (name: string, value: string) => {
		if (!h.has(name)) h.set(name, value);
	};
	set('X-Content-Type-Options', 'nosniff');
	set('Referrer-Policy', 'strict-origin-when-cross-origin');
	set('X-Frame-Options', 'SAMEORIGIN');
	set('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
	if (url.protocol === 'https:') {
		set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
	}
	// 共有リンク・API・個人の画面は検索エンジンに載せない（トップだけを載せる）
	if (NOINDEX_PREFIXES.some((p) => pathname === p || pathname.startsWith(`${p}/`))) {
		set('X-Robots-Tag', 'noindex, nofollow');
	}
}

export const handle: Handle = async ({ event, resolve }) => {
	// ルーターはデコード後のパスで解決するので、判定も同じ形で行う（/%61pi/… で素通りさせない）
	const pathname = decodePathname(event.url.pathname);
	if (pathname === null) return new Response('Bad Request', { status: 400 });

	if (isCrossSiteMutation(event.request, event.url)) {
		return json({ error: 'クロスサイトリクエストは許可されていません。' }, { status: 403 });
	}

	event.locals.user = await getSessionUser(event.cookies, event.url);

	// 認証が必要な API は、ハンドラに入る前にここでまとめて弾く
	if (
		pathname.startsWith('/api/') &&
		!event.locals.user &&
		!isPublicApi(event.request.method, pathname)
	) {
		const message = 'ログインが必要です。';
		const res = json({ error: message, message }, { status: 401 });
		applySecurityHeaders(res, event.url, pathname);
		return res;
	}

	let response: Response;
	try {
		response = await resolve(event);
	} catch (err) {
		// 401 や 404 などの HttpError を 500 に握りつぶさない。
		// 開発時の依存再最適化で @sveltejs/kit が二重に読み込まれると instanceof 判定が外れるため、形でも判定する
		const status = (err as { status?: unknown } | null)?.status;
		const body = (err as { body?: { message?: unknown } } | null)?.body;
		const looksLikeHttpError =
			isHttpError(err) || (typeof status === 'number' && status >= 400 && status < 600 && typeof body === 'object');
		if (looksLikeHttpError && pathname.startsWith('/api/')) {
			const message = typeof body?.message === 'string' ? body.message : 'Error';
			response = json({ error: message, message }, { status: status as number });
		} else {
			if (!looksLikeHttpError) console.error(err);
			throw err;
		}
	}

	try {
		applySecurityHeaders(response, event.url, pathname);
	} catch {
		// immutable なヘッダ（fetch をそのまま返した Response など）は付与をスキップ
	}
	return response;
};
