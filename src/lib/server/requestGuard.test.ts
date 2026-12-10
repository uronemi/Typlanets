import { describe, expect, it } from 'vitest';
import { decodePathname, isCrossSiteMutation, isPublicApi } from './requestGuard.ts';

describe('requestGuard', () => {
	it('エンコードされたパスもルーターと同じ形にする', () => {
		expect(decodePathname('/%61pi/fonts/resident')).toBe('/api/fonts/resident');
		expect(decodePathname('/api/a%2Fb/%2541')).toBe('/api/a%2Fb/%2541');
		expect(decodePathname('/%E0%A4%A')).toBeNull();
	});

	it('ログインが必要な API は公開扱いにしない', () => {
		expect(isPublicApi('GET', decodePathname('/api/fonts/%75ser-file/x')!)).toBe(false);
		expect(isPublicApi('GET', '/api/fonts/some-font/a.ttf')).toBe(true);
		expect(isPublicApi('HEAD', '/api/github/status')).toBe(true);
	});

	it('パスによらず別オリジンからの変更を拒否する', () => {
		const url = new URL('https://example.test/%61pi/auth/github/logout');
		const post = (headers: Record<string, string>) => new Request(url, { method: 'POST', headers });
		expect(isCrossSiteMutation(post({ origin: 'https://evil.test' }), url)).toBe(true);
		expect(isCrossSiteMutation(post({ 'sec-fetch-site': 'same-site' }), url)).toBe(true);
		expect(isCrossSiteMutation(post({ origin: 'https://example.test' }), url)).toBe(false);
		expect(isCrossSiteMutation(new Request(url), url)).toBe(false);
	});
});
