import { isHttpError, json } from '@sveltejs/kit';
import type { Handle } from '@sveltejs/kit/hooks';
import { getSessionUser } from './lib/server/auth';

const UNSAFE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/**
 * 状態を変更する API へのクロスサイトリクエストを拒否する。
 * SvelteKit 標準の CSRF チェックはフォーム系 Content-Type しか対象にしないため、
 * JSON の API も含めて Origin ヘッダで検証する。
 */
function isCrossSiteMutation(request: Request, url: URL): boolean {
	if (!UNSAFE_METHODS.has(request.method)) return false;
	if (!url.pathname.startsWith('/api/')) return false;

	const origin = request.headers.get('origin');
	if (origin) return origin !== url.origin;

	// Origin が無い場合は Sec-Fetch-Site で判定（古いブラウザ・非ブラウザは通す）
	const site = request.headers.get('sec-fetch-site');
	return site !== null && site !== 'same-origin' && site !== 'none';
}

/**
 * ログインなしで呼べる API。ここに無い /api/** はすべてログイン必須（hooks で 401 を返す）。
 * 新しい公開 API を追加するときは必ずここに明示すること。
 */
const PUBLIC_API_RULES: Array<{ methods: string[]; pattern: RegExp }> = [
	// OAuth フロー（logout は未ログインでも害がないので許可）
	{ methods: ['GET'], pattern: /^\/api\/auth\/github\/(login|callback)$/ },
	{ methods: ['POST'], pattern: /^\/api\/auth\/github\/logout$/ },
	// ログイン状態の確認
	{ methods: ['GET'], pattern: /^\/api\/github\/status$/ },
	// 公開リポジトリのインポート（ログイン時はトークンを使う）
	{ methods: ['GET'], pattern: /^\/api\/github\/import$/ },
	// Typst パッケージ・配布フォントのプロキシ
	{ methods: ['GET'], pattern: /^\/api\/packages\/preview\/[^/]+\/[^/]+$/ },
	{ methods: ['GET'], pattern: /^\/api\/fonts\/(?!resident$|resident\/|user-file\/)[^/]+\/[^/]+$/ },
	// 共有リンクの閲覧
	{ methods: ['GET'], pattern: /^\/api\/artifacts\/[^/]+$/ },
	{ methods: ['GET'], pattern: /^\/api\/artifacts\/[^/]+\/(pdf|page\/[^/]+)$/ }
];

function isPublicApi(method: string, pathname: string): boolean {
	const m = method === 'HEAD' ? 'GET' : method;
	return PUBLIC_API_RULES.some((r) => r.methods.includes(m) && r.pattern.test(pathname));
}

const NOINDEX_PREFIXES = ['/v', '/api', '/editor', '/settings', '/open'];

function applySecurityHeaders(response: Response, url: URL): void {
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
	if (NOINDEX_PREFIXES.some((p) => url.pathname === p || url.pathname.startsWith(`${p}/`))) {
		set('X-Robots-Tag', 'noindex, nofollow');
	}
}

export const handle: Handle = async ({ event, resolve }) => {
	if (isCrossSiteMutation(event.request, event.url)) {
		return json({ error: 'クロスサイトリクエストは許可されていません。' }, { status: 403 });
	}

	event.locals.user = await getSessionUser(event.cookies, event.url);

	// 認証が必要な API は、ハンドラに入る前にここでまとめて弾く
	if (
		event.url.pathname.startsWith('/api/') &&
		!event.locals.user &&
		!isPublicApi(event.request.method, event.url.pathname)
	) {
		const message = 'ログインが必要です。';
		const res = json({ error: message, message }, { status: 401 });
		applySecurityHeaders(res, event.url);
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
		if (looksLikeHttpError && event.url.pathname.startsWith('/api/')) {
			const message = typeof body?.message === 'string' ? body.message : 'Error';
			response = json({ error: message, message }, { status: status as number });
		} else {
			if (!looksLikeHttpError) console.error(err);
			throw err;
		}
	}

	try {
		applySecurityHeaders(response, event.url);
	} catch {
		// immutable なヘッダ（fetch をそのまま返した Response など）は付与をスキップ
	}
	return response;
};
