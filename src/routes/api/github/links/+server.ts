import { json } from '@sveltejs/kit';
import {
	deleteGitHubLink,
	getGitHubLinkByResource,
	listGitHubLinks,
	updateGitHubLinkSettings,
	upsertGitHubLink,
	type AutoPushMode,
	type GitHubResourceType
} from '../../../../lib/server/db';
import { resolveActorUserId } from '../../../../lib/server/auth';
import { GitHubApiError, normalizeTargetPath } from '../../../../lib/server/github';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ url, locals }) => {
	const userId = await resolveActorUserId(locals);
	const resourceId = url.searchParams.get('resourceId');

	if (resourceId) {
		const link = await getGitHubLinkByResource(userId, resourceId);
		return json({ link });
	}

	const links = await listGitHubLinks(userId);
	return json({ links });
};

export const POST: RequestHandler = async ({ request, locals }) => {
	try {
		const body = (await request.json()) as {
			resourceId?: unknown;
			resourceType?: unknown;
			parentResourceId?: unknown;
			githubRepoId?: unknown;
			owner?: unknown;
			repoName?: unknown;
			branch?: unknown;
			targetPath?: unknown;
		};

		const resourceId = typeof body.resourceId === 'string' ? body.resourceId.trim() : '';
		const resourceType: GitHubResourceType = body.resourceType === 'folder' ? 'folder' : 'project';
		const parentResourceId =
			typeof body.parentResourceId === 'string' && body.parentResourceId.trim()
				? body.parentResourceId.trim()
				: null;
		const githubRepoId = typeof body.githubRepoId === 'string' ? body.githubRepoId.trim() : '';
		const owner = typeof body.owner === 'string' ? body.owner.trim() : '';
		const repoName = typeof body.repoName === 'string' ? body.repoName.trim() : '';
		const branch =
			typeof body.branch === 'string' && body.branch.trim() ? body.branch.trim() : 'main';
		const rawTargetPath = typeof body.targetPath === 'string' ? body.targetPath : '';

		if (!resourceId || !githubRepoId || !owner || !repoName) {
			return json({ error: '紐づけに必要な項目が不足しています。' }, { status: 400 });
		}

		const targetPath = normalizeTargetPath(rawTargetPath);
		const userId = await resolveActorUserId(locals);
		const link = await upsertGitHubLink({
			userId,
			resourceId,
			resourceType,
			parentResourceId,
			githubRepoId,
			owner,
			repoName,
			branch,
			targetPath
		});

		return json({ link });
	} catch (err) {
		if (err instanceof GitHubApiError) {
			return json({ error: err.message }, { status: err.status });
		}
		const message = err instanceof Error ? err.message : '紐づけの保存に失敗しました。';
		return json({ error: message }, { status: 400 });
	}
};

export const PATCH: RequestHandler = async ({ request, locals }) => {
	try {
		const body = (await request.json()) as {
			resourceId?: unknown;
			autoPushMode?: unknown;
			markDirty?: unknown;
		};

		const resourceId = typeof body.resourceId === 'string' ? body.resourceId.trim() : '';
		if (!resourceId) {
			return json({ error: 'resourceId を指定してください。' }, { status: 400 });
		}

		let autoPushMode: AutoPushMode | undefined;
		if (body.autoPushMode !== undefined) {
			if (
				body.autoPushMode === 'inherit' ||
				body.autoPushMode === 'enabled' ||
				body.autoPushMode === 'disabled'
			) {
				autoPushMode = body.autoPushMode;
			} else {
				return json({ error: 'autoPushMode の値が不正です。' }, { status: 400 });
			}
		}

		const markDirty = body.markDirty === true;

		if (autoPushMode === undefined && !markDirty) {
			return json({ error: '更新する項目を指定してください。' }, { status: 400 });
		}

		const userId = await resolveActorUserId(locals);
		const link = await updateGitHubLinkSettings({
			userId,
			resourceId,
			autoPushMode,
			markDirty
		});

		if (!link) {
			return json({ error: 'GitHub リポジトリ紐づけが見つかりません。' }, { status: 404 });
		}

		return json({ link });
	} catch (err) {
		const message = err instanceof Error ? err.message : '紐づけ設定の更新に失敗しました。';
		return json({ error: message }, { status: 400 });
	}
};

export const DELETE: RequestHandler = async ({ url, locals }) => {
	const resourceId = url.searchParams.get('resourceId')?.trim();
	if (!resourceId) {
		return json({ error: 'resourceId を指定してください。' }, { status: 400 });
	}

	const userId = await resolveActorUserId(locals);
	await deleteGitHubLink(userId, resourceId);
	return json({ ok: true });
};