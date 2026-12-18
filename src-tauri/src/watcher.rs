//! ワークスペースのファイル監視。外部エディタ・git・AI ツールによる変更を検知し、
//! フロントへ `workspace-changed` を送る（中身はフロントが読み直す）。

use std::collections::HashMap;
use std::path::Path;
use std::sync::Mutex;
use std::time::Duration;

use notify_debouncer_mini::notify::{self, RecursiveMode};
use notify_debouncer_mini::{new_debouncer, DebounceEventResult, DebouncedEventBatch, Debouncer};
use serde::Serialize;
use tauri::{AppHandle, Emitter, State};

const IGNORED_NAMES: [&str; 4] = [".git", "node_modules", ".DS_Store", ".typlanets"];

#[derive(Default)]
pub struct Watchers(Mutex<HashMap<String, Debouncer<notify::RecommendedWatcher>>>);

#[derive(Clone, Serialize)]
struct Changed {
    root: String,
}

/// 無視する場所（.git の中など）だけの変更かどうか
pub fn is_ignored(root: &Path, path: &Path) -> bool {
    let rel = path.strip_prefix(root).unwrap_or(path);
    rel.components().any(|c| {
        let name = c.as_os_str().to_string_lossy();
        IGNORED_NAMES.contains(&name.as_ref()) || name.ends_with(".typlanets-tmp")
    })
}

#[tauri::command]
pub fn watch_workspace(app: AppHandle, window: tauri::WebviewWindow, watchers: State<'_, Watchers>, root: String) -> Result<(), String> {
    // 監視はウィンドウごとに持つ（同じフォルダを複数のウィンドウで開いても、片方の終了で止まらないように）
    let label = window.label().to_string();
    let key = format!("{label}\n{root}");
    let mut map = watchers.0.lock().map_err(|e| e.to_string())?;
    if map.contains_key(&key) {
        return Ok(());
    }
    let emit_root = root.clone();
    let root_path = std::path::PathBuf::from(&root);
    let watch_root = root_path.clone();
    let mut debouncer = new_debouncer(Duration::from_millis(400), move |res: DebounceEventResult| {
        let changed = match res {
            Ok(DebouncedEventBatch::Events(events)) => events.iter().any(|e| !is_ignored(&watch_root, &e.path)),
            // 取りこぼしがあり得るときは読み直してもらう
            Ok(DebouncedEventBatch::Rescan) => true,
            Ok(_) => true,
            Err(_) => false,
        };
        if changed {
            let _ = app.emit_to(label.as_str(), "workspace-changed", Changed { root: emit_root.clone() });
        }
    })
    .map_err(|e| e.to_string())?;
    debouncer
        .watcher()
        .watch(&root_path, RecursiveMode::Recursive)
        .map_err(|e| format!("{root}: {e}"))?;
    map.insert(key, debouncer);
    Ok(())
}

#[tauri::command]
pub fn unwatch_workspace(window: tauri::WebviewWindow, watchers: State<'_, Watchers>, root: String) -> Result<(), String> {
    watchers.0.lock().map_err(|e| e.to_string())?.remove(&format!("{}\n{root}", window.label()));
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ignores_git_and_temp_files() {
        let root = Path::new("/r");
        assert!(is_ignored(root, Path::new("/r/.git/index")));
        assert!(is_ignored(root, Path::new("/r/a/node_modules/x.js")));
        assert!(is_ignored(root, Path::new("/r/main.typ.typlanets-tmp")));
        assert!(!is_ignored(root, Path::new("/r/a/main.typ")));
    }
}
