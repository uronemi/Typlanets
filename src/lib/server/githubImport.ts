export interface ParsedGitHubTarget {
	owner: string;
	repo: string;
	branch?: string;
	path: string;
}

const OWNER_REPO_RE = /^[a-zA-Z0-9_.-]+$/;

export function normalizeRepoSubpath(rawPath: string): string | null {
	const stripped = rawPath.trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
	if (!stripped) return '';

	const parts = stripped.split('/');
	for (const part of parts) {
		if (!part || part === '.' || part === '..') {
			return null;
		}
	}
	return parts.join('/');
}

export function parseGitHubInput(
	input: string,
	overrides?: { branch?: string | null; path?: string | null }
): ParsedGitHubTarget | null {
	const trimmed = input.trim().replace(/\.git$/, '');
	if (!trimmed) return null;

	let owner = '';
	let repo = '';
	let detectedBranch: string | undefined;
	let detectedPath = '';

	if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
		let url: URL;
		try {
			url = new URL(trimmed);
		} catch {
			return null;
		}
		if (url.hostname !== 'github.com' && url.hostname !== 'www.github.com') {
			return null;
		}

		const segments = url.pathname.split('/').filter(Boolean);
		if (segments.length < 2) return null;

		[owner, repo] = segments;

		if (segments.length >= 4 && (segments[2] === 'tree' || segments[2] === 'blob')) {
			detectedBranch = decodeURIComponent(segments[3]);
			if (segments.length > 4) {
				const rawSub = segments.slice(4).map(decodeURIComponent).join('/');
				detectedPath =
					segments[2] === 'blob'
						? rawSub.includes('/')
							? rawSub.slice(0, rawSub.lastIndexOf('/'))
							: ''
						: rawSub;
			}
		}
	} else {
		const segments = trimmed.split('/').filter(Boolean);
		if (segments.length < 2) return null;
		[owner, repo] = segments;
		if (segments.length > 2) {
			detectedPath = segments.slice(2).join('/');
		}
	}

	if (!OWNER_REPO_RE.test(owner) || !OWNER_REPO_RE.test(repo)) {
		return null;
	}

	const finalBranch = overrides?.branch?.trim() || detectedBranch;
	// URL に載せると `.` `..` が解決されて、別の API を指せてしまう
	if ([owner, repo, ...(finalBranch?.split('/') ?? [])].some((s) => s === '.' || s === '..')) {
		return null;
	}
	const rawPath =
		overrides?.path !== undefined && overrides?.path !== null ? overrides.path : detectedPath;
	const cleanPath = normalizeRepoSubpath(rawPath);
	if (cleanPath === null) return null;

	return {
		owner,
		repo,
		branch: finalBranch || undefined,
		path: cleanPath
	};
}