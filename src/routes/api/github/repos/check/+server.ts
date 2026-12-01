import { json } from '@sveltejs/kit';
import { getValidGitHubAccessToken } from '../../../../../lib/server/db';
import { resolveActorUserId } from '../../../../../lib/server/auth';
import { checkRepoTargetPath, GitHubApiError } from '../../../../../lib/server/github';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = async ({ request, locals }) => {
	try {
		const body = (await request.json()) as {
			owner?: unknown;
			repo?: unknown;
			branch?: unknown;
			targetPath?: unknown;
			localFilePaths?: unknown;
		};

		const owner = typeof body.owner === 'string' ? body.owner.trim() : '';
		const repo = typeof body.repo === 'string' ? body.repo.trim() : '';
		const branch = typeof body.branch === 'string' && body.branch.trim() ? body.branch.trim() : 'main';
		const targetPath = typeof body.targetPath === 'string' ? body.targetPath : '';
		const localFilePaths = Array.isArray(body.localFilePaths)
			? body.localFilePaths.filter((p): p is string => typeof p === 'string')
			: [];

		if (!owner || !repo) {
			return json({ error: 'owner と repo は必須です。' }, { status: 400 });
		}

		const userId = await resolveActorUserId(locals);
		const token = await getValidGitHubAccessToken(userId);
		const result = await checkRepoTargetPath(token, {
			owner,
			repo,
			branch,
			targetPath,
			localFilePaths
		});

		return json(result);
	} catch (err) {
		if (err instanceof GitHubApiError) {
			return json({ error: err.message }, { status: err.status });
		}
		const message = err instanceof Error ? err.message : 'リポジトリの確認に失敗しました。';
		return json({ error: message }, { status: 400 });
	}
};