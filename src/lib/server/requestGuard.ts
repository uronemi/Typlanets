/** SvelteKit のルーターと同じ形にパスをデコードする。壊れたエンコードは null */
export function decodePathname(pathname: string): string | null {
	try {
		return pathname.split('%25').map(decodeURI).join('%25');
	} catch {
		return null;
	}
}

const UNSAFE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/**
 * 状態を変更するクロスサイトリクエストかどうか（パスによらず拒否する）。
 * SvelteKit 標準の CSRF チェックはフォーム系 Content-Type しか対象にしないため、
 * JSON の API も含めて Origin ヘッダで検証する。
 */
export function isCrossSiteMutation(request: Request, url: URL): boolean {
	if (!UNSAFE_METHODS.has(request.method)) return false;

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

export function isPublicApi(method: string, pathname: string): boolean {
	const m = method === 'HEAD' ? 'GET' : method;
	return PUBLIC_API_RULES.some((r) => r.methods.includes(m) && r.pattern.test(pathname));
}
