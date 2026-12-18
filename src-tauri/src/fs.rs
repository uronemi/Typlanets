//! ワークスペース（実フォルダ）の入出力。パスは `/` 区切りの相対パスで受け渡し、
//! OS 固有のパスへの変換はこのファイルの中だけで行う。

use std::path::{Component, Path, PathBuf};

use serde::Serialize;
use tauri::{ipc::Request, AppHandle, Manager};

/// 一覧・検索から常に除外する名前
const IGNORED_NAMES: [&str; 4] = [".git", "node_modules", ".DS_Store", ".typlanets"];

/// `root` の外に出る・絶対パス・空のパスを拒否して結合する
pub fn safe_join(root: &str, rel: &str) -> Result<PathBuf, String> {
    let rel_path = Path::new(rel.trim_start_matches('/'));
    for c in rel_path.components() {
        match c {
            Component::Normal(_) => {}
            _ => return Err(format!("不正なパスです: {rel}")),
        }
    }
    if rel.trim_matches('/').is_empty() {
        return Err("パスが空です".into());
    }
    Ok(Path::new(root).join(rel_path))
}

#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TreeEntry {
    pub path: String,
    pub dir: bool,
    pub size: u64,
    pub mtime_ms: i64,
}

pub fn list_tree(root: &str) -> Result<Vec<TreeEntry>, String> {
    let root_path = Path::new(root);
    if !root_path.is_dir() {
        return Err(format!("フォルダが見つかりません: {root}"));
    }
    let walker = ignore::WalkBuilder::new(root_path)
        .standard_filters(false)
        .follow_links(false)
        .filter_entry(|e| !IGNORED_NAMES.contains(&e.file_name().to_string_lossy().as_ref()))
        .build();
    let mut out = Vec::new();
    for entry in walker {
        let entry = entry.map_err(|e| e.to_string())?;
        let Ok(rel) = entry.path().strip_prefix(root_path) else { continue };
        if rel.as_os_str().is_empty() {
            continue;
        }
        let meta = entry.metadata().map_err(|e| e.to_string())?;
        let path = rel
            .components()
            .map(|c| c.as_os_str().to_string_lossy().into_owned())
            .collect::<Vec<_>>()
            .join("/");
        let mtime_ms = meta
            .modified()
            .ok()
            .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|d| d.as_millis() as i64)
            .unwrap_or(0);
        out.push(TreeEntry { path, dir: meta.is_dir(), size: meta.len(), mtime_ms });
    }
    out.sort_by(|a, b| a.path.cmp(&b.path));
    Ok(out)
}

#[tauri::command]
pub async fn fs_list_tree(root: String) -> Result<Vec<TreeEntry>, String> {
    tauri::async_runtime::spawn_blocking(move || list_tree(&root)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn fs_read_text(root: String, path: String) -> Result<String, String> {
    let p = safe_join(&root, &path)?;
    tauri::async_runtime::spawn_blocking(move || {
        let bytes = std::fs::read(&p).map_err(|e| format!("{}: {e}", p.display()))?;
        let text = String::from_utf8(bytes).map_err(|_| format!("UTF-8 ではありません: {}", p.display()))?;
        Ok(text.strip_prefix('\u{feff}').map(str::to_owned).unwrap_or(text))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn fs_read_bytes(root: String, path: String) -> Result<tauri::ipc::Response, String> {
    let p = safe_join(&root, &path)?;
    let bytes = tauri::async_runtime::spawn_blocking(move || {
        std::fs::read(&p).map_err(|e| format!("{}: {e}", p.display()))
    })
    .await
    .map_err(|e| e.to_string())??;
    Ok(tauri::ipc::Response::new(bytes))
}

/// 本文（生バイト）を受け取り書き込む。ヘッダ `x-root` / `x-path`（URI エンコード）で場所を指定する
#[tauri::command]
pub async fn fs_write(request: Request<'_>) -> Result<(), String> {
    let header = |name: &str| -> Result<String, String> {
        let raw = request.headers().get(name).and_then(|v| v.to_str().ok()).ok_or(format!("{name} がありません"))?;
        urlencoding_decode(raw)
    };
    let root = header("x-root")?;
    let path = header("x-path")?;
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err("本文がバイト列ではありません".into());
    };
    let p = safe_join(&root, &path)?;
    let bytes = bytes.clone();
    tauri::async_runtime::spawn_blocking(move || write_atomic(&p, &bytes)).await.map_err(|e| e.to_string())?
}

fn urlencoding_decode(s: &str) -> Result<String, String> {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            let hex = std::str::from_utf8(&bytes[i + 1..i + 3]).map_err(|e| e.to_string())?;
            out.push(u8::from_str_radix(hex, 16).map_err(|e| e.to_string())?);
            i += 3;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    String::from_utf8(out).map_err(|e| e.to_string())
}

/// 一時ファイルに書いてから置き換える（書き込み中の破損を避ける）
pub fn write_atomic(path: &Path, bytes: &[u8]) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| format!("{}: {e}", parent.display()))?;
    }
    let tmp = path.with_extension(format!(
        "{}.typlanets-tmp",
        path.extension().and_then(|e| e.to_str()).unwrap_or("")
    ));
    std::fs::write(&tmp, bytes).map_err(|e| format!("{}: {e}", tmp.display()))?;
    std::fs::rename(&tmp, path).map_err(|e| {
        let _ = std::fs::remove_file(&tmp);
        format!("{}: {e}", path.display())
    })
}

#[tauri::command]
pub async fn fs_remove(root: String, path: String) -> Result<(), String> {
    let p = safe_join(&root, &path)?;
    tauri::async_runtime::spawn_blocking(move || {
        if p.is_dir() {
            std::fs::remove_dir_all(&p)
        } else if p.exists() {
            std::fs::remove_file(&p)
        } else {
            Ok(())
        }
        .map_err(|e| format!("{}: {e}", p.display()))
    })
    .await
    .map_err(|e| e.to_string())?
}

/// 空のフォルダだけを消す（無視対象の `.git` などが残っていれば何もしない）
#[tauri::command]
pub async fn fs_rmdir(root: String, path: String) -> Result<(), String> {
    let p = safe_join(&root, &path)?;
    let _ = std::fs::remove_dir(&p);
    Ok(())
}

#[tauri::command]
pub async fn fs_rename(root: String, from: String, to: String) -> Result<(), String> {
    let a = safe_join(&root, &from)?;
    let b = safe_join(&root, &to)?;
    if b.exists() {
        return Err(format!("すでに存在します: {to}"));
    }
    if let Some(parent) = b.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    std::fs::rename(&a, &b).map_err(|e| format!("{from}: {e}"))
}

#[tauri::command]
pub async fn fs_mkdir(root: String, path: String) -> Result<(), String> {
    let p = safe_join(&root, &path)?;
    std::fs::create_dir_all(&p).map_err(|e| format!("{}: {e}", p.display()))
}

/// 既定のプロジェクト置き場（`~/Documents/Typlanets`）。無ければ作る
#[tauri::command]
pub async fn library_dir(app: AppHandle) -> Result<String, String> {
    let dir = app.path().document_dir().map_err(|e| e.to_string())?.join("Typlanets");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.to_string_lossy().into_owned())
}

/// フォルダを OS のごみ箱へ移す（完全削除はしない）
#[tauri::command]
pub async fn fs_trash_dir(path: String) -> Result<(), String> {
    trash::delete(&path).map_err(|e| e.to_string())
}

/* ---- アプリ設定ストア（AppData の JSON） ---- */

fn store_path(app: &AppHandle, key: &str) -> Result<PathBuf, String> {
    if key.is_empty() || !key.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') {
        return Err(format!("不正なキーです: {key}"));
    }
    Ok(app.path().app_data_dir().map_err(|e| e.to_string())?.join("store").join(format!("{key}.json")))
}

#[tauri::command]
pub async fn store_get(app: AppHandle, key: String) -> Result<Option<String>, String> {
    let p = store_path(&app, &key)?;
    match std::fs::read_to_string(&p) {
        Ok(s) => Ok(Some(s)),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(format!("{}: {e}", p.display())),
    }
}

#[tauri::command]
pub async fn store_set(app: AppHandle, key: String, value: String) -> Result<(), String> {
    let p = store_path(&app, &key)?;
    write_atomic(&p, value.as_bytes())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn safe_join_rejects_escape() {
        assert!(safe_join("/r", "../x").is_err());
        assert!(safe_join("/r", "a/../../x").is_err());
        assert!(safe_join("/r", "").is_err());
        assert_eq!(safe_join("/r", "/a/b.typ").unwrap(), Path::new("/r/a/b.typ"));
    }

    #[test]
    fn tree_skips_ignored_and_lists_dirs() {
        let d = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(d.path().join("a/.git")).unwrap();
        std::fs::create_dir_all(d.path().join(".git")).unwrap();
        std::fs::write(d.path().join("main.typ"), "x").unwrap();
        std::fs::write(d.path().join("a/b.typ"), "yy").unwrap();
        std::fs::write(d.path().join(".DS_Store"), "").unwrap();
        let t = list_tree(d.path().to_str().unwrap()).unwrap();
        let names: Vec<_> = t.iter().map(|e| (e.path.as_str(), e.dir)).collect();
        assert_eq!(names, vec![("a", true), ("a/b.typ", false), ("main.typ", false)]);
    }

    #[test]
    fn atomic_write_creates_parents() {
        let d = tempfile::tempdir().unwrap();
        let p = d.path().join("x/y/z.typ");
        write_atomic(&p, b"hi").unwrap();
        assert_eq!(std::fs::read(&p).unwrap(), b"hi");
    }

    #[test]
    fn decodes_percent() {
        assert_eq!(urlencoding_decode("%E3%81%82/a%20b").unwrap(), "あ/a b");
    }
}
