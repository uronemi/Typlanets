//! 「このアプリで開く」（`.typ` の関連付け・Finder へのドロップ・コマンドライン引数）で渡されたパスの受け渡し。
//! フロントの準備ができる前に届くことがあるため、いったん溜めておいて `take_pending_open` で取り出させる。
use serde::Serialize;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, State};

#[derive(Default)]
pub struct PendingOpen(Mutex<Vec<OpenTarget>>);

#[derive(Debug, Serialize, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct OpenTarget {
    pub path: String,
    pub is_dir: bool,
}

/// 引数のうち、実在するフォルダ・`.typ` ファイルだけを拾う（`-psn_…` のようなフラグや存在しないパスは捨てる）
pub fn targets_from_args<I: IntoIterator<Item = String>>(args: I) -> Vec<OpenTarget> {
    args.into_iter()
        .filter(|a| !a.starts_with('-'))
        .filter_map(|a| {
            let p = PathBuf::from(&a);
            if p.is_dir() {
                Some(OpenTarget { path: a, is_dir: true })
            } else if p.is_file() && is_typ(&p) {
                Some(OpenTarget { path: a, is_dir: false })
            } else {
                None
            }
        })
        .collect()
}

fn is_typ(p: &Path) -> bool {
    p.extension().and_then(|e| e.to_str()).is_some_and(|e| e.eq_ignore_ascii_case("typ"))
}

/// 溜めて、開いているウィンドウに知らせる
pub fn push(app: &AppHandle, targets: Vec<OpenTarget>) {
    if targets.is_empty() {
        return;
    }
    if let Some(state) = app.try_state::<PendingOpen>() {
        if let Ok(mut q) = state.0.lock() {
            q.extend(targets);
        }
    }
    let _ = app.emit("open-path", ());
}

use tauri::Manager;

#[tauri::command]
pub fn take_pending_open(state: State<'_, PendingOpen>) -> Vec<OpenTarget> {
    state.0.lock().map(|mut q| std::mem::take(&mut *q)).unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_only_existing_dirs_and_typ_files() {
        let dir = tempfile::tempdir().unwrap();
        let typ = dir.path().join("a.TYP");
        let txt = dir.path().join("a.txt");
        std::fs::write(&typ, "").unwrap();
        std::fs::write(&txt, "").unwrap();
        let args = vec![
            "-psn_0_123".to_string(),
            dir.path().to_string_lossy().into_owned(),
            typ.to_string_lossy().into_owned(),
            txt.to_string_lossy().into_owned(),
            "/no/such/path.typ".to_string(),
        ];
        let got = targets_from_args(args);
        assert_eq!(got.len(), 2);
        assert!(got[0].is_dir && !got[1].is_dir);
    }
}
