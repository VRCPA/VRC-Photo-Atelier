use crate::brand::mcp_protocol;
use crate::AppState;
use serde::Serialize;
use serde_json::Value;
use tauri::State;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct McpInfoResponse {
    pub running: bool,
    pub port: u16,
    pub error: Option<String>,
    pub terms_version: u32,
    pub default_port: u16,
    pub token: Option<String>,
    pub exe_path: String,
    pub bridge_path: String,
}

#[tauri::command]
pub fn mcp_info(state: State<'_, AppState>) -> McpInfoResponse {
    let st = state.mcp.status();
    let (port, token) = {
        let mut cfg = state.config.lock().unwrap_or_else(|e| e.into_inner());
        let port = cfg.mcp_port();
        let token = if cfg.mcp_allowed() {
            cfg.ensure_mcp_token(&state.user_data).ok()
        } else {
            None
        };
        (port, token)
    };
    let exe_path = std::env::current_exe()
        .map(|p| p.to_string_lossy().into_owned())
        .unwrap_or_default();

    McpInfoResponse {
        running: st.running,
        port,
        error: st.error,
        terms_version: mcp_protocol().terms_version,
        default_port: mcp_protocol().default_port,
        token,
        exe_path,
        bridge_path: "--mcp-stdio".into(),
    }
}

#[tauri::command]
pub fn mcp_reply(
    state: State<'_, AppState>,
    id: u64,
    result: Option<Value>,
    error: Option<String>,
) {
    state.mcp.reply(id, result, error);
}
