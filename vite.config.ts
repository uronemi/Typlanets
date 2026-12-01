import adapter from '@sveltejs/adapter-cloudflare';
import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vite';

export default defineConfig({
	plugins: [
		sveltekit({
			compilerOptions: {
				// Force runes mode for the project, except for libraries. Can be removed in svelte 6.
				runes: ({ filename }) =>
					filename.split(/[/\\]/).includes('node_modules') ? undefined : true
			},
			adapter: adapter()
		})
	],
	optimizeDeps: {
		exclude: [
			'@myriaddreamin/typst-ts-web-compiler',
			'@myriaddreamin/typst-ts-renderer'
		]
	},
	ssr: {
		optimizeDeps: {
			// @sveltejs/kit を SSR 用に事前バンドルすると kit が二重に読み込まれ、
			// error() / redirect() が HttpError と認識されず 500 になるため除外する
			exclude: ['@sveltejs/kit']
		}
	}
});