import { describe, expect, it } from 'vitest';
import { parseGitHubInput } from './githubImport.ts';

describe('parseGitHubInput', () => {
	it('API のパスを抜け出す名前を受け付けない', () => {
		expect(parseGitHubInput('a/b', { branch: '../../../../user/emails' })).toBeNull();
		expect(parseGitHubInput('../b')).toBeNull();
		expect(parseGitHubInput('a/b', { branch: 'feature/v1.2' })?.branch).toBe('feature/v1.2');
	});
});
