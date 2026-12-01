import { json } from '@sveltejs/kit';
import { resolveActorUserId } from '../../../../lib/server/auth';
import { getValidGitHubAccessToken } from '../../../../lib/server/db';
import { GitHubApiError, importGitHubRepository } from '../../../../lib/server/github';
import { parseGitHubInput } from '../../../../lib/githubImport';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ url, locals }) => {
	const repoParam = url.searchParams.get('repo') ?? '';
	const branchParam = url.searchParams.get('branch');
	const pathParam = url.searchParams.get('path');

	const parsed = parseGitHubInput(repoParam, {
		branch: branchParam,
		path: pathParam
	});

	if (!parsed) {
		const message = '無効なリポジトリ指定または不正なパスです。';
		return json({ error: message, message }, { status: 400 });
	}

	// ログイン済み＆GitHub連携済みならトークンを取得し、
	// 未ログイン・未連携の場合は token = null のまま公開リポジトリとして取得する
	let token: string | null = null;
	try {
		const userId = await resolveActorUserId(locals);
		token = await getValidGitHubAccessToken(userId);
	} catch {
		token = null;
	}

	try {
		const result = await importGitHubRepository(token, {
			owner: parsed.owner,
			repo: parsed.repo,
			branch: parsed.branch,
			targetPath: parsed.path
		});
		return json(result);
	} catch (err) {
		const message =
			err instanceof GitHubApiError
				? err.message
				: err instanceof Error
					? err.message
					: 'GitHub リポジトリの読み込み中に予期しないエラーが発生しました。';
		const status = err instanceof GitHubApiError ? err.status : 502;
		return json({ error: message, message }, { status });
	}
};