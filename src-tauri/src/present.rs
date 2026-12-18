//! 発表者ビュー。編集ウィンドウを持ち主として、発表者ウィンドウ（`present-<id>`）と
//! 聴衆ウィンドウ（`audience-<id>`）の 2 枚を開く。`<id>` は編集ウィンドウのラベル。
//! ページの SVG は数 MB になり得るため、イベントでは送らず、ここに保持して各ウィンドウが取りに来る。
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager, State, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

#[derive(Debug, Serialize, Deserialize, Clone, PartialEq)]
pub struct OutlineItem {
    pub title: String,
    pub start: usize,
    pub end: usize,
}

#[derive(Debug, Serialize, Clone, Default)]
pub struct Snapshot {
    pub revision: u64,
    pub pages: Vec<String>,
    pub outline: Vec<OutlineItem>,
    pub index: usize,
}

#[derive(Default)]
pub struct PresentSessions(Mutex<HashMap<String, Snapshot>>);

fn presenter_label(id: &str) -> String {
    format!("present-{id}")
}
fn audience_label(id: &str) -> String {
    format!("audience-{id}")
}

/// 範囲外の位置は最後のページに丸める（編集でページ数が減ったとき用）
pub fn clamp_index(index: usize, page_count: usize) -> usize {
    index.min(page_count.saturating_sub(1))
}

fn notify(app: &AppHandle, id: &str, event: &str, payload: impl Serialize + Clone) {
    for label in [presenter_label(id), audience_label(id), id.to_string()] {
        let _ = app.emit_to(label.as_str(), event, payload.clone());
    }
}

fn open(app: &AppHandle, label: &str, role: &str, id: &str) -> Result<WebviewWindow, String> {
    if let Some(w) = app.get_webview_window(label) {
        let _ = w.set_focus();
        return Ok(w);
    }
    let url = format!("present?role={role}&session={}", urlencoding(id));
    WebviewWindowBuilder::new(app, label, WebviewUrl::App(url.into()))
        .title(if role == "presenter" { "Typlanets - 発表者ビュー" } else { "Typlanets - スライドショー" })
        .inner_size(1280.0, 800.0)
        .min_inner_size(640.0, 400.0)
        .build()
        .map_err(|e| e.to_string())
}

/// ラベルに使える英数字とハイフン以外を %XX にする（ウィンドウのラベルは英数字・`-`・`_` のみだが、念のため）
fn urlencoding(s: &str) -> String {
    s.bytes()
        .map(|b| if b.is_ascii_alphanumeric() || b == b'-' || b == b'_' { (b as char).to_string() } else { format!("%{b:02X}") })
        .collect()
}

#[tauri::command]
pub fn present_start(
    app: AppHandle,
    window: WebviewWindow,
    sessions: State<'_, PresentSessions>,
    pages: Vec<String>,
    outline: Vec<OutlineItem>,
    index: usize,
) -> Result<(), String> {
    let id = window.label().to_string();
    if id.starts_with("present-") || id.starts_with("audience-") {
        return Err("発表者ビューからは開始できません".into());
    }
    let index = clamp_index(index, pages.len());
    sessions.0.lock().map_err(|e| e.to_string())?.insert(id.clone(), Snapshot { revision: 1, pages, outline, index });

    let presenter = open(&app, &presenter_label(&id), "presenter", &id)?;
    let audience = open(&app, &audience_label(&id), "audience", &id)?;

    // 2 画面以上なら聴衆用を編集ウィンドウとは別のモニターでフルスクリーンにする。
    // 1 画面のときは通常のウィンドウのまま（別 Space に隔離されて発表者ビューと並べられなくなるのを避ける）
    let monitors = app.available_monitors().map_err(|e| e.to_string())?;
    if monitors.len() > 1 {
        let current = window.current_monitor().ok().flatten().map(|m| m.name().cloned());
        if let Some(other) = monitors.iter().find(|m| Some(m.name().cloned()) != current) {
            let pos = other.position();
            let _ = audience.set_position(tauri::PhysicalPosition::new(pos.x + 40, pos.y + 40));
            let _ = audience.set_fullscreen(true);
        }
    }
    let _ = presenter.set_focus();
    Ok(())
}

#[tauri::command]
pub fn present_set_deck(
    app: AppHandle,
    sessions: State<'_, PresentSessions>,
    session: String,
    pages: Vec<String>,
    outline: Vec<OutlineItem>,
    index: usize,
) -> Result<(), String> {
    let mut map = sessions.0.lock().map_err(|e| e.to_string())?;
    let Some(s) = map.get_mut(&session) else { return Ok(()) };
    s.index = clamp_index(index, pages.len());
    s.pages = pages;
    s.outline = outline;
    s.revision += 1;
    let revision = s.revision;
    drop(map);
    notify(&app, &session, "present:deck-updated", revision);
    Ok(())
}

#[tauri::command]
pub fn present_set_index(app: AppHandle, sessions: State<'_, PresentSessions>, session: String, index: usize) -> Result<(), String> {
    let mut map = sessions.0.lock().map_err(|e| e.to_string())?;
    let Some(s) = map.get_mut(&session) else { return Ok(()) };
    let next = clamp_index(index, s.pages.len());
    // 変わらないときは通知しない（編集側と相互に通知し合ってループするのを防ぐ）
    if next == s.index {
        return Ok(());
    }
    s.index = next;
    drop(map);
    notify(&app, &session, "present:index", next);
    Ok(())
}

#[tauri::command]
pub fn present_get_snapshot(sessions: State<'_, PresentSessions>, session: String) -> Result<Option<Snapshot>, String> {
    Ok(sessions.0.lock().map_err(|e| e.to_string())?.get(&session).cloned())
}

/// 聴衆ウィンドウだけを切り替える（全画面の入り切り）
#[tauri::command]
pub fn present_toggle_fullscreen(window: WebviewWindow) -> Result<(), String> {
    let on = window.is_fullscreen().map_err(|e| e.to_string())?;
    window.set_fullscreen(!on).map_err(|e| e.to_string())
}

fn close_session(app: &AppHandle, id: &str) {
    if let Some(s) = app.try_state::<PresentSessions>() {
        if let Ok(mut map) = s.0.lock() {
            map.remove(id);
        }
    }
    for label in [presenter_label(id), audience_label(id)] {
        if let Some(w) = app.get_webview_window(&label) {
            let _ = w.destroy();
        }
    }
    let _ = app.emit_to(id, "present:closed", ());
}

#[tauri::command]
pub fn present_stop(app: AppHandle, session: String) {
    close_session(&app, &session);
}

/// ウィンドウが閉じられたときの後始末。編集・発表者のどちらかが閉じたらセッション全体を終える
pub fn on_window_destroyed(app: &AppHandle, label: &str) {
    if let Some(id) = label.strip_prefix("present-") {
        close_session(app, id);
    } else if label.starts_with("audience-") {
        // 聴衆だけ閉じられた場合は、発表者ビューを続けられるようそのまま残す
    } else {
        close_session(app, label);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn clamps_index_to_page_count() {
        assert_eq!(clamp_index(5, 3), 2);
        assert_eq!(clamp_index(1, 3), 1);
        assert_eq!(clamp_index(4, 0), 0);
    }

    #[test]
    fn labels_are_derived_from_session() {
        assert_eq!(presenter_label("win-2"), "present-win-2");
        assert_eq!(audience_label("main"), "audience-main");
    }

    #[test]
    fn urlencoding_escapes_non_label_characters() {
        assert_eq!(urlencoding("win-2"), "win-2");
        assert_eq!(urlencoding("a b/c"), "a%20b%2Fc");
    }
}
