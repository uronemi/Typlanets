//! Typst コンパイルエンジン。
//!
//! ワークスペース（実フォルダ）をディスクから遅延読み込みし、フロントから渡された
//! 未保存バッファ（オーバーレイ）を優先して参照する `World` を持つ。
//! `FileStore` は `reset()` で再利用されるため、`comemo` の増分キャッシュが効く。

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Arc, OnceLock};

use serde::{Deserialize, Serialize};
use typst::diag::{FileResult, Severity, SourceDiagnostic};
use typst::foundations::{Bytes, Datetime, Dict, Duration, Label, Selector, Str, Value};
use typst::introspection::Introspector;
use typst_layout::PagedDocument;
use typst::syntax::{FileId, RootedPath, Source, VirtualPath, VirtualRoot};
use typst::text::{Font, FontBook};
use typst::utils::LazyHash;
use typst::{Library, LibraryExt, World, WorldExt};
use typst_kit::datetime::Time;
use typst_kit::downloader::SystemDownloader;
use typst_kit::files::{FileLoader, FileStore, FsRoot, SystemFiles};
use typst_kit::fonts::{self, FontStore};
use typst_ide::IdeWorld;
use typst_kit::packages::SystemPackages;
use typst_svg::SvgOptions;

/// 既定の和文フォント（IPAex）。フォルダ・システムに無くても日本語が出るよう同梱する。
const BUNDLED_FONTS: [&[u8]; 2] = [
    include_bytes!("../../static/fonts/ipaexg.ttf"),
    include_bytes!("../../static/fonts/ipaexm.ttf"),
];

/// 起動中 1 回だけ構築するフォント一覧（システム走査は重い）
fn shared_fonts() -> Arc<FontStore> {
    static FONTS: OnceLock<Arc<FontStore>> = OnceLock::new();
    FONTS
        .get_or_init(|| {
            let mut store = FontStore::new();
            for data in BUNDLED_FONTS {
                for font in Font::iter(Bytes::new(data)) {
                    let info = font.info().clone();
                    store.push((font, info));
                }
            }
            store.extend(fonts::system());
            store.extend(fonts::embedded());
            Arc::new(store)
        })
        .clone()
}

/// 未保存バッファを優先し、無ければ実ファイル（プロジェクト・パッケージ）から読む
struct OverlayLoader {
    system: SystemFiles,
    overlay: HashMap<String, Bytes>,
    /// ディスクに無いバイナリ（テンプレート・URL import で取得した画像など）。呼び出し側が差し替えるまで保持する
    extra: HashMap<String, Bytes>,
}

impl FileLoader for OverlayLoader {
    fn load(&self, id: FileId) -> FileResult<Bytes> {
        if matches!(id.root(), VirtualRoot::Project) {
            let key = id.vpath().get_without_slash();
            if let Some(bytes) = self.overlay.get(key).or_else(|| self.extra.get(key)) {
                return Ok(bytes.clone());
            }
        }
        self.system.load(id)
    }
}

pub struct ProjectWorld {
    root: PathBuf,
    library: LazyHash<Library>,
    fonts: Arc<FontStore>,
    book: LazyHash<FontBook>,
    files: FileStore<OverlayLoader>,
    main: FileId,
    time: Time,
    /// 直近の成功したコンパイル結果（補完・ホバーでラベルなどを引くため）
    last_doc: Option<PagedDocument>,
    /// 補完用のプロジェクト内ファイル一覧
    ide_files: Vec<FileId>,
}

fn project_id(path: &str) -> Result<FileId, String> {
    let vpath = VirtualPath::new(path).map_err(|e| format!("不正なパスです: {path} ({e})"))?;
    Ok(RootedPath::new(VirtualRoot::Project, vpath).intern())
}

impl ProjectWorld {
    pub fn new(root: PathBuf) -> Self {
        let fonts = shared_fonts();
        let book = LazyHash::new(fonts.book().clone().into_inner());
        let downloader = SystemDownloader::new("typlanets");
        let system = SystemFiles::new(FsRoot::new(root.clone()), SystemPackages::new(downloader));
        Self {
            root,
            library: LazyHash::new(Library::default()),
            fonts,
            book,
            files: FileStore::new(OverlayLoader { system, overlay: HashMap::new(), extra: HashMap::new() }),
            main: project_id("main.typ").expect("固定パス"),
            time: Time::system(),
            last_doc: None,
            ide_files: Vec::new(),
        }
    }

    pub fn root(&self) -> &PathBuf {
        &self.root
    }

    pub fn set_extra(&mut self, extra: HashMap<String, Vec<u8>>) {
        self.files.loader_mut().extra = extra
            .into_iter()
            .map(|(p, b)| (p.trim_start_matches('/').to_string(), Bytes::new(b)))
            .collect();
        self.files.reset();
    }

    /// コンパイル前に呼ぶ。入力・オーバーレイ・メインファイルを差し替え、ファイル状態を無効化する
    pub fn prepare(
        &mut self,
        main: &str,
        overlay: HashMap<String, String>,
        inputs: HashMap<String, String>,
    ) -> Result<(), String> {
        self.main = project_id(main)?;
        let mut dict = Dict::new();
        for (k, v) in inputs {
            dict.insert(Str::from(k), Value::Str(Str::from(v)));
        }
        self.library = LazyHash::new(Library::builder().with_inputs(dict).build());
        let loader = self.files.loader_mut();
        loader.overlay = overlay
            .into_iter()
            .map(|(path, text)| (path.trim_start_matches('/').to_string(), Bytes::from_string(text)))
            .collect();
        self.files.reset();
        self.time.reset();
        Ok(())
    }
}

impl IdeWorld for ProjectWorld {
    fn upcast(&self) -> &dyn World {
        self
    }

    fn files(&self) -> Vec<FileId> {
        self.ide_files.clone()
    }
}

impl World for ProjectWorld {
    fn library(&self) -> &LazyHash<Library> {
        &self.library
    }
    fn book(&self) -> &LazyHash<FontBook> {
        &self.book
    }
    fn main(&self) -> FileId {
        self.main
    }
    fn source(&self, id: FileId) -> FileResult<Source> {
        self.files.source(id)
    }
    fn file(&self, id: FileId) -> FileResult<Bytes> {
        self.files.file(id)
    }
    fn font(&self, index: usize) -> Option<Font> {
        self.fonts.font(index)
    }
    fn today(&self, offset: Option<Duration>) -> Option<Datetime> {
        self.time.today(offset)
    }
}

/* ------------------------------------------------------------------ */
/* 入出力                                                              */
/* ------------------------------------------------------------------ */

#[derive(Debug, Serialize, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DiagnosticOut {
    pub severity: &'static str,
    pub message: String,
    /// プロジェクト相対パス（外部ファイル・不明なら None）
    pub path: Option<String>,
    /// 1 始まり。列は UTF-16 コードユニット（CodeMirror と同じ）
    pub start_line: usize,
    pub start_col: usize,
    pub end_line: usize,
    pub end_col: usize,
}

#[derive(Debug, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct CompileOutput {
    pub ok: bool,
    /// ページごとの独立した SVG
    pub pages: Vec<String>,
    pub diagnostics: Vec<DiagnosticOut>,
    /// `query_label` の metadata が `(index, page)` の配列だった場合の値
    pub markers: Vec<[i64; 2]>,
}

#[derive(Debug, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct CompileOptions {
    pub query_label: Option<String>,
}

fn convert_diagnostics(world: &ProjectWorld, list: impl IntoIterator<Item = SourceDiagnostic>) -> Vec<DiagnosticOut> {
    list.into_iter()
        .map(|d| {
            let severity = match d.severity {
                Severity::Error => "error",
                Severity::Warning => "warning",
            };
            let mut out = DiagnosticOut {
                severity,
                message: d.message.to_string(),
                path: None,
                start_line: 1,
                start_col: 1,
                end_line: 1,
                end_col: 1,
            };
            if let (Some(range), Some(id)) = (world.range(d.span), d.span.id()) {
                if let Ok(source) = world.source(id) {
                    let lines = source.lines();
                    let pos = |byte: usize| {
                        let line = lines.byte_to_line(byte)?;
                        let line_start = lines.line_to_byte(line)?;
                        let col = lines.byte_to_utf16(byte)? - lines.byte_to_utf16(line_start)?;
                        Some((line + 1, col + 1))
                    };
                    if let (Some((sl, sc)), Some((el, ec))) = (pos(range.start), pos(range.end)) {
                        out.start_line = sl;
                        out.start_col = sc;
                        out.end_line = el;
                        out.end_col = ec;
                    }
                }
                if matches!(id.root(), VirtualRoot::Project) {
                    out.path = Some(id.vpath().get_without_slash().to_string());
                }
            }
            out
        })
        .collect()
}

fn query_markers(doc: &PagedDocument, label: &str) -> Vec<[i64; 2]> {
    let Some(label) = Label::new(typst::utils::PicoStr::intern(label)) else {
        return Vec::new();
    };
    doc.introspector()
        .query(&Selector::Label(label))
        .iter()
        .filter_map(|content| match content.get_by_name("value").ok()? {
            Value::Array(arr) => {
                let items = arr.as_slice();
                let idx = i64::from_value_lossy(items.first()?)?;
                let page = i64::from_value_lossy(items.get(1)?)?;
                Some([idx, page])
            }
            _ => None,
        })
        .collect()
}

trait FromValueLossy: Sized {
    fn from_value_lossy(v: &Value) -> Option<Self>;
}
impl FromValueLossy for i64 {
    fn from_value_lossy(v: &Value) -> Option<Self> {
        match v {
            Value::Int(i) => Some(*i),
            _ => None,
        }
    }
}

pub fn compile_svg(world: &mut ProjectWorld, options: &CompileOptions) -> CompileOutput {
    let warned = typst::compile::<PagedDocument>(&*world);
    let mut diagnostics = convert_diagnostics(world, warned.warnings);
    match warned.output {
        Ok(doc) => {
            let svg_opts = SvgOptions::default();
            let pages = doc.pages().iter().map(|p| typst_svg::svg(p, &svg_opts)).collect();
            let markers = options.query_label.as_deref().map(|l| query_markers(&doc, l)).unwrap_or_default();
            world.last_doc = Some(doc);
            CompileOutput { ok: true, pages, diagnostics, markers }
        }
        Err(errors) => {
            diagnostics.extend(convert_diagnostics(world, errors));
            CompileOutput { ok: false, pages: Vec::new(), diagnostics, markers: Vec::new() }
        }
    }
}

pub fn compile_pdf(world: &ProjectWorld) -> Result<Vec<u8>, Vec<DiagnosticOut>> {
    let warned = typst::compile::<PagedDocument>(world);
    match warned.output {
        Ok(doc) => typst_pdf::pdf(&doc, &typst_pdf::PdfOptions::default())
            .map_err(|e| convert_diagnostics(world, e)),
        Err(errors) => Err(convert_diagnostics(world, errors)),
    }
}


#[cfg(test)]
mod tests {
    use super::*;

    fn world(dir: &std::path::Path, main: &str, overlay: &[(&str, &str)]) -> ProjectWorld {
        let mut w = ProjectWorld::new(dir.to_path_buf());
        let overlay = overlay.iter().map(|(k, v)| (k.to_string(), v.to_string())).collect();
        w.prepare(main, overlay, HashMap::new()).unwrap();
        w
    }

    #[test]
    fn overlay_and_disk_are_both_read() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("sub.typ"), "= ディスク上の章").unwrap();
        let mut w = world(dir.path(), "main.typ", &[("main.typ", "#include \"sub.typ\"\n\nこんにちは")]);
        let out = compile_svg(&mut w, &CompileOptions::default());
        assert!(out.ok, "{:?}", out.diagnostics);
        assert_eq!(out.pages.len(), 1);
        assert!(out.pages[0].starts_with("<svg"));
    }

    #[test]
    fn overlay_wins_over_disk() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("main.typ"), "#panic(\"disk\")").unwrap();
        let mut w = world(dir.path(), "main.typ", &[("main.typ", "ok")]);
        assert!(compile_svg(&mut w, &CompileOptions::default()).ok);
    }

    #[test]
    fn error_has_one_based_utf16_position() {
        let dir = tempfile::tempdir().unwrap();
        let mut w = world(dir.path(), "main.typ", &[("main.typ", "あ\n#unknown_fn()")]);
        let out = compile_svg(&mut w, &CompileOptions::default());
        assert!(!out.ok);
        let d = out.diagnostics.iter().find(|d| d.severity == "error").unwrap();
        assert_eq!((d.start_line, d.start_col), (2, 2));
        assert_eq!(d.path.as_deref(), Some("main.typ"));
    }

    #[test]
    fn slide_markers_are_queried() {
        let dir = tempfile::tempdir().unwrap();
        let src = "a\n#pagebreak()\n#context [#metadata((0, here().page()))<m>]b\n#pagebreak()\n#context [#metadata((1, here().page()))<m>]c";
        let mut w = world(dir.path(), "main.typ", &[("main.typ", src)]);
        let out = compile_svg(&mut w, &CompileOptions { query_label: Some("m".into()) });
        assert!(out.ok, "{:?}", out.diagnostics);
        assert_eq!(out.markers, vec![[0, 2], [1, 3]]);
    }

    #[test]
    fn pdf_is_generated() {
        let dir = tempfile::tempdir().unwrap();
        let mut w = world(dir.path(), "main.typ", &[("main.typ", "= PDF")]);
        let bytes = compile_pdf(&w).unwrap();
        assert!(bytes.starts_with(b"%PDF"));
    }

    #[test]
    fn recompile_after_change_works() {
        let dir = tempfile::tempdir().unwrap();
        let mut w = world(dir.path(), "main.typ", &[("main.typ", "one")]);
        assert!(compile_svg(&mut w, &CompileOptions::default()).ok);
        w.prepare("main.typ", HashMap::from([("main.typ".into(), "#panic(\"x\")".into())]), HashMap::new()).unwrap();
        assert!(!compile_svg(&mut w, &CompileOptions::default()).ok);
    }
}

#[cfg(test)]
mod extra_tests {
    use super::*;

    #[test]
    fn extra_binary_is_visible() {
        let dir = tempfile::tempdir().unwrap();
        let mut w = ProjectWorld::new(dir.path().to_path_buf());
        w.set_extra(HashMap::from([("data.txt".to_string(), b"hello".to_vec())]));
        w.prepare("main.typ", HashMap::from([("main.typ".into(), "#read(\"data.txt\")".into())]), HashMap::new()).unwrap();
        assert!(compile_svg(&mut w, &CompileOptions::default()).ok);
    }
}

/* ------------------------------------------------------------------ */
/* IDE 機能（補完・ホバー・定義へ移動）                                  */
/* ------------------------------------------------------------------ */

#[derive(Debug, Serialize, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CompletionOut {
    pub label: String,
    pub apply: Option<String>,
    pub detail: Option<String>,
    pub kind: String,
}

#[derive(Debug, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct CompleteOutput {
    /// 置き換え範囲の開始（UTF-16 オフセット）
    pub from: usize,
    pub items: Vec<CompletionOut>,
}

#[derive(Debug, Serialize, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct HoverOut {
    /// `text` か `code`
    pub kind: &'static str,
    pub value: String,
}

#[derive(Debug, Serialize, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DefinitionOut {
    pub path: String,
    /// 移動先（UTF-16 オフセット。ファイル全体が対象なら None）
    pub offset: Option<usize>,
}

impl ProjectWorld {
    /// 現在のオーバーレイのパス（未保存・仮想ファイルを含む）
    pub fn overlay_keys(&self) -> Vec<String> {
        self.files.loader().overlay.keys().cloned().collect()
    }

    /// 補完で使うファイル一覧を差し替える（プロジェクト相対パス）
    pub fn set_ide_files(&mut self, paths: &[String]) {
        self.ide_files = paths.iter().filter_map(|p| project_id(p).ok()).collect();
    }

    fn source_at(&self, path: &str, utf16: usize) -> Result<(Source, usize), String> {
        let id = project_id(path)?;
        let source = self.source(id).map_err(|e| format!("{path}: {e}"))?;
        let byte = source.lines().utf16_to_byte(utf16).ok_or("位置が範囲外です")?;
        Ok((source, byte))
    }
}

pub fn complete(world: &ProjectWorld, path: &str, utf16: usize, explicit: bool) -> Result<CompleteOutput, String> {
    let (source, cursor) = world.source_at(path, utf16)?;
    let Some((from, items)) = typst_ide::autocomplete(world, world.last_doc.as_ref(), &source, cursor, explicit) else {
        return Ok(CompleteOutput::default());
    };
    let from = source.lines().byte_to_utf16(from).unwrap_or(utf16);
    let items = items
        .into_iter()
        .map(|c| CompletionOut {
            label: c.label.to_string(),
            apply: c.apply.map(|a| a.to_string()),
            detail: c.detail.map(|d| d.to_string()),
            kind: match c.kind {
                typst_ide::CompletionKind::Syntax => "syntax",
                typst_ide::CompletionKind::Func => "func",
                typst_ide::CompletionKind::Type => "type",
                typst_ide::CompletionKind::Param => "param",
                typst_ide::CompletionKind::Constant => "constant",
                typst_ide::CompletionKind::Path => "path",
                typst_ide::CompletionKind::Package => "package",
                typst_ide::CompletionKind::Label => "label",
                typst_ide::CompletionKind::Font => "font",
                typst_ide::CompletionKind::Symbol(_) => "symbol",
            }
            .to_string(),
        })
        .collect();
    Ok(CompleteOutput { from, items })
}

pub fn hover(world: &ProjectWorld, path: &str, utf16: usize) -> Result<Option<HoverOut>, String> {
    let (source, cursor) = world.source_at(path, utf16)?;
    Ok(typst_ide::tooltip(world, world.last_doc.as_ref(), &source, cursor, typst::syntax::Side::Before).map(|t| match t {
        typst_ide::Tooltip::Text(s) => HoverOut { kind: "text", value: s.to_string() },
        typst_ide::Tooltip::Code(s) => HoverOut { kind: "code", value: s.to_string() },
    }))
}

pub fn definition(world: &ProjectWorld, path: &str, utf16: usize) -> Result<Option<DefinitionOut>, String> {
    let (source, cursor) = world.source_at(path, utf16)?;
    let Some(def) = typst_ide::definition(world, world.last_doc.as_ref(), &source, cursor, typst::syntax::Side::Before) else {
        return Ok(None);
    };
    let project_path = |id: FileId| matches!(id.root(), VirtualRoot::Project).then(|| id.vpath().get_without_slash().to_string());
    Ok(match def {
        typst_ide::Definition::Span(span) => {
            let Some(id) = span.id() else { return Ok(None) };
            let Some(path) = project_path(id) else { return Ok(None) };
            let offset = world
                .range(span)
                .and_then(|r| world.source(id).ok().and_then(|s| s.lines().byte_to_utf16(r.start)));
            Some(DefinitionOut { path, offset })
        }
        typst_ide::Definition::File(id) => project_path(id).map(|path| DefinitionOut { path, offset: None }),
        typst_ide::Definition::Std(_) => None,
    })
}

#[derive(Debug, Serialize, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SourceJump {
    pub path: String,
    pub offset: usize,
}

#[derive(Debug, Serialize, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PreviewJump {
    /// 1 始まり
    pub page: usize,
    /// ページ左上からの位置（pt）
    pub x: f64,
    pub y: f64,
}

/// プレビュー上のクリック位置（ページ番号は 1 始まり、座標は pt）からソース位置を求める
pub fn jump_from_click(world: &ProjectWorld, page: usize, x: f64, y: f64) -> Result<Option<SourceJump>, String> {
    use typst::introspection::PagedPosition;
    use typst::layout::{Abs, Point};
    let Some(doc) = world.last_doc.as_ref() else { return Ok(None) };
    let Some(page) = std::num::NonZeroUsize::new(page) else { return Ok(None) };
    let pos = PagedPosition { page, point: Point::new(Abs::pt(x), Abs::pt(y)) };
    let Some(typst_ide::Jump::File(id, byte)) = typst_ide::jump_from_click(world, doc, &pos) else {
        return Ok(None);
    };
    if !matches!(id.root(), VirtualRoot::Project) {
        return Ok(None);
    }
    let source = world.source(id).map_err(|e| e.to_string())?;
    let offset = source.lines().byte_to_utf16(byte).unwrap_or(0);
    Ok(Some(SourceJump { path: id.vpath().get_without_slash().to_string(), offset }))
}

/// ソースのカーソル位置に対応するプレビュー上の位置を求める
pub fn jump_from_cursor(world: &ProjectWorld, path: &str, utf16: usize) -> Result<Option<PreviewJump>, String> {
    let Some(doc) = world.last_doc.as_ref() else { return Ok(None) };
    let (source, cursor) = world.source_at(path, utf16)?;
    Ok(typst_ide::jump_from_cursor(doc, &source, cursor)
        .into_iter()
        .next()
        .map(|p| PreviewJump { page: p.page.get(), x: p.point.x.to_pt(), y: p.point.y.to_pt() }))
}

#[cfg(test)]
mod ide_tests {
    use super::*;

    fn world(src: &str) -> ProjectWorld {
        let dir = tempfile::tempdir().unwrap();
        let mut w = ProjectWorld::new(dir.path().to_path_buf());
        w.prepare("main.typ", HashMap::from([("main.typ".into(), src.into())]), HashMap::new()).unwrap();
        std::mem::forget(dir);
        w
    }

    #[test]
    fn completes_functions_with_utf16_offsets() {
        let w = world("あ#ima");
        let out = complete(&w, "main.typ", 5, true).unwrap();
        assert!(out.items.iter().any(|c| c.label == "image"), "{:?}", out.items.iter().map(|c| &c.label).collect::<Vec<_>>());
        assert_eq!(out.from, 2); // 「あ」は 1 UTF-16 単位、# の次から
    }

    #[test]
    fn hover_describes_a_function() {
        let w = world("#let f(x) = x\n#f(1)");
        assert!(hover(&w, "main.typ", 16).unwrap().is_some());
    }

    #[test]
    fn definition_finds_local_binding() {
        let w = world("#let foo = 1\n#foo");
        let d = definition(&w, "main.typ", 15).unwrap().unwrap();
        assert_eq!(d.path, "main.typ");
        assert!(d.offset.is_some());
    }

    #[test]
    fn label_completion_needs_compiled_doc() {
        // 直近に成功したコンパイル結果からラベルを引く（入力途中の `@se` は未定義参照で失敗するため）
        let mut w = world("= A <sec>");
        assert!(compile_svg(&mut w, &CompileOptions::default()).ok);
        w.prepare("main.typ", HashMap::from([("main.typ".into(), "= A <sec>\n\n@se".into())]), HashMap::new()).unwrap();
        let out = complete(&w, "main.typ", 14, true).unwrap();
        assert!(out.items.iter().any(|c| c.label == "sec"), "{:?}", out.items.iter().map(|c| &c.label).collect::<Vec<_>>());
    }

    #[test]
    fn jumps_both_ways() {
        let mut w = world("= 見出し\n\n本文です");
        assert!(compile_svg(&mut w, &CompileOptions::default()).ok);
        // ソース → プレビュー（「本文」の中）
        let p = jump_from_cursor(&w, "main.typ", 9).unwrap().expect("位置が見つかる");
        assert_eq!(p.page, 1);
        // プレビュー → ソース（同じ位置に戻る）
        let back = jump_from_click(&w, p.page, p.x, p.y).unwrap().expect("ソースに戻れる");
        assert_eq!(back.path, "main.typ");
        assert!(back.offset >= 7, "{back:?}");
    }
}
