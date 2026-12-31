use crate::extensions::{LiveCamExtensionManifest, LiveCamExtensionStatus};
use crate::AppState;
use tauri::State;

#[tauri::command]
pub fn ext_livecam_status(state: State<'_, AppState>) -> LiveCamExtensionStatus {
    state.extensions.status()
}

#[tauri::command]
pub async fn ext_livecam_check(
    state: State<'_, AppState>,
) -> Result<Option<LiveCamExtensionManifest>, String> {
    state.extensions.check_latest(None).await
}

#[tauri::command]
pub async fn ext_livecam_install(
    state: State<'_, AppState>,
) -> Result<LiveCamExtensionStatus, String> {
    let _ = state.livecam_bridge.close_helper().await;
    state.extensions.install(None, false).await
}

#[tauri::command]
pub async fn ext_livecam_remove(
    state: State<'_, AppState>,
) -> Result<LiveCamExtensionStatus, String> {
    let _ = state.livecam_bridge.close_helper().await;
    let mgr = state.extensions.clone();
    tokio::task::spawn_blocking(move || mgr.remove())
        .await
        .map_err(|e| e.to_string())?
}
