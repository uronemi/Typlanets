import { invoke } from '@tauri-apps/api/core';
import { t } from '#lib/ui/i18n.svelte.ts';
import { listGlobalPreloadFiles } from './preloadFiles';
import { hasRemoteRefs, resolveRemoteFiles } from './remoteImports';
import { loadRemote } from './remoteCache';
import type { ProjectFile } from './storage/types';
import { insertSlideMarkers, parseSlides, slideStartPages, SLIDE_MARKER_LABEL, type MarkerInsert } from './slideParser';

/* ------------------------------------------------------------------ */
/* Rust 側コンパイラとのやり取り                                       */
/* ------------------------------------------------------------------ */

type RustDiagnostic = {
  severity: 'error' | 'warning';
  message: string;
  path: string | null;
  startLine: number;
  startCol: number;
  endLine: number;
  endCol: number;
};

type RustCompileOutput = {
  ok: boolean;
  pages: string[];
  diagnostics: RustDiagnostic[];
  markers: [number, number][];
};

type OverlayRequest = {
  root: string;
  main: string;
  overlay: Record<string, string>;
  inputs: Record<string, string>;
  queryLabel?: string;
};

/**
 * 互換のためのフック。フォント構成の変更は Rust 側ではアプリの再起動時に反映される。
 * （ワークスペース内 fonts/ の対応は後続フェーズ）
 */
export async function resetTypst(): Promise<void> {}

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
      /** ページごとの独立した SVG */
      pages: string[];
      diagnostics: Diagnostic[];
      /** trackSlides 指定時のみ。各スライド（カード）の開始ページ（0 始まり） */
      slideStarts?: number[];
      usesUrls?: boolean;
    }
  | { ok: false; error: string; diagnostics: Diagnostic[]; usesUrls?: boolean };

export type PdfResult = { ok: true } | { ok: false; error: string };

/** スライドモード時に適用する用紙プリセット（null なら文書側の設定に従う） */
export type PagePreset = 'presentation-16-9' | 'presentation-4-3' | null;

export interface CompileInput {
  /** ワークスペースの絶対パス */
  root: string;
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
/* Rust 側ワークスペースへの引き渡し                                    */
/* ------------------------------------------------------------------ */

const WRAPPER_ENTRY = '__typlanets_entry__.typ';
const toRel = (p: string) => p.replace(/^\/+/, '');

// ディスクに無い（またはまだ保存されていない）バイナリを Rust 側へ渡す。変更があったときだけ送り直す
const sentBinaries = new Map<string, Map<string, { ref: Uint8Array; updatedAt: number }>>();

function toBase64(bytes: Uint8Array): string {
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  return btoa(bin);
}

async function syncBinaries(root: string, files: ProjectFile[], projectPaths: Set<string>): Promise<void> {
  // プロジェクト内のバイナリはディスクにあるので送らない。プリロード・共通テンプレート・URL で取得したものだけ送る
  const wanted = new Map<string, ProjectFile & { kind: 'binary'; content: Uint8Array }>();
  for (const f of files) {
    if (f.kind === 'binary' && f.content && !projectPaths.has(f.path)) {
      wanted.set(toRel(f.path), f as ProjectFile & { kind: 'binary'; content: Uint8Array });
    }
  }
  const prev = sentBinaries.get(root) ?? new Map();
  let same = prev.size === wanted.size;
  if (same) {
    for (const [path, f] of wanted) {
      const p = prev.get(path);
      if (!p || p.ref !== f.content || p.updatedAt !== f.updatedAt) {
        same = false;
        break;
      }
    }
  }
  if (same) return;
  const payload: Record<string, string> = {};
  const next = new Map<string, { ref: Uint8Array; updatedAt: number }>();
  for (const [path, f] of wanted) {
    payload[path] = toBase64(f.content);
    next.set(path, { ref: f.content, updatedAt: f.updatedAt });
  }
  await invoke('set_extra_files', { root, files: payload });
  sentBinaries.set(root, next);
}

const projectPathsOf = (input: CompileInput) => new Set(input.files.map((f) => f.path));

function overlayOf(files: ProjectFile[]): Record<string, string> {
  const overlay: Record<string, string> = {};
  for (const f of files) if (f.kind === 'text') overlay[toRel(f.path)] = f.content;
  return overlay;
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
  return toRel(input.pagePreset ? WRAPPER_ENTRY : input.entryFile);
}

/* ------------------------------------------------------------------ */
/* 診断                                                                */
/* ------------------------------------------------------------------ */

/** 内部のラッパーエントリで発生した診断（include のトレース）は利用者のファイルではないので除外する */
function toDiagnostics(list: RustDiagnostic[]): Diagnostic[] {
  return list
    .map((d): Diagnostic => ({
      severity: d.severity,
      message: friendlyMessage(d.message),
      startLine: d.startLine,
      startCol: d.startCol,
      endLine: d.endLine,
      endCol: d.endCol,
      range: `${d.startLine - 1}:${d.startCol - 1}-${d.endLine - 1}:${d.endCol - 1}`,
      path: d.path ?? undefined
    }))
    .filter((d) => d.path !== WRAPPER_ENTRY);
}

// Typst の英語メッセージのうち、原因が分かりにくいものを置き換える
function friendlyMessage(message: string): string {
  if (message.startsWith('file not found')) {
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
 * IDE 機能（補完・ホバー・定義）用の要求。
 * スライドの目印やラッパーは付けず、現在の内容そのものを Rust のワールドに渡す。
 */
export function buildIdeRequest(input: CompileInput): Omit<OverlayRequest, 'queryLabel'> {
  return {
    root: input.root,
    main: toRel(input.entryFile),
    overlay: overlayOf([...input.files, ...(input.preloadFiles ?? [])]),
    inputs: input.inputs ?? {}
  };
}

async function runCompile(input: CompileInput): Promise<{ out: RustCompileOutput; tracking: SlideTracking | null; usesUrls: boolean; diagnostics: Diagnostic[]; entryCount: number }> {
  let { files: allFiles, tracking, usesUrls } = await mergeFiles(input);
  await syncBinaries(input.root, allFiles, projectPathsOf(input));
  const request = (files: ProjectFile[]): OverlayRequest => ({
    root: input.root,
    main: mainPathOf(input),
    overlay: overlayOf(files),
    inputs: input.inputs ?? {},
    queryLabel: tracking ? SLIDE_MARKER_LABEL : undefined
  });
  let out = await invoke<RustCompileOutput>('compile_svg', { req: request(allFiles) });
  let diagnostics = toDiagnostics(out.diagnostics);

  // 目印のせいで壊れた可能性があれば、目印なしでやり直す
  if (tracking && !out.ok && touchesMarker(diagnostics, tracking)) {
    ({ files: allFiles } = await mergeFiles({ ...input, trackSlides: false }));
    tracking = null;
    out = await invoke<RustCompileOutput>('compile_svg', { req: request(allFiles) });
    diagnostics = toDiagnostics(out.diagnostics);
  }
  return { out, tracking, usesUrls, diagnostics: restoreColumns(diagnostics, tracking), entryCount: 0 };
}

async function runSvgCompile(input: CompileInput, isStale: () => boolean): Promise<CompileResult | null> {
  if (isStale()) return null;
  try {
    const { out, tracking, usesUrls, diagnostics } = await runCompile(input);
    if (isStale()) return null;

    if (out.ok) {
      let slideStarts: number[] | undefined;
      if (input.trackSlides) {
        const entry = input.files.find((f) => f.path === input.entryFile);
        const count = tracking?.slideCount ?? (entry?.kind === 'text' ? countSlides(entry.content) : 0);
        slideStarts = slideStartPages(count, tracking ? out.markers : null);
      }
      return { ok: true, pages: out.pages, diagnostics, slideStarts, usesUrls };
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

/** 打ち切られない SVG コンパイル */
export function compileSvg(input: CompileInput): Promise<CompileResult> {
  return enqueue(async () => (await runSvgCompile({ ...input, trackSlides: false }, () => false))!);
}

/** プロジェクト全体を PDF にコンパイルし、`outPath` に書き出す */
export function compilePdf(input: CompileInput, outPath: string): Promise<PdfResult> {
  return enqueue(async () => {
    try {
      const { files: allFiles } = await mergeFiles({ ...input, trackSlides: false });
      await syncBinaries(input.root, allFiles, projectPathsOf(input));
      const res = await invoke<{ ok: boolean; diagnostics: RustDiagnostic[] }>('compile_pdf', {
        req: {
          root: input.root,
          main: mainPathOf(input),
          overlay: overlayOf(allFiles),
          inputs: input.inputs ?? {}
        },
        out: outPath
      });
      if (!res.ok) {
        const diagnostics = toDiagnostics(res.diagnostics);
        return {
          ok: false,
          error:
            diagnostics.length > 0
              ? formatDiagnostics(diagnostics)
              : t('PDF の生成に失敗しました。コードにエラーがないか確認してください。')
        };
      }
      return { ok: true };
    } catch (e) {
      return { ok: false, error: String(e) };
    }
  });
}
