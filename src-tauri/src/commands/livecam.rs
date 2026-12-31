use crate::livecam_bridge::LiveCamHelperStatus;
use crate::AppState;
use tauri::State;

#[tauri::command]
pub fn livecam_helper_status(state: State<'_, AppState>) -> LiveCamHelperStatus {
    state.livecam_bridge.status()
}

#[tauri::command]
pub async fn livecam_helper_open(
    state: State<'_, AppState>,
) -> Result<LiveCamHelperStatus, String> {
    state.livecam_bridge.open_helper().await
}

#[tauri::command]
pub async fn livecam_helper_close(
    state: State<'_, AppState>,
) -> Result<LiveCamHelperStatus, String> {
    state.livecam_bridge.close_helper().await
}

#[tauri::command]
pub async fn livecam_helper_focus(state: State<'_, AppState>) -> Result<bool, String> {
    state.livecam_bridge.focus_helper().await
}
