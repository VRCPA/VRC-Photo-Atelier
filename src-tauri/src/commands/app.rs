use crate::brand::{about_meta, app_version, brand};
use crate::l10n::tr;
use crate::path_boundary::safe_name;
use crate::platform::{
    ask_three_button_dialog, collect_hardware_info, list_system_fonts, write_clipboard_image,
    HardwareInfo,
};
use crate::updater::{check_updates, UpdateCheckResult};
use crate::AppState;
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use tauri::window::Color;
use tauri::{State, Theme};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_opener::OpenerExt;
use tokio::sync::oneshot;
use uuid::Uuid;

const EXPORT_BASE_EXTS: [&str; 5] = [".jpg", ".png", ".webp", ".mp4", ".webm"];
const X_COMPOSE_URL: &str = "https://x.com/compose/post";

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportWriteMeta {
    pub name: String,
    pub location: String,
    #[serde(default)]
    pub custom_dir: String,
    #[serde(default)]
    pub use_subfolder: bool,
    #[serde(default)]
    pub subfolder: String,
    #[serde(default = "default_conflict")]
    pub conflict: String,
    #[serde(default)]
    pub reveal: bool,
}

fn default_conflict() -> String {
    "rename".into()
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(tag = "status", rename_all = "lowercase")]
pub enum ExportWriteResult {
    Written { path: String, name: String },
    Skipped { name: String },
    Canceled,
}

/// Extract lowercased extension matching Node `path.extname()` (leading dot excluded from stem).
fn node_extname_lower(raw_name: &str) -> String {
    let base = raw_name
        .rsplit(['/', '\\'])
        .next()
        .unwrap_or(raw_name);
    match base.rfind('.') {
        Some(idx) if idx > 0 => base[idx..].to_ascii_lowercase(),
        _ => String::new(),
    }
}

/// Parse framed binary payload `[u32 LE header_len][JSON ExportWriteMeta][raw file bytes]`
/// without cloning the file payload bytes.
pub(crate) fn parse_export_frame(raw: &[u8]) -> Result<(ExportWriteMeta, &[u8]), &'static str> {
    if raw.len() < 4 {
        return Err("badData");
    }
    let header_len = u32::from_le_bytes([raw[0], raw[1], raw[2], raw[3]]) as usize;
    if header_len == 0 || 4 + header_len > raw.len() {
        return Err("badData");
    }
    let meta: ExportWriteMeta =
        serde_json::from_slice(&raw[4..4 + header_len]).map_err(|_| "badData")?;
    Ok((meta, &raw[4 + header_len..]))
}

/// Validate extension allowlist and sanitize filename (exact mirror of `electron/ipc/app.cjs`).
pub(crate) fn validate_and_sanitize_export_name(
    raw_name: &str,
    location: &str,
) -> Result<(String, String), &'static str> {
    let ext = node_extname_lower(raw_name);
    let comic_ext = brand().comic_ext.to_ascii_lowercase();
    let allowed = EXPORT_BASE_EXTS.contains(&ext.as_str())
        || (location == "ask" && (ext == comic_ext || ext == ".cube"));
    if !allowed {
        return Err("badData");
    }
    let fallback = format!("export{ext}");
    let mut name = safe_name(raw_name, &fallback);
    if node_extname_lower(&name) != ext {
        name.push_str(&ext);
    }
    Ok((name, ext))
}

pub(crate) fn atomic_write_bytes(dest: &Path, data: &[u8]) -> Result<(), String> {
    if let Some(parent) = dest.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("create export dir failed: {e}"))?;
    }
    let tmp = PathBuf::from(format!("{}.{}.tmp", dest.display(), Uuid::new_v4()));
    let write_res = fs::write(&tmp, data).and_then(|_| fs::rename(&tmp, dest));
    if let Err(err) = write_res {
        let _ = fs::remove_file(&tmp);
        return Err(err.to_string());
    }
    Ok(())
}

pub(crate) fn resolve_non_ask_dir(
    meta: &ExportWriteMeta,
    workspace: Option<&Path>,
) -> Result<PathBuf, &'static str> {
    if meta.location == "custom" {
        if meta.custom_dir.is_empty() || !Path::new(&meta.custom_dir).is_absolute() {
            return Err("noDir");
        }
        let mut dir = PathBuf::from(&meta.custom_dir);
        if meta.use_subfolder && !meta.subfolder.is_empty() {
            dir = dir.join(safe_name(&meta.subfolder, "Export"));
        }
        Ok(dir)
    } else {
        let Some(ws) = workspace else {
            return Err("noWs");
        };
        if meta.use_subfolder {
            Ok(ws.join(safe_name(&meta.subfolder, "Export")))
        } else {
            Ok(ws.to_path_buf())
        }
    }
}

pub(crate) fn next_available_path(dir: &Path, name: &str, ext: &str) -> PathBuf {
    let base_len = name.len().saturating_sub(ext.len());
    let stem = &name[..base_len];
    let mut i = 1u64;
    loop {
        let candidate = dir.join(format!("{stem}-{i}{ext}"));
        if fs::metadata(&candidate).is_err() {
            return candidate;
        }
        i += 1;
    }
}

async fn run_three_button_on_main(
    window: &tauri::WebviewWindow,
    title: String,
    message: String,
    detail: String,
    buttons: [String; 3],
) -> usize {
    let (tx, rx) = oneshot::channel();
    let win_clone = window.clone();
    let scheduled = window.run_on_main_thread(move || {
        let refs = [buttons[0].as_str(), buttons[1].as_str(), buttons[2].as_str()];
        let idx = ask_three_button_dialog(&win_clone, &title, &message, &detail, refs);
        let _ = tx.send(idx);
    });
    if scheduled.is_err() {
        return 2;
    }
    rx.await.unwrap_or(2)
}

#[tauri::command]
pub async fn fonts_list(state: State<'_, AppState>) -> Result<Vec<String>, String> {
    {
        let cache = state.fonts_cache.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(list) = cache.as_ref() {
            return Ok(list.clone());
        }
    }
    let list = tokio::task::spawn_blocking(list_system_fonts)
        .await
        .map_err(|e| format!("font enumeration join error: {e}"))??;
    let mut cache = state.fonts_cache.lock().unwrap_or_else(|e| e.into_inner());
    *cache = Some(list.clone());
    Ok(list)
}

#[tauri::command]
pub async fn app_hardware_info(state: State<'_, AppState>) -> Result<HardwareInfo, String> {
    {
        let cache = state.hw_cache.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(info) = cache.as_ref() {
            return Ok(info.clone());
        }
    }
    let info = tokio::task::spawn_blocking(collect_hardware_info)
        .await
        .map_err(|e| format!("hardware info join error: {e}"))?;
    let mut cache = state.hw_cache.lock().unwrap_or_else(|e| e.into_inner());
    *cache = Some(info.clone());
    Ok(info)
}

#[tauri::command]
pub async fn app_check_update(state: State<'_, AppState>) -> Result<UpdateCheckResult, String> {
    Ok(check_updates(
        &state.http_client,
        app_version(),
        &about_meta().repository,
        None,
    )
    .await)
}

#[tauri::command]
pub fn app_open_x_compose(app: tauri::AppHandle) -> Result<(), String> {
    app.opener()
        .open_url(X_COMPOSE_URL, None::<&str>)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn win_set_theme(window: tauri::WebviewWindow, theme: String) -> Result<(), String> {
    let target = match theme.as_str() {
        "light" => Some(Theme::Light),
        "system" => None,
        _ => Some(Theme::Dark),
    };
    let _ = window.set_theme(target);
    let resolved = target.unwrap_or_else(|| window.theme().unwrap_or(Theme::Dark));
    let bg = match resolved {
        Theme::Light => Color(0xec, 0xec, 0xef, 0xff),
        _ => Color(0x0d, 0x0d, 0x0f, 0xff),
    };
    let _ = window.set_background_color(Some(bg));
    Ok(())
}

#[tauri::command]
pub fn app_cancel_close(state: State<'_, AppState>) {
    let mut guard = state.close_guard.lock().unwrap_or_else(|e| e.into_inner());
    guard.pending_close_at = None;
}

#[tauri::command]
pub fn app_confirm_close(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
) -> Result<(), String> {
    {
        let mut guard = state.close_guard.lock().unwrap_or_else(|e| e.into_inner());
        guard.allow_close = true;
        guard.pending_close_at = None;
    }
    window.close().map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn ui_unsaved(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
    count: u64,
) -> Result<&'static str, String> {
    let lang = {
        let cfg = state.config.lock().unwrap_or_else(|e| e.into_inner());
        cfg.language().map(str::to_string)
    };
    let l = lang.as_deref();
    let count_str = count.to_string();
    let idx = run_three_button_on_main(
        &window,
        brand().name.clone(),
        tr(l, "unsaved", &[("n", &count_str)]),
        tr(l, "unsavedDetail", &[]),
        [
            tr(l, "save", &[]),
            tr(l, "dontSave", &[]),
            tr(l, "cancel", &[]),
        ],
    )
    .await;
    Ok(match idx {
        0 => "save",
        1 => "discard",
        _ => "cancel",
    })
}

#[tauri::command]
pub async fn dialog_choose_dir(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    default_path: Option<String>,
) -> Result<Option<String>, String> {
    let (lang, workspace) = {
        let cfg = state.config.lock().unwrap_or_else(|e| e.into_inner());
        let ws = state
            .workspace
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .as_ref()
            .map(|w| w.path.clone());
        (cfg.language().map(str::to_string), ws)
    };
    let start_dir = default_path
        .as_deref()
        .map(PathBuf::from)
        .filter(|p| p.is_dir())
        .or(workspace)
        .or_else(dirs::picture_dir);

    let mut picker = app
        .dialog()
        .file()
        .set_title(tr(lang.as_deref(), "chooseDir", &[]));
    if let Some(dir) = start_dir {
        picker = picker.set_directory(dir);
    }
    let (tx, rx) = oneshot::channel();
    picker.pick_folder(move |folder| {
        let _ = tx.send(folder);
    });
    Ok(rx
        .await
        .ok()
        .flatten()
        .and_then(|fp| fp.into_path().ok())
        .map(|p| p.to_string_lossy().into_owned()))
}

/// Write encoded PNG/JPEG/WebP image bytes from a Raw IPC body directly to system clipboard.
#[tauri::command]
pub async fn clipboard_write_image(request: tauri::ipc::Request<'_>) -> Result<bool, String> {
    let bytes = match request.body() {
        tauri::ipc::InvokeBody::Raw(b) => b.as_slice(),
        tauri::ipc::InvokeBody::Json(_) => return Ok(false),
    };
    write_clipboard_image(bytes)
}

/// Write exported file bytes from a framed Raw IPC body (`[u32 LE header_len][JSON ExportWriteMeta][bytes]`).
#[tauri::command]
pub async fn export_write(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    request: tauri::ipc::Request<'_>,
    state: State<'_, AppState>,
) -> Result<ExportWriteResult, String> {
    let raw = match request.body() {
        tauri::ipc::InvokeBody::Raw(b) => b.as_slice(),
        tauri::ipc::InvokeBody::Json(_) => return Err(tr(None, "badData", &[])),
    };

    let (lang, export_sub, workspace) = {
        let cfg = state.config.lock().unwrap_or_else(|e| e.into_inner());
        let ws = state
            .workspace
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .as_ref()
            .map(|w| w.path.clone());
        (
            cfg.language().map(str::to_string),
            cfg.export_subfolder(),
            ws,
        )
    };
    let l = lang.as_deref();

    let (meta, data) = parse_export_frame(raw).map_err(|k| tr(l, k, &[]))?;
    let (name, ext) =
        validate_and_sanitize_export_name(&meta.name, &meta.location).map_err(|k| tr(l, k, &[]))?;

    let finish = |dest: PathBuf| -> Result<ExportWriteResult, String> {
        atomic_write_bytes(&dest, data)?;
        if meta.reveal {
            let _ = app.opener().reveal_item_in_dir(&dest);
        }
        let final_name = dest
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_else(|| name.clone());
        Ok(ExportWriteResult::Written {
            path: dest.to_string_lossy().into_owned(),
            name: final_name,
        })
    };

    if meta.location == "ask" {
        let base = match &workspace {
            Some(ws) => {
                let candidate = ws.join(&export_sub);
                if candidate.is_dir() {
                    candidate
                } else {
                    ws.clone()
                }
            }
            None => dirs::picture_dir().unwrap_or_else(|| PathBuf::from(".")),
        };
        let ext_no_dot = ext.trim_start_matches('.');
        let ext_upper = ext_no_dot.to_ascii_uppercase();
        let (tx, rx) = oneshot::channel();
        app.dialog()
            .file()
            .set_title(tr(l, "exportTitle", &[]))
            .set_directory(base)
            .set_file_name(&name)
            .add_filter(ext_upper, &[ext_no_dot])
            .save_file(move |file| {
                let _ = tx.send(file);
            });
        let Some(chosen) = rx.await.ok().flatten().and_then(|fp| fp.into_path().ok()) else {
            return Ok(ExportWriteResult::Canceled);
        };
        return finish(chosen);
    }

    let dir = resolve_non_ask_dir(&meta, workspace.as_deref()).map_err(|k| tr(l, k, &[]))?;
    fs::create_dir_all(&dir).map_err(|e| format!("create export dir failed: {e}"))?;

    let mut dest = dir.join(&name);
    if fs::metadata(&dest).is_ok() {
        let policy = if meta.conflict == "ask" {
            let dir_str = dir.to_string_lossy().into_owned();
            let idx = run_three_button_on_main(
                &window,
                brand().name.clone(),
                tr(l, "exists", &[("name", &name)]),
                tr(l, "existsDetail", &[("dir", &dir_str)]),
                [
                    tr(l, "rename", &[]),
                    tr(l, "overwrite", &[]),
                    tr(l, "skip", &[]),
                ],
            )
            .await;
            match idx {
                0 => "rename",
                1 => "overwrite",
                _ => "skip",
            }
        } else {
            meta.conflict.as_str()
        };
        if policy == "skip" {
            return Ok(ExportWriteResult::Skipped { name });
        }
        if policy != "overwrite" {
            dest = next_available_path(&dir, &name, &ext);
        }
    }

    finish(dest)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn pack_frame(meta: &serde_json::Value, payload: &[u8]) -> Vec<u8> {
        let hdr = serde_json::to_vec(meta).unwrap();
        let mut buf = Vec::with_capacity(4 + hdr.len() + payload.len());
        buf.extend_from_slice(&(hdr.len() as u32).to_le_bytes());
        buf.extend_from_slice(&hdr);
        buf.extend_from_slice(payload);
        buf
    }

    #[test]
    fn parses_export_frame_and_enforces_extension_allowlist() {
        let raw = pack_frame(
            &serde_json::json!({
                "name": "CON.jpg",
                "location": "workspace",
                "useSubfolder": true,
                "subfolder": "Exports",
                "conflict": "rename",
                "reveal": false
            }),
            b"\xff\xd8\xff\xe0",
        );
        let (meta, bytes) = parse_export_frame(&raw).unwrap();
        assert_eq!(bytes, b"\xff\xd8\xff\xe0");

        let (sanitized, ext) = validate_and_sanitize_export_name(&meta.name, &meta.location).unwrap();
        assert_eq!(sanitized, "_CON.jpg");
        assert_eq!(ext, ".jpg");

        // .cube and .vrcpacomic allowed ONLY for location == "ask"
        assert!(validate_and_sanitize_export_name("look.cube", "ask").is_ok());
        assert!(validate_and_sanitize_export_name("page.vrcpacomic", "ask").is_ok());
        assert!(validate_and_sanitize_export_name("look.cube", "workspace").is_err());
        assert!(validate_and_sanitize_export_name("page.vrcpacomic", "custom").is_err());
        assert!(validate_and_sanitize_export_name("evil.exe", "ask").is_err());
        assert!(validate_and_sanitize_export_name(".jpg", "workspace").is_err());

        // Truncated or bad frames rejected
        assert!(parse_export_frame(&[1, 2]).is_err());
        assert!(parse_export_frame(&[99, 0, 0, 0, b'{', b'}']).is_err());
    }

    #[test]
    fn resolves_non_ask_dirs_conflict_renaming_and_atomic_write() {
        let root = std::env::temp_dir().join(format!("vrcpa-export-test-{}", Uuid::new_v4()));
        fs::create_dir_all(&root).unwrap();

        let bad_custom = ExportWriteMeta {
            name: "a.png".into(),
            location: "custom".into(),
            custom_dir: "relative/path".into(),
            use_subfolder: false,
            subfolder: String::new(),
            conflict: "rename".into(),
            reveal: false,
        };
        assert_eq!(resolve_non_ask_dir(&bad_custom, Some(&root)), Err("noDir"));

        let ws_meta = ExportWriteMeta {
            name: "shot.png".into(),
            location: "workspace".into(),
            custom_dir: String::new(),
            use_subfolder: true,
            subfolder: "NUL".into(),
            conflict: "rename".into(),
            reveal: false,
        };
        assert_eq!(resolve_non_ask_dir(&ws_meta, None), Err("noWs"));
        let dir = resolve_non_ask_dir(&ws_meta, Some(&root)).unwrap();
        assert_eq!(dir, root.join("_NUL"));

        let first = dir.join("shot.png");
        atomic_write_bytes(&first, b"img1").unwrap();
        assert_eq!(fs::read(&first).unwrap(), b"img1");

        let renamed = next_available_path(&dir, "shot.png", ".png");
        assert_eq!(renamed, dir.join("shot-1.png"));
        atomic_write_bytes(&renamed, b"img2").unwrap();

        let renamed2 = next_available_path(&dir, "shot.png", ".png");
        assert_eq!(renamed2, dir.join("shot-2.png"));

        // Overwrite cleanly with no leftover tmp files
        atomic_write_bytes(&first, b"img1-updated").unwrap();
        assert_eq!(fs::read(&first).unwrap(), b"img1-updated");

        let entries: Vec<_> = fs::read_dir(&dir)
            .unwrap()
            .flatten()
            .map(|e| e.file_name().to_string_lossy().into_owned())
            .collect();
        assert_eq!(entries.len(), 2);
        assert!(entries.iter().all(|n| !n.ends_with(".tmp")));

        let _ = fs::remove_dir_all(&root);
    }
}
