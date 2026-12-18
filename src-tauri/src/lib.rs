pub mod commands;
pub mod engine;
pub mod fs;
pub mod git;
pub mod launch;
pub mod present;
pub mod watcher;
mod menu;

use std::sync::atomic::{AtomicUsize, Ordering};
use tauri::{AppHandle, WebviewUrl, WebviewWindowBuilder};

/// 新しいウィンドウを開く。`path` はアプリ内のパス（例: `editor/<id>`）。省略するとプロジェクト一覧
#[tauri::command]
fn open_window(app: AppHandle, path: Option<String>) -> Result<(), String> {
    static COUNTER: AtomicUsize = AtomicUsize::new(1);
    let label = format!("win-{}", COUNTER.fetch_add(1, Ordering::Relaxed));
    let url = WebviewUrl::App(path.unwrap_or_else(|| "index.html".into()).into());
    WebviewWindowBuilder::new(&app, label, url)
        .title("Typlanets")
        .inner_size(1280.0, 800.0)
        .min_inner_size(640.0, 480.0)
        .build()
        .map(|_| ())
        .map_err(|e| e.to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_process::init())
        .setup(|app| {
            // 更新の公開鍵が未設定でもアプリは起動できるよう、登録の失敗は無視する（更新の確認時にエラーとして表示される）
            #[cfg(desktop)]
            let _ = app.handle().plugin(tauri_plugin_updater::Builder::new().build());
            // コマンドライン引数（`typlanets <フォルダ|file.typ>`、Windows / Linux の関連付け）
            launch::push(app.handle(), launch::targets_from_args(std::env::args().skip(1)));
            menu::install(app.handle())
        })
        .on_menu_event(menu::on_event)
        .manage(launch::PendingOpen::default())
        .manage(present::PresentSessions::default())
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::Destroyed = event {
                present::on_window_destroyed(tauri::Manager::app_handle(window), window.label());
            }
        })
        .manage(commands::Worlds::default())
        .manage(watcher::Watchers::default())
        .invoke_handler(tauri::generate_handler![
            commands::compile_svg,
            commands::compile_pdf,
            commands::set_extra_files,
            commands::ide_complete,
            commands::ide_hover,
            commands::ide_definition,
            commands::ide_jump_from_click,
            commands::ide_jump_from_cursor,
            open_window,
            git::git_status,
            git::git_init,
            git::git_commit,
            git::git_diff,
            git::git_pull,
            git::git_push,
            launch::take_pending_open,
            present::present_start,
            present::present_set_deck,
            present::present_set_index,
            present::present_get_snapshot,
            present::present_toggle_fullscreen,
            present::present_stop,
            fs::fs_list_tree,
            fs::fs_read_text,
            fs::fs_read_bytes,
            fs::fs_write,
            fs::fs_remove,
            fs::fs_rmdir,
            fs::fs_rename,
            fs::fs_mkdir,
            fs::fs_trash_dir,
            fs::library_dir,
            fs::store_get,
            fs::store_set,
            watcher::watch_workspace,
            watcher::unwatch_workspace
        ])
        .build(tauri::generate_context!())
        .expect("Tauri の起動に失敗しました")
        .run(|_app, _event| {
            // macOS: Finder の「このアプリで開く」・Dock へのドロップ
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Opened { urls } = _event {
                let paths = urls.into_iter().filter_map(|u| u.to_file_path().ok()).map(|p| p.to_string_lossy().into_owned());
                launch::push(_app, launch::targets_from_args(paths));
            }
        });
}
