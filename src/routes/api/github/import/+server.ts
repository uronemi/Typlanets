import { json } from '@sveltejs/kit';
import { getValidGitHubAccessToken } from '#lib/server/db/githubConnection.ts';
import { parseGitHubInput } from '#lib/server/githubImport.ts';
import type { RequestHandler } from './$types';

// 中継する tarball の上限（圧縮後）
const MAX_TARBALL_BYTES = 20 * 1024 * 1024;

function errorResponse(status: number, message: string) {
	return json({ error: message, message }, { status });
}

/**
 * GET /api/github/import?repo=owner/repo&branch=...&path=...
 *
 * リポジトリの tarball を 1 回だけ取得し、展開せずにそのままクライアントへ中継する。
 * 展開・サブパス抽出はブラウザ側（src/lib/client/tarball.ts）で行う。
 * Workers Free プランのサブリクエスト上限（50）と CPU 時間（10ms）に収めるための設計。
 */
export const GET: RequestHandler = async ({ url, locals }) => {
	const parsed = parseGitHubInput(url.searchParams.get('repo') ?? '', {
		branch: url.searchParams.get('branch'),
		path: url.searchParams.get('path')
	});
	if (!parsed) {
		return errorResponse(400, '無効なリポジトリ指定または不正なパスです。');
	}

	// ログイン済み＆連携済みならトークンを使い（プライベートリポジトリ対応）、
	// 未ログインの場合は公開リポジトリとして取得する
	let token: string | null = null;
	if (locals.user) {
		try {
			token = await getValidGitHubAccessToken(locals.user.id);
		} catch {
			token = null;
		}
	}

	const ref = parsed.branch ? `/${parsed.branch.split('/').map(encodeURIComponent).join('/')}` : '';
	const tarballUrl = `https://api.github.com/repos/${encodeURIComponent(parsed.owner)}/${encodeURIComponent(parsed.repo)}/tarball${ref}`;

	let upstream: Response;
	try {
		upstream = await fetch(tarballUrl, {
			headers: {
				Accept: 'application/vnd.github+json',
				'User-Agent': 'typlanets-app',
				'X-GitHub-Api-Version': '2022-11-28',
				...(token ? { Authorization: `Bearer ${token}` } : {})
			}
		});
	} catch {
		return errorResponse(502, 'GitHub に接続できませんでした。');
	}

	if (upstream.status === 404) {
		return errorResponse(
			404,
			parsed.branch
				? `リポジトリまたはブランチ "${parsed.branch}" が見つかりません。`
				: token
					? 'リポジトリが見つからないか、アクセス権限がありません。'
					: 'リポジトリが見つかりません（プライベートリポジトリの場合はサインインしてください）。'
		);
	}
	if (upstream.status === 403 || upstream.status === 429) {
		return errorResponse(
			429,
			token
				? 'GitHub API の利用制限に達しました。しばらくしてから再試行してください。'
				: 'GitHub API の利用制限に達しました。サインインすると制限が緩和されます。'
		);
	}
	if (!upstream.ok || !upstream.body) {
		return errorResponse(502, `GitHub からの取得に失敗しました（HTTP ${upstream.status}）。`);
	}

	const declared = Number(upstream.headers.get('content-length') ?? '0');
	if (declared > MAX_TARBALL_BYTES) {
		return errorResponse(413, 'リポジトリが大きすぎます（圧縮後 20 MB まで）。');
	}

	// サイズ上限を超えたら中断するストリーム（内容には触れないので CPU はほぼ使わない）
	let received = 0;
	const limiter = new TransformStream<Uint8Array, Uint8Array>({
		transform(chunk, controller) {
			received += chunk.byteLength;
			if (received > MAX_TARBALL_BYTES) {
				controller.error(new Error('tarball too large'));
				return;
			}
			controller.enqueue(chunk);
		}
	});

	return new Response(upstream.body.pipeThrough(limiter), {
		headers: {
			'Content-Type': 'application/gzip',
			'Cache-Control': 'private, no-store',
			'X-Import-Owner': parsed.owner,
			'X-Import-Repo': parsed.repo,
			'X-Import-Path': encodeURIComponent(parsed.path)
		}
	});
};
