import { t } from '#lib/ui/i18n.svelte.ts';
import { ensureCatalogFontsFor, getUserFontBytes } from './userFonts';
import { listGlobalPreloadFiles } from './preloadFiles';
import { hasRemoteRefs, resolveRemoteFiles } from './remoteImports';
import { loadRemote } from './remoteCache';
import type { ProjectFile } from './storage/types';
import { insertSlideMarkers, parseSlides, slideStartPages, SLIDE_MARKER_LABEL, type MarkerInsert } from './slideParser';

/* ------------------------------------------------------------------ */
/* typst.ts の初期化                                                   */
/* ------------------------------------------------------------------ */

let typstPromise: Promise<TypstInstance> | null = null;

type TypstInstance = import('@myriaddreamin/typst.ts/contrib/snippet').TypstSnippet;

// typst の初期化は 1 回だけ行い、結果を使い回す（失敗時は次回再試行できるよう破棄する）
export async function getTypst() {
  typstPromise ??= initTypst().catch((err) => {
    typstPromise = null;
    throw err;
  });
  return typstPromise;
}

/**
 * フォント追加・削除後などに typst を作り直す。
 * 次回のコンパイル時に新しいフォント構成で再初期化される。
 */
export async function resetTypst(): Promise<void> {
  await enqueue(async () => {
    typstPromise = null;
    mounted.clear();
  });
}

/**
 * コンパイラの WASM（約 27 MiB）は Cloudflare Workers の静的アセット上限（25 MiB）を超えるため、
 * gzip 圧縮したファイルを配信し、ブラウザ側で展開する。
 * 配信側が Content-Encoding を付けて自動展開済みで届いた場合にも対応する。
 * typst.ts を更新したときは `npm run wasm` で作り直すこと。
 */
async function loadCompilerWasm(): Promise<Response> {
  const res = await fetch(`/wasm/typst_ts_web_compiler_bg.wasm.gz?v=${__TYPST_VERSION__}`);
  if (!res.ok) throw new Error(t`コンパイラの読み込みに失敗しました（HTTP ${res.status}）`);
  const bytes = new Uint8Array(await res.arrayBuffer());
  const isGzip = bytes[0] === 0x1f && bytes[1] === 0x8b;
  const body = isGzip
    ? new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip') as unknown as ReadableWritablePair<Uint8Array, Uint8Array>)
    : bytes;
  return new Response(body, { headers: { 'Content-Type': 'application/wasm' } });
}

async function initTypst() {
  const [{ TypstSnippet }, { loadFonts, MemoryAccessModel, FetchPackageRegistry }, userFonts] =
    await Promise.all([
      import('@myriaddreamin/typst.ts/contrib/snippet'),
      import('@myriaddreamin/typst.ts'),
      getUserFontBytes()
    ]);

  // @preview パッケージを自前プロキシ（Cloudflare R2 キャッシュ）経由で取得するレジストリ
  class R2ProxyPackageRegistry extends FetchPackageRegistry {
    override resolvePath(spec: { namespace: string; name: string; version: string }): string {
      return `/api/packages/preview/${encodeURIComponent(spec.name)}/${encodeURIComponent(spec.version)}`;
    }

    override pullPackageData(spec: {
      namespace: string;
      name: string;
      version: string;
    }): Uint8Array | undefined {
      try {
        return super.pullPackageData(spec);
      } catch {
        return undefined;
      }
    }
  }

  const accessModel = new MemoryAccessModel();
  const packageRegistry = new R2ProxyPackageRegistry(accessModel);

  // グローバルの $typst ではなく独立インスタンスを作る（resetTypst でフォント構成を作り直せるように）
  const instance = new TypstSnippet();
  instance.use(
    TypstSnippet.withAccessModel(accessModel),
    TypstSnippet.withPackageRegistry(packageRegistry)
  );
  instance.setCompilerInitOptions({
    getModule: loadCompilerWasm,
    // 起動時に読み込むフォント（既定の和文フォント ＋ ユーザー追加フォント）
    beforeBuild: [loadFonts(['/fonts/ipaexg.ttf', '/fonts/ipaexm.ttf', ...userFonts])]
  });
  instance.setRendererInitOptions({
    getModule: () => `/wasm/typst_ts_renderer_bg.wasm?v=${__TYPST_VERSION__}`
  });
  return instance;
}

/* ------------------------------------------------------------------ */
/* 型                                                                  */
/* ------------------------------------------------------------------ */

export type Diagnostic = {
  severity: 'error' | 'warning';
  message: string;
  startLine: number; // 1 始まり
  startCol: number; // 1 始まり
  endLine: number; // 1 始まり
  endCol: number; // 1 始まり
  range: string;
  path?: string; // 別ファイルで発生した場合の相対パス
};

export type CompileResult =
  | {
      ok: true;
      svg: string;
      diagnostics: Diagnostic[];
      /** trackSlides 指定時のみ。各スライド（カード）の開始ページ（0 始まり） */
      slideStarts?: number[];
      usesUrls?: boolean;
    }
  | { ok: false; error: string; diagnostics: Diagnostic[]; usesUrls?: boolean };

export type PdfResult = { ok: true; pdf: Uint8Array } | { ok: false; error: string };

/** スライドモード時に適用する用紙プリセット（null なら文書側の設定に従う） */
export type PagePreset = 'presentation-16-9' | 'presentation-4-3' | null;

export interface CompileInput {
  files: ProjectFile[];
  entryFile: string;
  preloadFiles?: ProjectFile[];
  inputs?: Record<string, string>;
  pagePreset?: PagePreset;
  /** スライドモードのプレビューで、各カードがどのページから始まるかも調べる */
  trackSlides?: boolean;
}

/** エントリファイルに差し込んだカードの目印 */
type SlideTracking = { entryPath: string; inserts: MarkerInsert[]; slideCount: number };

/* ------------------------------------------------------------------ */
/* 直列化キュー                                                        */
/* ------------------------------------------------------------------ */

// typst のコンパイラは 1 つの仮想ファイルシステムを共有するため、
// すべての処理をこのキューで直列に実行する（並行実行するとファイルの差し替えが競合する）
let queue: Promise<unknown> = Promise.resolve();

function enqueue<T>(task: () => Promise<T>): Promise<T> {
  const run = queue.then(task, task);
  queue = run.catch(() => {});
  return run;
}

/* ------------------------------------------------------------------ */
/* 仮想ファイルシステムの差分同期                                      */
/* ------------------------------------------------------------------ */

type TypstCompilerLike = {
  addSource(path: string, content: string): void | Promise<void>;
  mapShadow(path: string, content: Uint8Array): void | Promise<void>;
  unmapShadow(path: string): void;
};

const PROJECT_ROOT = '/project/';
const WRAPPER_ENTRY = '__typlanets_entry__.typ';

type MountedEntry = { kind: 'text'; content: string } | { kind: 'binary'; ref: Uint8Array; updatedAt: number };

// 仮想パス → 現在マウントしている内容
const mounted = new Map<string, MountedEntry>();

const toVirtualPath = (rel: string) => PROJECT_ROOT + rel.replace(/^\/+/, '');

async function syncFiles(compiler: TypstCompilerLike, files: ProjectFile[]): Promise<void> {
  const wanted = new Map<string, ProjectFile>();
  for (const f of files) wanted.set(toVirtualPath(f.path), f);

  // 不要になったファイルを外す
  for (const vpath of [...mounted.keys()]) {
    if (!wanted.has(vpath)) {
      try {
        compiler.unmapShadow(vpath);
      } catch {}
      mounted.delete(vpath);
    }
  }

  // 追加・変更されたファイルだけを載せ直す
  for (const [vpath, f] of wanted) {
    const prev = mounted.get(vpath);
    if (f.kind === 'text') {
      if (prev?.kind === 'text' && prev.content === f.content) continue;
      await compiler.addSource(vpath, f.content);
      mounted.set(vpath, { kind: 'text', content: f.content });
    } else {
      if (prev?.kind === 'binary' && prev.ref === f.content && prev.updatedAt === f.updatedAt) continue;
      await compiler.mapShadow(vpath, f.content);
      mounted.set(vpath, { kind: 'binary', ref: f.content, updatedAt: f.updatedAt });
    }
  }
}

// グローバルプリロード → プロジェクトプリロード → 通常ファイル の優先度でマージする
async function mergeFiles(input: CompileInput): Promise<{ files: ProjectFile[]; tracking: SlideTracking | null; usesUrls: boolean }> {
  let globalFiles: ProjectFile[] = [];
  try {
    globalFiles = await listGlobalPreloadFiles();
  } catch {}

  const merged = new Map<string, ProjectFile>();
  for (const f of globalFiles) merged.set(f.path, f);
  for (const f of input.preloadFiles ?? []) merged.set(f.path, f);
  for (const f of input.files) merged.set(f.path, f);
  // ソースが URL で参照しているファイル（GitHub）を取得して載せる
  const own = [...merged.values()];
  const usesUrls = hasRemoteRefs(own.flatMap((f) => (f.kind === 'text' ? [f.content] : [])));
  for (const f of await resolveRemoteFiles(own, loadRemote)) merged.set(f.path, f);

  let tracking: SlideTracking | null = null;
  const entry = merged.get(input.entryFile);
  if (input.trackSlides && entry?.kind === 'text') {
    const { source, inserts } = insertSlideMarkers(entry.content);
    const slideCount = inserts.length === 0 ? 0 : countSlides(entry.content);
    if (inserts.length > 0) {
      merged.set(entry.path, { ...entry, content: source });
      tracking = { entryPath: entry.path, inserts, slideCount };
    }
  }

  // スライド用紙設定は、元ファイルを書き換えず「設定＋include」だけのラッパーで行う。
  // 元ファイルの行番号・列番号は一切ずれない。
  if (input.pagePreset) {
    const entryLiteral = JSON.stringify(input.entryFile.replace(/^\/+/, ''));
    merged.set(WRAPPER_ENTRY, {
      path: WRAPPER_ENTRY,
      kind: 'text',
      content: `#set page(paper: "${input.pagePreset}")\n#include ${entryLiteral}\n`,
      updatedAt: 0
    });
  }
  return { files: Array.from(merged.values()), tracking, usesUrls };
}

function countSlides(source: string): number {
  return parseSlides(source).cards.filter((c) => c.kind === 'slide').length;
}

/** 目印を差し込んだ行の診断の列番号を、元のソースの列番号に戻す */
function restoreColumns(diagnostics: Diagnostic[], tracking: SlideTracking | null): Diagnostic[] {
  if (!tracking) return diagnostics;
  const fix = (line: number, col: number) => {
    let shift = 0;
    for (const ins of tracking.inserts) {
      if (ins.line === line && col > ins.col) shift += Math.min(ins.length, col - ins.col);
    }
    return col - shift;
  };
  return diagnostics.map((d) => {
    if ((d.path ?? '') !== tracking.entryPath) return d;
    return { ...d, startCol: fix(d.startLine, d.startCol), endCol: fix(d.endLine, d.endCol) };
  });
}

/** 診断が差し込んだ目印の位置で起きているか（目印のせいでエラーになった可能性がある） */
function touchesMarker(diagnostics: Diagnostic[], tracking: SlideTracking): boolean {
  return diagnostics.some(
    (d) =>
      d.severity === 'error' &&
      (d.path ?? '') === tracking.entryPath &&
      tracking.inserts.some((ins) => ins.line >= d.startLine && ins.line <= d.endLine)
  );
}

function mainPathOf(input: CompileInput): string {
  return toVirtualPath(input.pagePreset ? WRAPPER_ENTRY : input.entryFile);
}

/* ------------------------------------------------------------------ */
/* 診断                                                                */
/* ------------------------------------------------------------------ */

/** 内部のラッパーエントリで発生した診断（include のトレース）は利用者のファイルではないので除外する */
function parseDiagnostics(list: unknown): Diagnostic[] {
  return Array.isArray(list) ? list.map(parseDiagnostic).filter((d) => d.path !== WRAPPER_ENTRY) : [];
}

// "1:2-1:9"（0 始まり）を 1 始まりの行・列に変換する
function parseDiagnostic(raw: Partial<Record<'range' | 'severity' | 'path' | 'message', unknown>> | null | undefined): Diagnostic {
  const range = String(raw?.range ?? '');
  const m = range.match(/^(\d+):(\d+)-(\d+):(\d+)$/);
  const startLine = m ? Number(m[1]) + 1 : 1;
  const startCol = m ? Number(m[2]) + 1 : 1;
  const endLine = m ? Number(m[3]) + 1 : startLine;
  const endCol = m ? Number(m[4]) + 1 : startCol;
  const severity = String(raw?.severity ?? '').toLowerCase() === 'warning' ? 'warning' : 'error';
  const rawPath = typeof raw?.path === 'string' ? raw.path : undefined;
  const path = rawPath ? rawPath.replace(/^\/project\//, '').replace(/^\/+/, '') : undefined;
  return {
    severity,
    message: friendlyMessage(String(raw?.message ?? t('不明なエラー'))),
    startLine,
    startCol,
    endLine,
    endCol,
    range,
    path
  };
}

// typst.ts の英語メッセージのうち、原因が分かりにくいものを置き換える
function friendlyMessage(message: string): string {
  // 存在しないファイルは「プロジェクト外へのアクセス」として報告される
  if (message.startsWith('failed to load file (access denied)')) {
    return t('ファイルが見つかりません。パスと、プリロード・共通テンプレートにファイルがあるかを確認してください。URL の場合は、公開されている GitHub のファイルかを確認してください。');
  }
  const version = message.match(/package requires Typst ([\d.]+) or newer \(current version is ([\d.]+)\)/);
  if (version) {
    return t`このパッケージは Typst ${version[1]} 以上が必要です（Typlanets は ${version[2]}）。古い版のパッケージを指定してください。`;
  }
  return message;
}

function formatDiagnostics(diagnostics: Diagnostic[]): string {
  return diagnostics
    .map((d) => `${d.path ? `${d.path} ` : ''}${t`${d.startLine}行目:${d.startCol}列目`} [${d.severity}] ${d.message}`)
    .join('\n');
}

/* ------------------------------------------------------------------ */
/* 公開 API                                                            */
/* ------------------------------------------------------------------ */

let previewGeneration = 0;

/**
 * キュー内で呼ぶ。ファイルをまとめ、ソースで使われている配布フォントを必要なら取得してから typst を返す。
 * 新しいフォントを取得したときは、そのフォントを読み込むよう typst を作り直す。
 */
async function prepare(input: CompileInput) {
  const { files: allFiles, tracking, usesUrls } = await mergeFiles(input);
  const texts = allFiles.flatMap((f) => (f.kind === 'text' ? [f.content] : []));
  if (await ensureCatalogFontsFor(texts)) {
    typstPromise = null;
    mounted.clear();
  }
  return { typst: await getTypst(), allFiles, tracking, usesUrls };
}

async function runSvgCompile(input: CompileInput, isStale: () => boolean): Promise<CompileResult | null> {
  if (isStale()) return null;
  try {
    const prepared = await prepare(input);
    const { typst, usesUrls } = prepared;
    let { allFiles, tracking } = prepared;
    if (isStale()) return null;
    const compiler = await typst.getCompiler();
    const mainFilePath = mainPathOf(input);
    const inputs = input.inputs ?? {};

    await syncFiles(compiler, allFiles);
    let res = await compiler.compile({ mainFilePath, inputs, diagnostics: 'full' });
    if (isStale()) return null;

    // 目印のせいで壊れた可能性があれば、目印なしでやり直す
    if (tracking && !res?.result && touchesMarker(parseDiagnostics(res?.diagnostics), tracking)) {
      ({ files: allFiles } = await mergeFiles({ ...input, trackSlides: false }));
      tracking = null;
      await syncFiles(compiler, allFiles);
      res = await compiler.compile({ mainFilePath, inputs, diagnostics: 'full' });
      if (isStale()) return null;
    }

    const diagnostics = restoreColumns(parseDiagnostics(res?.diagnostics), tracking);

    if (res?.result) {
      const svg = await typst.svg({ vectorData: res.result });
      if (isStale()) return null;
      let slideStarts: number[] | undefined;
      if (input.trackSlides) {
        let found: unknown = null;
        if (tracking) {
          try {
            found = await compiler.runWithWorld({ mainFilePath, inputs }, async (world) => {
              await world.compile({ diagnostics: 'none' });
              return world.query({ selector: `<${SLIDE_MARKER_LABEL}>`, field: 'value' });
            });
          } catch {}
        }
        const entry = input.files.find((f) => f.path === input.entryFile);
        const count = tracking?.slideCount ?? (entry?.kind === 'text' ? countSlides(entry.content) : 0);
        slideStarts = slideStartPages(count, found);
      }
      return { ok: true, svg, diagnostics, slideStarts, usesUrls };
    }

    const error = diagnostics.length > 0 ? formatDiagnostics(diagnostics) : t('コンパイルに失敗しました。');
    return { ok: false, error, diagnostics, usesUrls };
  } catch (e) {
    if (isStale()) return null;
    return { ok: false, error: String(e), diagnostics: [] };
  }
}

/**
 * プレビュー用コンパイル。
 * 実行待ちの間により新しいプレビュー要求が来た場合は null を返す（結果は捨ててよい）。
 */
export function compilePreview(input: CompileInput): Promise<CompileResult | null> {
  const generation = ++previewGeneration;
  return enqueue(() => runSvgCompile(input, () => generation !== previewGeneration));
}

/** 公開などで使う、打ち切られない SVG コンパイル */
export function compileSvg(input: CompileInput): Promise<CompileResult> {
  return enqueue(async () => (await runSvgCompile({ ...input, trackSlides: false }, () => false))!);
}

/** プロジェクト全体を PDF バイト列にコンパイルする */
export function compilePdf(input: CompileInput): Promise<PdfResult> {
  return enqueue(async () => {
    try {
      const { typst, allFiles } = await prepare({ ...input, trackSlides: false });
      const compiler = await typst.getCompiler();
      await syncFiles(compiler, allFiles);

      const res = await compiler.compile({
        mainFilePath: mainPathOf(input),
        inputs: input.inputs ?? {},
        diagnostics: 'full',
        format: 1 // CompileFormatEnum.pdf
      });

      const diagnostics = parseDiagnostics(res?.diagnostics);
      if (!res?.result) {
        return {
          ok: false,
          error:
            diagnostics.length > 0
              ? formatDiagnostics(diagnostics)
              : t('PDF の生成に失敗しました。コードにエラーがないか確認してください。')
        };
      }
      return { ok: true, pdf: new Uint8Array(res.result) };
    } catch (e) {
      return { ok: false, error: String(e) };
    }
  });
}
