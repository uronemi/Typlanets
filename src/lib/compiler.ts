import { getUserFontBytes } from './userFonts';
import { listGlobalPreloadFiles } from './preloadFiles';
import type { ProjectFile } from './storage/types';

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
  const res = await fetch('/wasm/typst_ts_web_compiler_bg.wasm.gz');
  if (!res.ok) throw new Error(`コンパイラの読み込みに失敗しました（HTTP ${res.status}）`);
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
    getModule: () => '/wasm/typst_ts_renderer_bg.wasm'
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
  | { ok: true; svg: string; diagnostics: Diagnostic[] }
  | { ok: false; error: string; diagnostics: Diagnostic[] };

export type PdfResult = { ok: true; pdf: Uint8Array } | { ok: false; error: string };

/** スライドモード時に適用する用紙プリセット（null なら文書側の設定に従う） */
export type PagePreset = 'presentation-16-9' | 'presentation-4-3' | null;

export interface CompileInput {
  files: ProjectFile[];
  entryFile: string;
  preloadFiles?: ProjectFile[];
  inputs?: Record<string, string>;
  pagePreset?: PagePreset;
}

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
async function mergeFiles(input: CompileInput): Promise<ProjectFile[]> {
  let globalFiles: ProjectFile[] = [];
  try {
    globalFiles = await listGlobalPreloadFiles();
  } catch {}

  const merged = new Map<string, ProjectFile>();
  for (const f of globalFiles) merged.set(f.path, f);
  for (const f of input.preloadFiles ?? []) merged.set(f.path, f);
  for (const f of input.files) merged.set(f.path, f);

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
  return Array.from(merged.values());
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
function parseDiagnostic(raw: any): Diagnostic {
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
    message: String(raw?.message ?? '不明なエラー'),
    startLine,
    startCol,
    endLine,
    endCol,
    range,
    path
  };
}

function formatDiagnostics(diagnostics: Diagnostic[]): string {
  return diagnostics
    .map((d) => `${d.path ? `${d.path} ` : ''}${d.startLine}行目:${d.startCol}列目 [${d.severity}] ${d.message}`)
    .join('\n');
}

/* ------------------------------------------------------------------ */
/* 公開 API                                                            */
/* ------------------------------------------------------------------ */

let previewGeneration = 0;

async function runSvgCompile(input: CompileInput, isStale: () => boolean): Promise<CompileResult | null> {
  if (isStale()) return null;
  try {
    const [typst, allFiles] = await Promise.all([getTypst(), mergeFiles(input)]);
    if (isStale()) return null;
    const compiler = await typst.getCompiler();
    await syncFiles(compiler, allFiles);

    const res = await compiler.compile({
      mainFilePath: mainPathOf(input),
      inputs: input.inputs ?? {},
      diagnostics: 'full'
    });
    if (isStale()) return null;

    const diagnostics = parseDiagnostics(res?.diagnostics);

    if (res?.result) {
      const svg = await typst.svg({ vectorData: res.result });
      if (isStale()) return null;
      return { ok: true, svg, diagnostics };
    }

    const error = diagnostics.length > 0 ? formatDiagnostics(diagnostics) : 'コンパイルに失敗しました。';
    return { ok: false, error, diagnostics };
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
  return enqueue(async () => (await runSvgCompile(input, () => false))!);
}

/** プロジェクト全体を PDF バイト列にコンパイルする */
export function compilePdf(input: CompileInput): Promise<PdfResult> {
  return enqueue(async () => {
    try {
      const [typst, allFiles] = await Promise.all([getTypst(), mergeFiles(input)]);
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
              : 'PDF の生成に失敗しました。コードにエラーがないか確認してください。'
        };
      }
      return { ok: true, pdf: new Uint8Array(res.result) };
    } catch (e) {
      return { ok: false, error: String(e) };
    }
  });
}
