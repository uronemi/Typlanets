/// <reference lib="webworker" />
/**
 * オフライン対応（PWA）の service worker。
 *
 * - ビルドで生成される JS・CSS はインストール時にキャッシュする
 * - コンパイラ WASM・フォント・@preview パッケージ・配布フォントは、初回に取得したものを以後キャッシュから返す
 * - 画面（HTML）はネットワーク優先。オフラインなら最後に取得した画面を返す（編集画面はどの ID でも同じ画面）
 * - それ以外の API（ログイン・GitHub・共有など）は常にネットワーク
 *
 * 新しい版は skipWaiting せず、開いているタブがすべて閉じられてから有効になる
 * （編集中のタブに、読み込み済みのコードと合わない新しいチャンクが混ざらないように）。
 */
import { self } from '$app/service-worker';
import { immutable } from '$app/manifest';

// パスはベースパスからの相対なので、絶対パスにそろえる
const BUILD_FILES = immutable.map((f) => new URL(f.path, self.location.origin + '/').pathname);
// ビルドファイルの一覧からキャッシュの版を決める
const VERSION = hash(BUILD_FILES.join('|'));
const BUILD_CACHE = `typlanets-build-${VERSION}`;
const PAGE_CACHE = `typlanets-pages-${VERSION}`;
// WASM・フォント・パッケージは内容が変わらない（パスに版を含むか、更新されない）ので版をまたいで使う
const ASSET_CACHE = 'typlanets-assets-v1';
const FONT_CACHE = 'typlanets-webfonts-v1';
const KEEP = new Set([BUILD_CACHE, PAGE_CACHE, ASSET_CACHE, FONT_CACHE]);

// オフライン時に返す画面のキー（編集画面はどの ID でも同じ）
const EDITOR_SHELL = '/__typlanets_editor_shell__';

function hash(text: string): string {
	let h = 5381;
	for (let i = 0; i < text.length; i += 1) h = ((h << 5) + h + text.charCodeAt(i)) | 0;
	return (h >>> 0).toString(36);
}

/** トップと編集画面を先に保存しておく（アプリ内の移動では HTML を取得しないため） */
async function precachePages() {
	const cache = await caches.open(PAGE_CACHE);
	await Promise.all(
		[
			['/', '/'],
			['/editor/offline', EDITOR_SHELL]
		].map(async ([url, key]) => {
			try {
				const res = await fetch(url, { credentials: 'same-origin' });
				if (res.ok) await cache.put(key, res);
			} catch {
				// 取れなければ、実際に開いたときに保存する
			}
		})
	);
}

self.addEventListener('install', (event) => {
	event.waitUntil(
		Promise.all([caches.open(BUILD_CACHE).then((cache) => cache.addAll(BUILD_FILES)), precachePages()])
	);
});

self.addEventListener('activate', (event) => {
	event.waitUntil(
		caches.keys().then((keys) => Promise.all(keys.filter((k) => !KEEP.has(k)).map((k) => caches.delete(k))))
	);
});

/** 一度取得したら以後キャッシュから返すもの */
function isLongLivedAsset(url: URL): boolean {
	if (url.origin !== self.location.origin) return false;
	const p = url.pathname;
	if (p.startsWith('/wasm/') || p.startsWith('/fonts/')) return true;
	if (p.startsWith('/api/packages/preview/')) return true;
	// 配布フォント（公開）。ログインが必要な resident / user-file は対象外
	return /^\/api\/fonts\/(?!resident(?:\/|$)|user-file\/)[^/]+\/[^/]+$/.test(p);
}

async function cacheFirst(request: Request, cacheName: string): Promise<Response> {
	const cache = await caches.open(cacheName);
	const hit = await cache.match(request);
	if (hit) return hit;
	const res = await fetch(request);
	// 不透明なレスポンス（Google Fonts）も保存してよい
	if (res.ok || res.type === 'opaque') cache.put(request, res.clone()).catch(() => {});
	return res;
}

function pageKey(url: URL): string {
	return url.pathname.startsWith('/editor/') ? EDITOR_SHELL : url.pathname;
}

async function networkFirstPage(request: Request, url: URL): Promise<Response> {
	const cache = await caches.open(PAGE_CACHE);
	try {
		const res = await fetch(request);
		if (res.ok && res.type === 'basic') cache.put(pageKey(url), res.clone()).catch(() => {});
		return res;
	} catch (err) {
		const hit = (await cache.match(pageKey(url))) ?? (await cache.match('/'));
		if (hit) return hit;
		throw err;
	}
}

self.addEventListener('fetch', (event) => {
	const { request } = event;
	if (request.method !== 'GET') return;
	const url = new URL(request.url);

	// Google Fonts（UI の書体）
	if (url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com') {
		event.respondWith(cacheFirst(request, FONT_CACHE));
		return;
	}
	if (url.origin !== self.location.origin) return;

	if (BUILD_FILES.includes(url.pathname)) {
		event.respondWith(cacheFirst(request, BUILD_CACHE));
		return;
	}
	if (isLongLivedAsset(url)) {
		event.respondWith(cacheFirst(request, ASSET_CACHE));
		return;
	}
	// 共有リンク（/v/）は最新を見せたいので、キャッシュしない
	if (request.mode === 'navigate' && !url.pathname.startsWith('/v/') && !url.pathname.startsWith('/api/')) {
		event.respondWith(networkFirstPage(request, url));
	}
});
