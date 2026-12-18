//! ネイティブメニュー。項目の実処理はフロント側（フォーカス中のウィンドウに `menu` イベントで通知）。
//! Ctrl+B / Ctrl+Shift+E はフロントのキー処理が持っているため、ここではアクセラレータを付けない（二重実行を避ける）
use tauri::menu::{Menu, MenuEvent, MenuItem, PredefinedMenuItem, Submenu};
use tauri::{AppHandle, Emitter, Manager, Wry};

fn item(app: &AppHandle, id: &str, text: &str, accel: Option<&str>) -> tauri::Result<MenuItem<Wry>> {
    MenuItem::with_id(app, id, text, true, accel)
}

pub fn install(app: &AppHandle) -> Result<(), Box<dyn std::error::Error>> {
    let sep = || PredefinedMenuItem::separator(app);

    let app_menu = Submenu::with_items(
        app,
        "Typlanets",
        true,
        &[
            &PredefinedMenuItem::about(app, Some("Typlanets について"), None)?,
            &sep()?,
            &PredefinedMenuItem::services(app, None)?,
            &sep()?,
            &PredefinedMenuItem::hide(app, None)?,
            &PredefinedMenuItem::hide_others(app, None)?,
            &PredefinedMenuItem::show_all(app, None)?,
            &sep()?,
            &PredefinedMenuItem::quit(app, None)?,
        ],
    )?;
    let file = Submenu::with_items(
        app,
        "ファイル",
        true,
        &[
            &item(app, "new-project", "新規プロジェクト", Some("CmdOrCtrl+N"))?,
            &item(app, "new-window", "新しいウィンドウ", Some("CmdOrCtrl+Shift+N"))?,
            &sep()?,
            &item(app, "export-pdf", "PDF を書き出す…", None)?,
            &sep()?,
            &PredefinedMenuItem::close_window(app, Some("ウィンドウを閉じる"))?,
        ],
    )?;
    let edit = Submenu::with_items(
        app,
        "編集",
        true,
        &[
            &PredefinedMenuItem::undo(app, None)?,
            &PredefinedMenuItem::redo(app, None)?,
            &sep()?,
            &PredefinedMenuItem::cut(app, None)?,
            &PredefinedMenuItem::copy(app, None)?,
            &PredefinedMenuItem::paste(app, None)?,
            &PredefinedMenuItem::select_all(app, None)?,
        ],
    )?;
    let view = Submenu::with_items(
        app,
        "表示",
        true,
        &[
            &item(app, "toggle-sidebar", "サイドバーを切り替え", None)?,
            &item(app, "jump-to-preview", "プレビューの該当位置へ移動", Some("CmdOrCtrl+Shift+Enter"))?,
            &sep()?,
            &PredefinedMenuItem::fullscreen(app, None)?,
        ],
    )?;
    let window = Submenu::with_items(
        app,
        "ウィンドウ",
        true,
        &[&PredefinedMenuItem::minimize(app, None)?, &PredefinedMenuItem::maximize(app, None)?],
    )?;
    Menu::with_items(app, &[&app_menu, &file, &edit, &view, &window]).and_then(|m| app.set_menu(m)).map(|_| ())?;
    Ok(())
}

pub fn on_event(app: &AppHandle, event: MenuEvent) {
    let id = event.id().as_ref();
    if id == "new-window" {
        let _ = crate::open_window(app.clone(), None);
        return;
    }
    // フォーカスのあるウィンドウにだけ通知する
    let target = app.webview_windows().into_values().find(|w| w.is_focused().unwrap_or(false));
    if let Some(w) = target {
        let _ = w.emit("menu", id);
    }
}
