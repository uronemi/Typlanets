import { json } from '@sveltejs/kit';
import { getValidGitHubAccessToken } from '#lib/server/db/githubConnection.ts';
import { getGitHubLinkByResource, updateGitHubLinkSyncState } from '#lib/server/db/githubLinks.ts';
import { requireUser } from '#lib/server/auth.ts';
import {
	GitHubApiError,
	pushProjectFilesToGitHub,
	type PushFileInput
} from '#lib/server/github.ts';
import type { RequestHandler } from './$types';

const SYNC_LOCK_TIMEOUT_MS = 60_000;

export const POST: RequestHandler = async ({ request, locals }) => {
	const userId = requireUser(locals).id;
	let resourceId = '';
	let lockAcquired = false;

	try {
		const body = (await request.json()) as {
			resourceId?: unknown;
			projectName?: unknown;
			commitMessage?: unknown;
			force?: unknown;
			files?: unknown;
		};

		resourceId = typeof body.resourceId === 'string' ? body.resourceId.trim() : '';
		const projectName =
			typeof body.projectName === 'string' && body.projectName.trim()
				? body.projectName.trim()
				: 'Typst project';
		const commitMessage =
			typeof body.commitMessage === 'string' && body.commitMessage.trim()
				? body.commitMessage.trim()
				: `Update ${projectName}`;
		const force = Boolean(body.force);

		if (!resourceId) {
			return json({ error: 'resourceId を指定してください。' }, { status: 400 });
		}

		if (!Array.isArray(body.files) || body.files.length === 0) {
			return json({ error: 'Push するファイルが指定されていません。' }, { status: 400 });
		}

		const files: PushFileInput[] = [];
		for (const item of body.files) {
			if (!item || typeof item !== 'object') continue;
			const raw = item as {
				path?: unknown;
				kind?: unknown;
				content?: unknown;
				contentBase64?: unknown;
				sha?: unknown;
			};

			if (typeof raw.path !== 'string') continue;

			if (raw.kind === 'text' && typeof raw.content === 'string') {
				files.push({
					path: raw.path,
					kind: 'text',
					content: raw.content
				});
			} else if (raw.kind === 'binary') {
				const base64 =
					typeof raw.content === 'string'
						? raw.content
						: typeof raw.contentBase64 === 'string'
							? raw.contentBase64
							: null;
				if (base64 !== null) {
					files.push({
						path: raw.path,
						kind: 'binary',
						content: base64,
						sha: typeof raw.sha === 'string' && /^[0-9a-f]{40}$/.test(raw.sha) ? raw.sha : undefined
					});
				}
			}
		}

		if (files.length === 0) {
			return json({ error: '有効なファイルデータがありません。' }, { status: 400 });
		}

		const link = await getGitHubLinkByResource(userId, resourceId);
		if (!link) {
			return json(
				{ error: 'このプロジェクトには GitHub リポジトリが紐づけられていません。' },
				{ status: 404 }
			);
		}

		// 二重実行防止ロック（直近 60 秒以内に syncing になった場合はスキップ）
		if (link.syncStatus === 'syncing') {
			const updatedMs = Date.parse(link.updatedAt);
			if (Number.isFinite(updatedMs) && Date.now() - updatedMs < SYNC_LOCK_TIMEOUT_MS) {
				return json(
					{
						syncing: true,
						error: '現在 Push を実行中です。完了までしばらくお待ちください。'
					},
					{ status: 409 }
				);
			}
		}

		const token = await getValidGitHubAccessToken(userId);

		await updateGitHubLinkSyncState({
			userId,
			resourceId,
			syncStatus: 'syncing',
			lastErrorMessage: null
		});
		lockAcquired = true;

		const result = await pushProjectFilesToGitHub(token, {
			owner: link.owner,
			repo: link.repoName,
			branch: link.branch,
			targetPath: link.targetPath,
			lastCommitSha: link.lastCommitSha,
			files,
			commitMessage,
			force
		});

		if (result.status === 'conflict') {
			const updatedLink = await updateGitHubLinkSyncState({
				userId,
				resourceId,
				syncStatus: 'conflict',
				lastErrorMessage: result.message
			});

			return json(
				{
					conflict: true,
					reason: result.reason,
					message: result.message,
					remoteHeadSha: result.remoteHeadSha,
					lastCommitSha: result.lastCommitSha,
					conflictingFiles: result.conflictingFiles,
					link: updatedLink
				},
				{ status: 409 }
			);
		}

		const updatedLink = await updateGitHubLinkSyncState({
			userId,
			resourceId,
			syncStatus: 'synced',
			lastCommitSha: result.commitSha,
			lastSyncedAt: new Date().toISOString(),
			lastErrorMessage: null
		});

		return json({
			ok: true,
			status: result.status,
			commitSha: result.commitSha,
			commitUrl: result.commitUrl,
			fileCount: result.fileCount,
			link: updatedLink
		});
	} catch (err) {
		const message =
			err instanceof GitHubApiError
				? err.message
				: err instanceof Error
					? err.message
					: 'GitHub への Push に失敗しました。';

		if (resourceId && lockAcquired) {
			await updateGitHubLinkSyncState({
				userId,
				resourceId,
				syncStatus: 'error',
				lastErrorMessage: message
			}).catch(() => {});
		}

		const status = err instanceof GitHubApiError ? err.status : 500;
		return json({ error: message }, { status });
	}
};