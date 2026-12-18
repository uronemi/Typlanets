//! フロントから呼ぶ Tauri コマンド。パスは常に POSIX（`/`）区切りの相対パスで受け渡す。

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};

use serde::{Deserialize, Serialize};
use tauri::State;

use crate::engine::{self, CompileOptions, CompileOutput, DiagnosticOut, ProjectWorld};

/// ワークスペースのルートごとに World を保持する（増分コンパイルのため再利用）
#[derive(Default)]
pub struct Worlds(Mutex<HashMap<PathBuf, Arc<Mutex<ProjectWorld>>>>);

impl Worlds {
    fn get(&self, root: &str) -> Result<Arc<Mutex<ProjectWorld>>, String> {
        let root = PathBuf::from(root);
        if !root.is_dir() {
            return Err(format!("フォルダが見つかりません: {}", root.display()));
        }
        let mut map = self.0.lock().map_err(|e| e.to_string())?;
        Ok(map
            .entry(root.clone())
            .or_insert_with(|| Arc::new(Mutex::new(ProjectWorld::new(root))))
            .clone())
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CompileRequest {
    pub root: String,
    pub main: String,
    /// 未保存バッファや仮想ファイル（相対パス → テキスト）
    #[serde(default)]
    pub overlay: HashMap<String, String>,
    #[serde(default)]
    pub inputs: HashMap<String, String>,
    #[serde(default)]
    pub query_label: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PdfOutput {
    pub ok: bool,
    pub diagnostics: Vec<DiagnosticOut>,
}

async fn with_world<T: Send + 'static>(
    worlds: &Worlds,
    req: &CompileRequest,
    f: impl FnOnce(&mut ProjectWorld) -> T + Send + 'static,
) -> Result<T, String> {
    let world = worlds.get(&req.root)?;
    let main = req.main.clone();
    let overlay = req.overlay.clone();
    let inputs = req.inputs.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let mut w = world.lock().map_err(|e| e.to_string())?;
        w.prepare(&main, overlay, inputs)?;
        Ok(f(&mut w))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn compile_svg(worlds: State<'_, Worlds>, req: CompileRequest) -> Result<CompileOutput, String> {
    let options = CompileOptions { query_label: req.query_label.clone() };
    with_world(&worlds, &req, move |w| engine::compile_svg(w, &options)).await
}

/// PDF を `out` に書き出す（バイト列を IPC で往復させない）
#[tauri::command]
pub async fn compile_pdf(worlds: State<'_, Worlds>, req: CompileRequest, out: String) -> Result<PdfOutput, String> {
    let result = with_world(&worlds, &req, |w| engine::compile_pdf(w)).await?;
    match result {
        Ok(bytes) => {
            std::fs::write(&out, bytes).map_err(|e| format!("{out}: {e}"))?;
            Ok(PdfOutput { ok: true, diagnostics: Vec::new() })
        }
        Err(diagnostics) => Ok(PdfOutput { ok: false, diagnostics }),
    }
}

/// ディスクに無いバイナリ（base64）を World に登録する。差し替えるまで保持される
#[tauri::command]
pub async fn set_extra_files(worlds: State<'_, Worlds>, root: String, files: HashMap<String, String>) -> Result<(), String> {
    use base64::Engine;
    let world = worlds.get(&root)?;
    let mut decoded = HashMap::new();
    for (path, b64) in files {
        let bytes = base64::engine::general_purpose::STANDARD.decode(b64).map_err(|e| format!("{path}: {e}"))?;
        decoded.insert(path, bytes);
    }
    world.lock().map_err(|e| e.to_string())?.set_extra(decoded);
    Ok(())
}

/// IDE 機能の問い合わせ位置（`path` のファイル内、UTF-16 オフセット）
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct IdeRequest {
    #[serde(flatten)]
    pub compile: CompileRequest,
    pub path: String,
    pub offset: usize,
    #[serde(default)]
    pub explicit: bool,
}

#[tauri::command]
pub async fn ide_complete(worlds: State<'_, Worlds>, req: IdeRequest) -> Result<engine::CompleteOutput, String> {
    let (path, offset, explicit) = (req.path.clone(), req.offset, req.explicit);
    let root = req.compile.root.clone();
    with_world(&worlds, &req.compile, move |w| {
        // パスの補完のため、ディスク上のファイル一覧を渡す（テキスト以外も含む）
        let mut files: Vec<String> = crate::fs::list_tree(&root)
            .map(|t| t.into_iter().filter(|e| !e.dir).map(|e| e.path).collect())
            .unwrap_or_default();
        files.extend(w_overlay_keys(w));
        files.sort();
        files.dedup();
        w.set_ide_files(&files);
        engine::complete(w, &path, offset, explicit)
    })
    .await?
}

fn w_overlay_keys(w: &ProjectWorld) -> Vec<String> {
    w.overlay_keys()
}

#[tauri::command]
pub async fn ide_hover(worlds: State<'_, Worlds>, req: IdeRequest) -> Result<Option<engine::HoverOut>, String> {
    let (path, offset) = (req.path.clone(), req.offset);
    with_world(&worlds, &req.compile, move |w| engine::hover(w, &path, offset)).await?
}

#[tauri::command]
pub async fn ide_definition(worlds: State<'_, Worlds>, req: IdeRequest) -> Result<Option<engine::DefinitionOut>, String> {
    let (path, offset) = (req.path.clone(), req.offset);
    with_world(&worlds, &req.compile, move |w| engine::definition(w, &path, offset)).await?
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JumpClickRequest {
    #[serde(flatten)]
    pub compile: CompileRequest,
    pub page: usize,
    pub x: f64,
    pub y: f64,
}

#[tauri::command]
pub async fn ide_jump_from_click(worlds: State<'_, Worlds>, req: JumpClickRequest) -> Result<Option<engine::SourceJump>, String> {
    let (page, x, y) = (req.page, req.x, req.y);
    with_world(&worlds, &req.compile, move |w| engine::jump_from_click(w, page, x, y)).await?
}

#[tauri::command]
pub async fn ide_jump_from_cursor(worlds: State<'_, Worlds>, req: IdeRequest) -> Result<Option<engine::PreviewJump>, String> {
    let (path, offset) = (req.path.clone(), req.offset);
    with_world(&worlds, &req.compile, move |w| engine::jump_from_cursor(w, &path, offset)).await?
}
