use crate::gallery::vrc_import::{VrcImportOfferReply, VrcImportState};
use crate::l10n::tr;
use crate::AppState;
use serde::{Deserialize, Serialize};
use std::path::Path;
use tauri::State;
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_opener::OpenerExt;
use tokio::sync::oneshot;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VrcImportReply {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub state: Option<VrcImportState>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VrcImportConfigureReq {
    pub token: Option<String>,
    pub frequency: String,
    pub enabled: bool,
}

fn is_active_workspace(state: &AppState, workspace: &str) -> bool {
    if workspace.is_empty() {
        return false;
    }
    let matches_open = state
        .workspace
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .as_ref()
        .is_some_and(|w| w.path.to_string_lossy() == workspace);
    matches_open && state.vrc_import.state().workspace.as_deref() == Some(workspace)
}

#[tauri::command]
pub async fn vrc_import_activate(
    state: State<'_, AppState>,
    workspace: String,
) -> Result<VrcImportState, String> {
    let matches_open = !workspace.is_empty()
        && state
            .workspace
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .as_ref()
            .is_some_and(|w| w.path.to_string_lossy() == workspace);
    if !matches_open {
        return Ok(state.vrc_import.state());
    }
    let svc = state.vrc_import.clone();
    let user_data = state.user_data.clone();
    let st = tokio::task::spawn_blocking(move || {
        let _ = std::fs::create_dir_all(&user_data);
        svc.activate(&workspace).unwrap_or_else(|_| svc.state())
    })
    .await
    .map_err(|e| e.to_string())?;
    state
        .livecam_bridge
        .notify_sync_async(serde_json::json!({ "vrcImport": &st }));
    Ok(st)
}

#[tauri::command]
pub async fn vrc_import_detect(
    state: State<'_, AppState>,
    workspace: String,
) -> Result<VrcImportOfferReply, String> {
    if !is_active_workspace(&state, &workspace) {
        return Ok(VrcImportOfferReply {
            error: Some("workspaceUnavailable".into()),
            candidate: None,
            path: None,
        });
    }
    let svc = state.vrc_import.clone();
    tokio::task::spawn_blocking(move || svc.offer(&workspace, None, true))
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn vrc_import_choose(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    workspace: String,
) -> Result<VrcImportOfferReply, String> {
    if !is_active_workspace(&state, &workspace) {
        return Ok(VrcImportOfferReply {
            error: Some("workspaceUnavailable".into()),
            candidate: None,
            path: None,
        });
    }
    let lang = {
        let cfg = state.config.lock().unwrap_or_else(|e| e.into_inner());
        cfg.language().map(str::to_string)
    };
    let start_dir = state
        .vrc_import
        .get_source(&workspace, None)
        .ok()
        .flatten()
        .map(std::path::PathBuf::from)
        .filter(|p| p.is_dir())
        .or_else(dirs::picture_dir);

    let mut picker = app
        .dialog()
        .file()
        .set_title(tr(lang.as_deref(), "vrcImportChoose", &[]));
    if let Some(dir) = start_dir {
        picker = picker.set_directory(dir);
    }
    let (tx, rx) = oneshot::channel();
    picker.pick_folder(move |folder| {
        let _ = tx.send(folder);
    });
    let Some(chosen) = rx.await.ok().flatten().and_then(|fp| fp.into_path().ok()) else {
        return Ok(VrcImportOfferReply {
            error: None,
            candidate: None,
            path: None,
        });
    };
    if !is_active_workspace(&state, &workspace) {
        return Ok(VrcImportOfferReply {
            error: Some("workspaceUnavailable".into()),
            candidate: None,
            path: None,
        });
    }
    let svc = state.vrc_import.clone();
    tokio::task::spawn_blocking(move || svc.offer(&workspace, Some(&chosen), false))
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn vrc_import_reveal(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    workspace: String,
    token: Option<String>,
) -> Result<VrcImportReply, String> {
    if !is_active_workspace(&state, &workspace) {
        return Ok(VrcImportReply {
            error: Some("workspaceUnavailable".into()),
            state: None,
        });
    }
    let source = match state.vrc_import.get_source(&workspace, token.as_deref()) {
        Ok(Some(src)) if Path::new(&src).is_dir() => src,
        _ => {
            return Ok(VrcImportReply {
                error: Some("sourceUnavailable".into()),
                state: None,
            });
        }
    };
    if app.opener().open_path(&source, None::<&str>).is_err() {
        return Ok(VrcImportReply {
            error: Some("sourceUnavailable".into()),
            state: None,
        });
    }
    Ok(VrcImportReply {
        error: None,
        state: None,
    })
}

#[tauri::command]
pub async fn vrc_import_configure(
    state: State<'_, AppState>,
    workspace: String,
    settings: VrcImportConfigureReq,
) -> Result<VrcImportReply, String> {
    if !is_active_workspace(&state, &workspace) {
        return Ok(VrcImportReply {
            error: Some("workspaceUnavailable".into()),
            state: None,
        });
    }
    let svc = state.vrc_import.clone();
    let res = tokio::task::spawn_blocking(move || {
        svc.configure(
            &workspace,
            settings.token.as_deref(),
            &settings.frequency,
            settings.enabled,
        )
    })
    .await
    .map_err(|e| e.to_string())?;
    Ok(match res {
        Ok(st) => {
            state
                .livecam_bridge
                .notify_sync_async(serde_json::json!({ "vrcImport": &st }));
            VrcImportReply {
                error: None,
                state: Some(st),
            }
        }
        Err(err) => VrcImportReply {
            error: Some(err.code.into()),
            state: None,
        },
    })
}

#[tauri::command]
pub fn vrc_import_sync(
    state: State<'_, AppState>,
    workspace: String,
) -> VrcImportReply {
    if !is_active_workspace(&state, &workspace) {
        return VrcImportReply {
            error: Some("workspaceUnavailable".into()),
            state: None,
        };
    }
    match state.vrc_import.sync(&workspace) {
        Ok(st) => VrcImportReply {
            error: None,
            state: Some(st),
        },
        Err(err) => VrcImportReply {
            error: Some(err.code.into()),
            state: None,
        },
    }
}
