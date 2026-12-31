use crate::optional_models::{ModelVerifyResult, OptionalModelStatus};
use crate::AppState;
use tauri::State;
use tauri_plugin_opener::OpenerExt;

#[tauri::command]
pub async fn models_status(state: State<'_, AppState>) -> Result<Vec<OptionalModelStatus>, String> {
    let store = state.models.clone();
    tokio::task::spawn_blocking(move || store.status())
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn models_download(
    state: State<'_, AppState>,
    id: String,
    revision: String,
    accepted: bool,
) -> Result<(), String> {
    state.models.download(&id, &revision, accepted).await?;
    let store = state.models.clone();
    if let Ok(list) = tokio::task::spawn_blocking(move || store.status()).await {
        state
            .livecam_bridge
            .notify_sync_async(serde_json::json!({ "models": list }));
    }
    Ok(())
}

#[tauri::command]
pub async fn models_remove(state: State<'_, AppState>, id: String) -> Result<(), String> {
    let store = state.models.clone();
    tokio::task::spawn_blocking(move || store.remove(&id))
        .await
        .map_err(|e| e.to_string())??;
    let store2 = state.models.clone();
    if let Ok(list) = tokio::task::spawn_blocking(move || store2.status()).await {
        state
            .livecam_bridge
            .notify_sync_async(serde_json::json!({ "models": list }));
    }
    Ok(())
}

#[tauri::command]
pub fn models_license(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    id: String,
) -> Result<(), String> {
    let group = state.models.group(&id)?;
    app.opener()
        .open_url(&group.license_url, None::<&str>)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn models_verify(
    state: State<'_, AppState>,
    id: Option<String>,
) -> Result<ModelVerifyResult, String> {
    state.models.verify(id.as_deref()).await
}
