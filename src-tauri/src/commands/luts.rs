use crate::luts::{LutListItem, LutPayload, StoredLut};
use crate::AppState;
use tauri::State;

#[tauri::command]
pub fn luts_list(state: State<'_, AppState>) -> Result<Vec<LutListItem>, String> {
    state.luts.list()
}

#[tauri::command]
pub fn luts_read(state: State<'_, AppState>, id: String) -> Result<Option<StoredLut>, String> {
    state.luts.read(&id)
}

#[tauri::command]
pub async fn luts_save(
    state: State<'_, AppState>,
    id: String,
    payload: LutPayload,
) -> Result<(), String> {
    state.luts.save(&id, payload).await
}

#[tauri::command]
pub async fn luts_remove(state: State<'_, AppState>, id: String) -> Result<(), String> {
    state.luts.remove(&id).await
}
