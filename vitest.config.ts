import { defineConfig } from 'vitest/config';

// ロジック単体テスト用の設定（SvelteKit / Cloudflare プラグインは読み込まない）
export default defineConfig({
	test: {
		include: ['src/**/*.test.ts'],
		environment: 'node'
	}
});
