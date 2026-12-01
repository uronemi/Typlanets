import { json } from '@sveltejs/kit';
import { getValidGitHubAccessToken } from '../../../../lib/server/db';
import { resolveActorUserId } from '../../../../lib/server/auth';
import { createUserRepo, GitHubApiError, listUserRepos } from '../../../../lib/server/github';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ locals }) => {
	try {
		const userId = await resolveActorUserId(locals);
		const token = await getValidGitHubAccessToken(userId);
		const repos = await listUserRepos(token);
		return json({ repos });
	} catch (err) {
		if (err instanceof GitHubApiError) {
			return json({ error: err.message }, { status: err.status });
		}
		const message = err instanceof Error ? err.message : 'リポジトリ一覧の取得に失敗しました。';
		return json({ error: message }, { status: 400 });
	}
};

export const POST: RequestHandler = async ({ request, locals }) => {
	try {
		const body = (await request.json()) as {
			name?: unknown;
			description?: unknown;
			isPrivate?: unknown;
		};

		const name = typeof body.name === 'string' ? body.name : '';
		const description = typeof body.description === 'string' ? body.description : undefined;
		const isPrivate = body.isPrivate !== false;

		const userId = await resolveActorUserId(locals);
		const token = await getValidGitHubAccessToken(userId);
		const repo = await createUserRepo(token, { name, description, isPrivate });

		return json({ repo }, { status: 201 });
	} catch (err) {
		if (err instanceof GitHubApiError) {
			return json({ error: err.message }, { status: err.status });
		}
		const message = err instanceof Error ? err.message : 'リポジトリの作成に失敗しました。';
		return json({ error: message }, { status: 400 });
	}
};