import type { RequestHandler } from './$types';

// Sitemap に絶対 URL が必要なので、リクエストのオリジンから組み立てる。
// 検索から外したいページは Disallow ではなく X-Robots-Tag: noindex（hooks.server.ts）で制御する
// （クロールを禁止すると noindex が読まれず、URL だけが残ることがあるため）。
export const GET: RequestHandler = ({ url }) =>
	new Response(`User-agent: *\nDisallow:\n\nSitemap: ${url.origin}/sitemap.xml\n`, {
		headers: {
			'Content-Type': 'text/plain; charset=utf-8',
			'Cache-Control': 'public, max-age=3600'
		}
	});
