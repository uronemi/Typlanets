import { describe, expect, it, vi } from 'vitest';

const deleteRecord = vi.fn(async () => true);

vi.mock('cloudflare:workers', () => ({
	env: { DB: {}, BUCKET: { put: async () => Promise.reject(new Error('R2 down')) } }
}));
vi.mock('#lib/server/artifacts.ts', async (importOriginal) => ({
	...(await importOriginal<typeof import('#lib/server/artifacts.ts')>()),
	getUserArtifactUsage: async () => ({ count: 0, totalBytes: 0 }),
	createPublishedArtifact: async () => ({ id: 'id', slug: 'slug1', title: 't', mode: 'pdf', updated_at: '' }),
	deleteAllArtifactObjects: async () => {},
	deletePublishedArtifactRecord: deleteRecord
}));

describe('POST /api/artifacts', () => {
	it('R2 への保存に失敗した新規発行はレコードを残さない', async () => {
		const { POST } = await import('../../routes/api/artifacts/+server.ts');
		const form = new FormData();
		form.set('metadata', JSON.stringify({ title: 't', mode: 'pdf' }));
		form.append('pages', new File(['<svg width="1" height="1" viewBox="0 0 1 1"/>'], '1.svg'));
		const request = new Request('https://example.test/api/artifacts', { method: 'POST', body: form });

		await expect(POST({ request, locals: { user: { id: 'u1' } } } as never)).rejects.toThrow('R2 down');
		expect(deleteRecord).toHaveBeenCalledWith({}, 'slug1', 'u1');
	});
});
