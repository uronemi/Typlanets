import { afterEach, describe, expect, it, vi } from 'vitest';
import { pushProjectFilesToGitHub } from './github.ts';

afterEach(() => vi.unstubAllGlobals());

describe('pushProjectFilesToGitHub', () => {
	it.each([null, 'stale-sha'])('空リポジトリへ 2 ファイルを初回 Push できる（lastCommitSha: %s）', async (lastCommitSha) => {
		vi.stubGlobal('fetch', async (input: string | URL, init?: RequestInit) => {
			const url = String(input);
			const method = init?.method ?? 'GET';
			if (url.includes('/git/ref/heads/')) return Response.json({ message: 'empty' }, { status: 409 });
			if (url.includes('/contents/')) return Response.json({ commit: { sha: 'first' } });
			if (url.endsWith('/git/commits/first')) return Response.json({ sha: 'first', tree: { sha: 'tree1' } });
			if (url.includes('/git/trees/tree1')) return Response.json({ tree: [{ type: 'blob', path: 'main.typ', sha: 'x' }] });
			if (url.endsWith('/git/trees')) return Response.json({ sha: 'tree2' });
			if (url.endsWith('/git/commits')) return Response.json({ sha: 'second' });
			if (method === 'PATCH') return Response.json({});
			throw new Error(`unexpected ${method} ${url}`);
		});

		const result = await pushProjectFilesToGitHub('token', {
			owner: 'o',
			repo: 'r',
			branch: 'main',
			targetPath: '',
			lastCommitSha,
			files: ['main.typ', 'sub.typ'].map((path) => ({ path, kind: 'text' as const, content: 'a' })),
			commitMessage: 'm'
		});

		expect(result).toMatchObject({ status: 'pushed', commitSha: 'second' });
	});
});
