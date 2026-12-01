export interface GitHubRepoItem {
	id: string;
	owner: string;
	name: string;
	fullName: string;
	private: boolean;
	defaultBranch: string;
	htmlUrl: string;
	updatedAt: string;
}

export interface RepoPathCheckResult {
	normalizedPath: string;
	branchExists: boolean;
	existingFileCount: number;
	conflictingFiles: string[];
}

export class GitHubApiError extends Error {
	status: number;

	constructor(status: number, message: string) {
		super(message);
		this.status = status;
	}
}

export function normalizeTargetPath(raw: string): string {
	const cleaned = raw.trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
	if (!cleaned) return '';

	const segments = cleaned.split('/').filter(Boolean);
	if (segments.some((s) => s === '.' || s === '..')) {
		throw new GitHubApiError(400, '配置先パスに "." や ".." は使用できません。');
	}
	return segments.join('/');
}

async function githubRequest<T>(
	token: string,
	path: string,
	init: RequestInit = {}
): Promise<T> {
	const res = await fetch(`https://api.github.com${path}`, {
		...init,
		headers: {
			Accept: 'application/vnd.github+json',
			Authorization: `Bearer ${token}`,
			'User-Agent': 'typlanets-app',
			'X-GitHub-Api-Version': '2022-11-28',
			...(init.body ? { 'Content-Type': 'application/json' } : {}),
			...(init.headers ?? {})
		}
	});

	if (!res.ok) {
		let detail = '';
		try {
			const errBody = (await res.json()) as {
				message?: string;
				errors?: Array<{ message?: string }>;
			};
			detail = errBody.errors?.[0]?.message || errBody.message || '';
		} catch {
			// ignore JSON parse error
		}
		throw new GitHubApiError(
			res.status,
			detail ? `GitHub API エラー (${res.status}): ${detail}` : `GitHub API エラー (${res.status})`
		);
	}

	return (await res.json()) as T;
}

interface RawGitHubRepo {
	id: number;
	name: string;
	full_name: string;
	private: boolean;
	default_branch: string;
	html_url: string;
	updated_at: string;
	owner: { login: string };
	permissions?: { push?: boolean };
}

function toRepoItem(raw: RawGitHubRepo): GitHubRepoItem {
	return {
		id: String(raw.id),
		owner: raw.owner.login,
		name: raw.name,
		fullName: raw.full_name,
		private: raw.private,
		defaultBranch: raw.default_branch || 'main',
		htmlUrl: raw.html_url,
		updatedAt: raw.updated_at
	};
}

export async function listUserRepos(token: string): Promise<GitHubRepoItem[]> {
	const repos = await githubRequest<RawGitHubRepo[]>(
		token,
		'/user/repos?sort=updated&per_page=100&affiliation=owner,collaborator,organization_member'
	);
	return repos.filter((r) => r.permissions?.push !== false).map(toRepoItem);
}

export async function createUserRepo(
	token: string,
	params: { name: string; description?: string; isPrivate: boolean }
): Promise<GitHubRepoItem> {
	const trimmed = params.name.trim();
	if (!trimmed) {
		throw new GitHubApiError(400, 'リポジトリ名を入力してください。');
	}

	const created = await githubRequest<RawGitHubRepo>(token, '/user/repos', {
		method: 'POST',
		body: JSON.stringify({
			name: trimmed,
			description: params.description?.trim() || undefined,
			private: params.isPrivate,
			auto_init: true
		})
	});

	return toRepoItem(created);
}

interface RawGitTreeResponse {
	tree?: Array<{ path?: string; type?: string }>;
}

export async function checkRepoTargetPath(
	token: string,
	params: {
		owner: string;
		repo: string;
		branch: string;
		targetPath: string;
		localFilePaths: string[];
	}
): Promise<RepoPathCheckResult> {
	const normalizedPath = normalizeTargetPath(params.targetPath);
	const encodedOwner = encodeURIComponent(params.owner);
	const encodedRepo = encodeURIComponent(params.repo);
	const encodedBranch = encodeURIComponent(params.branch || 'main');

	let treeItems: Array<{ path?: string; type?: string }> = [];
	let branchExists = true;

	try {
		const data = await githubRequest<RawGitTreeResponse>(
			token,
			`/repos/${encodedOwner}/${encodedRepo}/git/trees/${encodedBranch}?recursive=1`
		);
		treeItems = data.tree ?? [];
	} catch (err) {
		if (err instanceof GitHubApiError && (err.status === 404 || err.status === 409)) {
			// 409: 空リポジトリ / 404: ブランチ未作成
			branchExists = false;
			treeItems = [];
		} else {
			throw err;
		}
	}

	const prefix = normalizedPath ? `${normalizedPath}/` : '';
	const existingUnderTarget = new Set<string>();

	for (const item of treeItems) {
		if (item.type !== 'blob' || !item.path) continue;
		if (!prefix) {
			existingUnderTarget.add(item.path);
		} else if (item.path.startsWith(prefix)) {
			existingUnderTarget.add(item.path.slice(prefix.length));
		}
	}

	const conflictingFiles = params.localFilePaths
		.map((p) => p.replace(/^\/+/, ''))
		.filter((p) => existingUnderTarget.has(p));

	return {
		normalizedPath,
		branchExists,
		existingFileCount: existingUnderTarget.size,
		conflictingFiles
	};
}

export interface PushFileInput {
	path: string;
	kind: 'text' | 'binary';
	/** kind === 'text' の場合は UTF-8 文字列、kind === 'binary' の場合は Base64 文字列 */
	content: string;
}

export type PushToGitHubResult =
	| {
			status: 'pushed' | 'no_changes';
			commitSha: string;
			commitUrl: string;
			fileCount: number;
	  }
	| {
			status: 'conflict';
			reason: 'remote_ahead' | 'existing_files';
			message: string;
			remoteHeadSha: string;
			lastCommitSha: string | null;
			conflictingFiles: string[];
	  };

interface RawGitRefResponse {
	object: { sha: string };
}

interface RawGitCommitResponse {
	sha: string;
	tree: { sha: string };
}

interface RawGitBlobResponse {
	sha: string;
}

interface RawGitTreeCreatedResponse {
	sha: string;
}

interface RawContentsPutResponse {
	commit: { sha: string };
}

function encodePathSegments(path: string): string {
	return path
		.split('/')
		.filter(Boolean)
		.map((s) => encodeURIComponent(s))
		.join('/');
}

function normalizeRelativeFilePath(raw: string): string {
	const cleaned = raw.trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
	const segments = cleaned.split('/').filter(Boolean);
	if (segments.length === 0 || segments.some((s) => s === '.' || s === '..')) {
		throw new GitHubApiError(400, `不正なファイルパスです: ${raw}`);
	}
	return segments.join('/');
}

function utf8ToBase64(text: string): string {
	const bytes = new TextEncoder().encode(text);
	let binary = '';
	const chunkSize = 0x8000;
	for (let i = 0; i < bytes.length; i += chunkSize) {
		binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
	}
	return btoa(binary);
}

export async function pushProjectFilesToGitHub(
	token: string,
	params: {
		owner: string;
		repo: string;
		branch: string;
		targetPath: string;
		lastCommitSha: string | null;
		files: PushFileInput[];
		commitMessage: string;
		force?: boolean;
	}
): Promise<PushToGitHubResult> {
	if (params.files.length === 0) {
		throw new GitHubApiError(400, 'Push するファイルがありません。');
	}

	const normalizedTarget = normalizeTargetPath(params.targetPath);
	const prefix = normalizedTarget ? `${normalizedTarget}/` : '';
	const branch = params.branch.trim() || 'main';
	const encodedOwner = encodeURIComponent(params.owner);
	const encodedRepo = encodeURIComponent(params.repo);
	const encodedBranchPath = encodePathSegments(branch);
	const repoBase = `/repos/${encodedOwner}/${encodedRepo}`;

	const normalizedFiles = params.files.map((f) => ({
		...f,
		relativePath: normalizeRelativeFilePath(f.path),
		repoPath: `${prefix}${normalizeRelativeFilePath(f.path)}`
	}));

	// 1. リモートの対象ブランチ HEAD を取得
	let remoteHeadSha: string | null = null;
	let isEmptyRepo = false;

	try {
		const ref = await githubRequest<RawGitRefResponse>(
			token,
			`${repoBase}/git/ref/heads/${encodedBranchPath}`
		);
		remoteHeadSha = ref.object.sha;
	} catch (err) {
		if (err instanceof GitHubApiError && err.status === 409) {
			isEmptyRepo = true;
		} else if (err instanceof GitHubApiError && err.status === 404) {
			remoteHeadSha = null;
		} else {
			throw err;
		}
	}

	// 2. 完全な空リポジトリ（409）の場合は Contents API で先頭ファイルを作成し初期コミットを作る
	if (isEmptyRepo) {
		const first = normalizedFiles[0];
		const base64Content =
			first.kind === 'binary' ? first.content : utf8ToBase64(first.content);

		const created = await githubRequest<RawContentsPutResponse>(
			token,
			`${repoBase}/contents/${encodePathSegments(first.repoPath)}`,
			{
				method: 'PUT',
				body: JSON.stringify({
					message: params.commitMessage,
					content: base64Content,
					branch
				})
			}
		);

		remoteHeadSha = created.commit.sha;

		if (normalizedFiles.length === 1) {
			return {
				status: 'pushed',
				commitSha: remoteHeadSha,
				commitUrl: `https://github.com/${params.owner}/${params.repo}/commit/${remoteHeadSha}`,
				fileCount: 1
			};
		}
	}

	// 3. リモートブランチが存在する場合の競合チェックと既存ツリー取得
	let baseTreeSha: string | undefined;
	const existingUnderTarget: string[] = [];

	if (remoteHeadSha) {
		// 既知の lastCommitSha とリモート HEAD が不一致なら競合
		if (params.lastCommitSha && remoteHeadSha !== params.lastCommitSha && !params.force) {
			return {
				status: 'conflict',
				reason: 'remote_ahead',
				message:
					'リモートリポジトリに別の更新があります。ローカルの内容で上書きしてよろしいですか？',
				remoteHeadSha,
				lastCommitSha: params.lastCommitSha,
				conflictingFiles: []
			};
		}

		const headCommit = await githubRequest<RawGitCommitResponse>(
			token,
			`${repoBase}/git/commits/${remoteHeadSha}`
		);
		baseTreeSha = headCommit.tree.sha;

		const remoteTree = await githubRequest<RawGitTreeResponse>(
			token,
			`${repoBase}/git/trees/${baseTreeSha}?recursive=1`
		);

		for (const item of remoteTree.tree ?? []) {
			if (item.type !== 'blob' || !item.path) continue;
			if (!prefix) {
				existingUnderTarget.push(item.path);
			} else if (item.path.startsWith(prefix)) {
				existingUnderTarget.push(item.path);
			}
		}

		// 初回 Push（lastCommitSha === null）時に配置先に同名ファイルが存在する場合は競合確認
		if (!params.lastCommitSha && !params.force) {
			const existingSet = new Set(existingUnderTarget);
			const conflictingFiles = normalizedFiles
				.filter((f) => existingSet.has(f.repoPath))
				.map((f) => f.relativePath);

			if (conflictingFiles.length > 0) {
				return {
					status: 'conflict',
					reason: 'existing_files',
					message: `配置先に同名の既存ファイルが ${conflictingFiles.length} 件あります。上書きしてよろしいですか？`,
					remoteHeadSha,
					lastCommitSha: null,
					conflictingFiles
				};
			}
		}
	}

	// 4. 各ファイルの Blob を作成
	const treeEntries: Array<{
		path: string;
		mode: '100644';
		type: 'blob';
		sha: string | null;
	}> = [];

	const localRepoPathSet = new Set<string>();

	for (const file of normalizedFiles) {
		localRepoPathSet.add(file.repoPath);
		const blob = await githubRequest<RawGitBlobResponse>(token, `${repoBase}/git/blobs`, {
			method: 'POST',
			body: JSON.stringify({
				content: file.content,
				encoding: file.kind === 'binary' ? 'base64' : 'utf-8'
			})
		});

		treeEntries.push({
			path: file.repoPath,
			mode: '100644',
			type: 'blob',
			sha: blob.sha
		});
	}

	// targetPath 配下でローカルから削除されたファイルはリモートからも削除（sha: null）
	for (const existingPath of existingUnderTarget) {
		if (!localRepoPathSet.has(existingPath)) {
			treeEntries.push({
				path: existingPath,
				mode: '100644',
				type: 'blob',
				sha: null
			});
		}
	}

	// 5. 新しい Tree を構築
	const createdTree = await githubRequest<RawGitTreeCreatedResponse>(
		token,
		`${repoBase}/git/trees`,
		{
			method: 'POST',
			body: JSON.stringify({
				...(baseTreeSha ? { base_tree: baseTreeSha } : {}),
				tree: treeEntries
			})
		}
	);

	// 差分がない場合は空コミットを作らず終了
	if (remoteHeadSha && baseTreeSha && createdTree.sha === baseTreeSha) {
		return {
			status: 'no_changes',
			commitSha: remoteHeadSha,
			commitUrl: `https://github.com/${params.owner}/${params.repo}/commit/${remoteHeadSha}`,
			fileCount: normalizedFiles.length
		};
	}

	// 6. Commit を作成
	const createdCommit = await githubRequest<RawGitCommitResponse>(
		token,
		`${repoBase}/git/commits`,
		{
			method: 'POST',
			body: JSON.stringify({
				message: params.commitMessage,
				tree: createdTree.sha,
				parents: remoteHeadSha ? [remoteHeadSha] : []
			})
		}
	);

	// 7. Ref を更新（ブランチ未存在時は新規作成）
	if (remoteHeadSha) {
		await githubRequest(token, `${repoBase}/git/refs/heads/${encodedBranchPath}`, {
			method: 'PATCH',
			body: JSON.stringify({
				sha: createdCommit.sha,
				force: false
			})
		});
	} else {
		await githubRequest(token, `${repoBase}/git/refs`, {
			method: 'POST',
			body: JSON.stringify({
				ref: `refs/heads/${branch}`,
				sha: createdCommit.sha
			})
		});
	}

	return {
		status: 'pushed',
		commitSha: createdCommit.sha,
		commitUrl: `https://github.com/${params.owner}/${params.repo}/commit/${createdCommit.sha}`,
		fileCount: normalizedFiles.length
	};
}

const IMPORT_MAX_FILES = 50;
const IMPORT_MAX_TOTAL_BYTES = 20 * 1024 * 1024; // 20 MB

const TEXT_FILE_EXTENSIONS = new Set([
	'.typ',
	'.txt',
	'.md',
	'.json',
	'.yaml',
	'.yml',
	'.toml',
	'.csv',
	'.bib',
	'.svg',
	'.xml',
	'.css',
	'.js',
	'.ts'
]);

const BINARY_MIME_MAP: Record<string, string> = {
	'.png': 'image/png',
	'.jpg': 'image/jpeg',
	'.jpeg': 'image/jpeg',
	'.gif': 'image/gif',
	'.webp': 'image/webp',
	'.bmp': 'image/bmp',
	'.pdf': 'application/pdf',
	'.ttf': 'font/ttf',
	'.otf': 'font/otf',
	'.woff': 'font/woff',
	'.woff2': 'font/woff2'
};

export interface ImportedRepoFile {
	path: string;
	kind: 'text' | 'binary';
	/** kind === 'text' の場合は UTF-8 文字列、kind === 'binary' の場合は Base64 文字列 */
	content: string;
	mimeType?: string;
	size: number;
}

export interface GitHubImportResult {
	owner: string;
	repo: string;
	branch: string;
	targetPath: string;
	commitSha: string;
	suggestedProjectName: string;
	files: ImportedRepoFile[];
}

function getFileExtension(path: string): string {
	const dotIdx = path.lastIndexOf('.');
	return dotIdx === -1 ? '' : path.slice(dotIdx).toLowerCase();
}

function base64ToUtf8(b64: string): string {
	const cleaned = b64.replace(/\s+/g, '');
	const binary = atob(cleaned);
	const bytes = new Uint8Array(binary.length);
	for (let i = 0; i < binary.length; i++) {
		bytes[i] = binary.charCodeAt(i);
	}
	return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
}

async function githubOptionalAuthRequest<T>(token: string | null, path: string): Promise<T> {
	const headers: Record<string, string> = {
		Accept: 'application/vnd.github+json',
		'User-Agent': 'typlanets-app',
		'X-GitHub-Api-Version': '2022-11-28'
	};
	if (token) {
		headers.Authorization = `Bearer ${token}`;
	}

	const res = await fetch(`https://api.github.com${path}`, { headers });

	if (!res.ok) {
		let detail = '';
		try {
			const errBody = (await res.json()) as {
				message?: string;
				errors?: Array<{ message?: string }>;
			};
			detail = errBody.errors?.[0]?.message || errBody.message || '';
		} catch {
			// ignore JSON parse error
		}
		throw new GitHubApiError(
			res.status,
			detail ? `GitHub API エラー (${res.status}): ${detail}` : `GitHub API エラー (${res.status})`
		);
	}

	return (await res.json()) as T;
}

export async function importGitHubRepository(
	token: string | null,
	params: {
		owner: string;
		repo: string;
		branch?: string;
		targetPath: string;
	}
): Promise<GitHubImportResult> {
	const normalizedTarget = normalizeTargetPath(params.targetPath);
	const encodedOwner = encodeURIComponent(params.owner);
	const encodedRepo = encodeURIComponent(params.repo);
	const repoBase = `/repos/${encodedOwner}/${encodedRepo}`;

	// 1. リポジトリ情報取得（デフォルトブランチ確認）
	let repoMeta: { default_branch: string };
	try {
		repoMeta = await githubOptionalAuthRequest<{ default_branch: string }>(token, repoBase);
	} catch (err) {
		if (err instanceof GitHubApiError && err.status === 404) {
			throw new GitHubApiError(
				404,
				token
					? 'リポジトリが見つからないか、アクセス権限がありません。'
					: 'リポジトリが見つかりません（プライベートリポジトリの場合は GitHub でサインインしてください）。'
			);
		}
		throw err;
	}

	const branch = params.branch?.trim() || repoMeta.default_branch || 'main';

	// 2. ブランチ HEAD コミットとツリー SHA を取得
	let branchMeta: { commit: { sha: string; commit: { tree: { sha: string } } } };
	try {
		branchMeta = await githubOptionalAuthRequest(
			token,
			`${repoBase}/branches/${encodePathSegments(branch)}`
		);
	} catch (err) {
		if (err instanceof GitHubApiError && err.status === 404) {
			throw new GitHubApiError(404, `ブランチ "${branch}" が見つかりません。`);
		}
		throw err;
	}

	const commitSha = branchMeta.commit.sha;
	const treeSha = branchMeta.commit.commit.tree.sha;

	// 3. 再帰ツリー取得とファイル数・合計サイズ検証
	const treeData = await githubOptionalAuthRequest<{
		tree?: Array<{ path?: string; type?: string; sha?: string; size?: number }>;
	}>(token, `${repoBase}/git/trees/${treeSha}?recursive=1`);

	const prefix = normalizedTarget ? `${normalizedTarget}/` : '';
	const candidateBlobs = (treeData.tree ?? []).filter(
		(item): item is { path: string; type: 'blob'; sha: string; size?: number } => {
			if (item.type !== 'blob' || !item.path || !item.sha) return false;
			return !prefix || item.path.startsWith(prefix);
		}
	);

	if (candidateBlobs.length === 0) {
		throw new GitHubApiError(
			404,
			normalizedTarget
				? `指定パス "${normalizedTarget}" にファイルが見つかりません。`
				: 'リポジトリ内にファイルがありません。'
		);
	}

	if (candidateBlobs.length > IMPORT_MAX_FILES) {
		throw new GitHubApiError(
			413,
			`ファイル数が上限（${IMPORT_MAX_FILES} 件）を超えています（対象: ${candidateBlobs.length} 件）。サブパスを指定してください。`
		);
	}

	let totalBytes = 0;
	for (const blob of candidateBlobs) {
		totalBytes += blob.size ?? 0;
		if (totalBytes > IMPORT_MAX_TOTAL_BYTES) {
			throw new GitHubApiError(413, '合計ファイルサイズが上限（20 MB）を超えています。');
		}
	}

	// 4. 各 Blob を並列取得して text / binary に変換
	const files: ImportedRepoFile[] = await Promise.all(
		candidateBlobs.map(async (blob) => {
			const rawRelPath = prefix ? blob.path.slice(prefix.length) : blob.path;
			const relPath = normalizeRelativeFilePath(rawRelPath);
			const ext = getFileExtension(relPath);
			const isText = TEXT_FILE_EXTENSIONS.has(ext);

			const blobData = await githubOptionalAuthRequest<{ content: string }>(
				token,
				`${repoBase}/git/blobs/${blob.sha}`
			);
			const rawBase64 = blobData.content.replace(/\s+/g, '');

			if (isText) {
				return {
					path: relPath,
					kind: 'text',
					content: base64ToUtf8(rawBase64),
					size: blob.size ?? 0
				};
			}

			return {
				path: relPath,
				kind: 'binary',
				content: rawBase64,
				mimeType: BINARY_MIME_MAP[ext] ?? 'application/octet-stream',
				size: blob.size ?? 0
			};
		})
	);

	const suggestedProjectName = normalizedTarget
		? `${params.repo} (${normalizedTarget.split('/').pop()})`
		: `${params.owner}/${params.repo}`;

	return {
		owner: params.owner,
		repo: params.repo,
		branch,
		targetPath: normalizedTarget,
		commitSha,
		suggestedProjectName,
		files
	};
}