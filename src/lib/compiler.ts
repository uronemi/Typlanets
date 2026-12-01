import { getUserFontBytes } from './userFonts';
import { listGlobalPreloadFiles } from './preloadFiles';
import type { ProjectFile } from './storage/types';

let typstPromise: Promise<any> | null = null;

// typst の初期化は 1 回だけ行い、結果を使い回す
export async function getTypst() {
  typstPromise ??= (async () => {
    const [
      {
        $typst: typst,
        loadFonts,
        MemoryAccessModel,
        FetchPackageRegistry
      },
      { TypstSnippet },
      userFonts
    ] = await Promise.all([
      import('@myriaddreamin/typst.ts'),
      import('@myriaddreamin/typst.ts/contrib/snippet'),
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

    typst.use(
      TypstSnippet.withAccessModel(accessModel),
      TypstSnippet.withPackageRegistry(packageRegistry)
    );

    typst.setCompilerInitOptions({
      getModule: () => '/wasm/typst_ts_web_compiler_bg.wasm',
      // 起動時に読み込むフォント（既定の和文フォント ＋ ユーザー追加フォント）
      beforeBuild: [loadFonts(['/fonts/ipaexg.ttf', '/fonts/ipaexm.ttf', ...userFonts])]
    });
    typst.setRendererInitOptions({
      getModule: () => '/wasm/typst_ts_renderer_bg.wasm'
    });
    return typst;
  })();
  return typstPromise;
}

export type Diagnostic = {
  severity: 'error' | 'warning';
  message: string;
  startLine: number; // 1 始まり
  startCol: number;  // 1 始まり
  endLine: number;   // 1 始まり
  endCol: number;    // 1 始まり
  range: string;
  path?: string;     // 別ファイルで発生した場合の相対パス
};

export type CompileResult =
  | { ok: true; svg: string; diagnostics: Diagnostic[] }
  | { ok: false; error: string; diagnostics: Diagnostic[] };

export type PdfResult =
  | { ok: true; pdf: Uint8Array }
  | { ok: false; error: string };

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

let latest = 0; // 最新の依頼の番号

// 単一テキストのコンパイル（互換用）
export async function compileToSvg(
  text: string,
  inputs: Record<string, string> = {}
): Promise<CompileResult | null> {
  return compileProject(
    [{ path: 'main.typ', kind: 'text', content: text, updatedAt: 0 }],
    'main.typ',
    inputs
  );
}

// グローバルプリロード → プロジェクトプリロード → 通常ファイル の優先度でマージする
async function mergePreloadFiles(
  files: ProjectFile[],
  projectPreloadFiles: ProjectFile[] = []
): Promise<ProjectFile[]> {
  let globalFiles: ProjectFile[] = [];
  try {
    globalFiles = await listGlobalPreloadFiles();
  } catch {}

  const merged = new Map<string, ProjectFile>();
  for (const f of globalFiles) merged.set(f.path, f);
  for (const f of projectPreloadFiles) merged.set(f.path, f);
  for (const f of files) merged.set(f.path, f);
  return Array.from(merged.values());
}

// プロジェクト内の複数ファイル（テキスト・画像等バイナリ）をマウントしてコンパイルする
// null が返ったら「もっと新しい依頼が出たので、この結果は捨てる」の意味
export async function compileProject(
  files: ProjectFile[],
  entryFile: string,
  inputs: Record<string, string> = {},
  projectPreloadFiles: ProjectFile[] = []
): Promise<CompileResult | null> {
  const id = ++latest;
  const toVirtualPath = (rel: string) => '/project/' + rel.replace(/^\/+/, '');
  const mainFilePath = toVirtualPath(entryFile);
  const mountedPaths: string[] = [];

  try {
    const [typst, allFiles] = await Promise.all([
      getTypst(),
      mergePreloadFiles(files, projectPreloadFiles)
    ]);
    const compiler = await typst.getCompiler();

    for (const f of allFiles) {
      const vpath = toVirtualPath(f.path);
      if (f.kind === 'text') {
        await compiler.addSource(vpath, f.content);
      } else {
        await compiler.mapShadow(vpath, f.content);
      }
      mountedPaths.push(vpath);
    }

    try {
      const res = await compiler.compile({
        mainFilePath,
        inputs,
        diagnostics: 'full'
      });
      if (id !== latest) return null;

      const diagnostics: Diagnostic[] = Array.isArray(res?.diagnostics)
        ? res.diagnostics.map(parseDiagnostic)
        : [];

      if (res?.result) {
        const svg = await typst.svg({ vectorData: res.result });
        if (id !== latest) return null;
        return { ok: true, svg, diagnostics };
      }

      const error =
        diagnostics.length > 0
          ? diagnostics
              .map((d) => `${d.startLine}行目:${d.startCol}列目 [${d.severity}] ${d.message}`)
              .join('\n')
          : 'コンパイルに失敗しました。';
      return { ok: false, error, diagnostics };
    } finally {
      for (const p of mountedPaths) {
        try {
          compiler.unmapShadow(p);
        } catch {}
      }
    }
  } catch (e) {
    if (id !== latest) return null;
    return { ok: false, error: String(e), diagnostics: [] };
  }
}

// プロジェクト全体を PDF バイト列にコンパイルする
export async function compileProjectToPdf(
  files: ProjectFile[],
  entryFile: string,
  inputs: Record<string, string> = {},
  projectPreloadFiles: ProjectFile[] = []
): Promise<PdfResult> {
  const toVirtualPath = (rel: string) => '/project/' + rel.replace(/^\/+/, '');
  const mainFilePath = toVirtualPath(entryFile);
  const mountedPaths: string[] = [];

  try {
    const [typst, allFiles] = await Promise.all([
      getTypst(),
      mergePreloadFiles(files, projectPreloadFiles)
    ]);
    const compiler = await typst.getCompiler();

    for (const f of allFiles) {
      const vpath = toVirtualPath(f.path);
      if (f.kind === 'text') {
        await compiler.addSource(vpath, f.content);
      } else {
        await compiler.mapShadow(vpath, f.content);
      }
      mountedPaths.push(vpath);
    }

    try {
      const bytes = await typst.pdf({ mainFilePath, inputs });
      if (!bytes) {
        return {
          ok: false,
          error: 'PDF の生成に失敗しました。コードにエラーがないか確認してください。'
        };
      }
      return { ok: true, pdf: new Uint8Array(bytes) };
    } finally {
      for (const p of mountedPaths) {
        try {
          compiler.unmapShadow(p);
        } catch {}
      }
    }
  } catch (e) {
    return { ok: false, error: String(e) };
  }
}

// 文書をコンパイルして、selector に一致する要素（metadata など）を取り出す
// （現在は未使用。metadata を取りたくなったときに使う）
export async function queryMeta(
  text: string,
  inputs: Record<string, string>,
  selector: string
): Promise<any[]> {
  const typst = await getTypst();
  const compiler = await typst.getCompiler();
  const path = '/q-' + Math.random().toString(36).slice(2) + '.typ';
  await compiler.addSource(path, text);
  try {
    return await compiler.runWithWorld({ mainFilePath: path, inputs }, async (world: any) => {
      await world.compile({ diagnostics: 'full' }); // 先にコンパイルする
      return await world.query({ selector });       // すでに JS のデータで返る
    });
  } finally {
    try { compiler.unmapShadow(path); } catch {}
  }
}