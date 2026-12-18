/**
 * `#import "https://…"` のような GitHub の URL 参照を解決する。
 *
 * Typst は URL を知らないので "https://host/a.typ" を相対パス `https:/host/a.typ` として読む。
 * その場所にファイルを置けば、ソースを書き換えずに import できる。
 */
import { isTextPath, mimeTypeOf } from './fileTypes.ts';
import type { ProjectFile } from './storage/types.ts';

const MAX_REMOTE_FILES = 100;
const MAX_REMOTE_BYTES = 20 * 1024 * 1024;

// import / include、ファイルを読む関数の第 1 引数、CSL ファイルの指定（文字列リテラル）。
// `my-image(` などの別の関数には反応しないよう、直前が識別子の文字でないことを確かめる
const REF_RE =
	/(?<![\w-])(?:(?:import|include)\s*|(?:image|read|csv|json|yaml|toml|xml|cbor|bibliography|plugin)\s*\(\s*|style:\s*(?="[^"\n]*\.csl"))"([^"\\\n]+)"/g;

const URL_RE = /^https:\/\//;

/**
 * 取得に使う URL。GitHub 以外は null（共有されたプロジェクトを開くだけで
 * 任意のサーバーに通信しないようにする）
 */
export function toRawUrl(ref: string): string | null {
	let url: URL;
	try {
		url = new URL(ref);
	} catch {
		return null;
	}
	if (url.protocol !== 'https:') return null;
	if (url.host === 'raw.githubusercontent.com' || url.host === 'gist.githubusercontent.com') return url.href;
	if (url.host !== 'github.com') return null;
	const m = url.pathname.match(/^\/([^/]+)\/([^/]+)\/(?:blob|raw)\/(.+)$/);
	return m ? `https://raw.githubusercontent.com/${m[1]}/${m[2]}/${m[3]}` : null;
}

/** Typst と同じようにパスをまとめる（`//` と `.` を除き、`..` を解決）。ルートより上は null */
function joinPath(dir: string, ref: string): string | null {
	const out: string[] = [];
	for (const part of `${dir}/${ref}`.split('/')) {
		if (part === '' || part === '.') continue;
		if (part !== '..') out.push(part);
		else if (out.pop() === undefined) return null;
	}
	return out.join('/');
}

function refsIn(source: string): string[] {
	return [...source.matchAll(REF_RE)].map((m) => m[1]);
}

export function hasRemoteRefs(sources: string[]): boolean {
	return sources.some((s) => refsIn(s).some((ref) => URL_RE.test(ref)));
}

/**
 * ソースが参照する URL のファイルを、Typst が読みに来るパスに置いた一覧を返す。
 * 取得したファイル内の相対参照もたどる。取得できないものは含めない（コンパイルエラーになる）。
 */
export async function resolveRemoteFiles(
	files: ProjectFile[],
	load: (url: string) => Promise<{ data: Uint8Array; fetchedAt: number } | null>
): Promise<ProjectFile[]> {
	const taken = new Set(files.map((f) => f.path));
	const found: ProjectFile[] = [];
	let totalBytes = 0;

	// base は参照元が URL のファイルのときの、その URL（相対参照の解決に使う）
	const queue: { path: string; source: string; base: string | null }[] = files.flatMap((f) =>
		f.kind === 'text' && f.path.endsWith('.typ') ? [{ path: f.path, source: f.content, base: null }] : []
	);

	for (let i = 0; i < queue.length; i++) {
		const { path, source, base } = queue[i];
		const dir = path.slice(0, path.lastIndexOf('/') + 1);
		// 同じファイルから参照されるものは、まとめて並行に取得する（コンパイルを待たせないため）
		const wanted = new Map<string, { url: string; rawUrl: string }>();
		for (const ref of refsIn(source)) {
			let url: string;
			if (URL_RE.test(ref)) url = ref;
			// "/…" はプロジェクトのルート、"@…" はパッケージなので URL としては扱わない
			else if (base && !ref.startsWith('/') && !ref.startsWith('@') && URL.canParse(ref, base))
				url = new URL(ref, base).href;
			else continue;

			const rawUrl = toRawUrl(url);
			const target = joinPath(dir, ref);
			if (rawUrl && target && !taken.has(target)) wanted.set(target, { url, rawUrl });
		}

		const batch = [...wanted].slice(0, MAX_REMOTE_FILES - found.length);
		const results = await Promise.all(batch.map(([, w]) => load(w.rawUrl)));
		for (const [j, [target, { url }]] of batch.entries()) {
			const loaded = results[j];
			if (!loaded) continue;
			totalBytes += loaded.data.byteLength;
			if (totalBytes > MAX_REMOTE_BYTES) return found;
			taken.add(target);

			// "?raw=true" や "#L10" が付いていても種類を判定できるよう、URL のパス部分を見る
			const name = new URL(url).pathname;
			if (isTextPath(name)) {
				const content = new TextDecoder().decode(loaded.data);
				found.push({ path: target, kind: 'text', content, updatedAt: loaded.fetchedAt });
				if (name.endsWith('.typ')) queue.push({ path: target, source: content, base: url });
			} else {
				found.push({
					path: target,
					kind: 'binary',
					size: loaded.data.byteLength,
					content: loaded.data,
					mimeType: mimeTypeOf(name),
					updatedAt: loaded.fetchedAt
				});
			}
		}
	}
	return found;
}
