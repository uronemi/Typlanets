import { svelte } from '@sveltejs/vite-plugin-svelte';
import { defineConfig } from 'vitest/config';

// ロジック単体テスト用の設定（SvelteKit / Cloudflare プラグインは読み込まない）。
// i18n.svelte.ts などルーン（$state）を使うモジュールを読み込めるよう、Svelte のコンパイルだけ有効にする
export default defineConfig({
	plugins: [svelte({ compilerOptions: { runes: true } })],
	test: {
		include: ['src/**/*.test.ts'],
		environment: 'node'
	}
});
