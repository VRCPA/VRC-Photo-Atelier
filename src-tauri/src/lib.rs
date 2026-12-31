pub mod ort_worker;
pub mod path_boundary;
pub mod protocol;

use ort_worker::OrtWorkerManager;
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::sync::Mutex;
use tauri::{DragDropEvent, Emitter, Manager, State, WebviewUrl, WindowEvent};

struct WorkspaceRoot {
    path: PathBuf,
    real: PathBuf,
}

struct AppState {
    workspace: Mutex<Option<WorkspaceRoot>>,
    model_dir: PathBuf,
    ort_worker: OrtWorkerManager,
}

#[derive(Serialize)]
struct PocInfo {
    pid: u32,
    platform: &'static str,
    arch: &'static str,
    ws_origin: &'static str,
    thumb_origin: &'static str,
    poc_root: Option<String>,
}

#[tauri::command]
fn poc_info(state: State<'_, AppState>) -> PocInfo {
    let poc_root = state
        .workspace
        .lock()
        .ok()
        .and_then(|g| g.as_ref().map(|w| w.path.to_string_lossy().into_owned()));
    #[cfg(target_os = "windows")]
    let (ws_origin, thumb_origin) = ("http://vrcpa.localhost/ws", "http://vrcpa.localhost/thumb");
    #[cfg(not(target_os = "windows"))]
    let (ws_origin, thumb_origin) = ("vrcpa://localhost/ws", "vrcpa://localhost/thumb");
    PocInfo {
        pid: std::process::id(),
        platform: std::env::consts::OS,
        arch: std::env::consts::ARCH,
        ws_origin,
        thumb_origin,
        poc_root,
    }
}

/// Raw binary IPC echo command to benchmark zero-JSON ArrayBuffer round-trips (12 MB / 30 MB).
#[tauri::command]
fn poc_raw_echo(request: tauri::ipc::Request<'_>) -> Result<tauri::ipc::Response, String> {
    match request.body() {
        tauri::ipc::InvokeBody::Raw(bytes) => Ok(tauri::ipc::Response::new(bytes.clone())),
        tauri::ipc::InvokeBody::Json(_) => Err("expected raw binary body".into()),
    }
}

#[derive(Deserialize)]
struct PocOrtHeader {
    model: String,
    dims: Vec<i64>,
    #[serde(default = "default_true")]
    prefer_gpu: bool,
    #[serde(default = "default_threads")]
    threads: usize,
}

fn default_true() -> bool {
    true
}
fn default_threads() -> usize {
    4
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct PocOrtOutHeader {
    dims: Vec<i64>,
    load_ms: f64,
    run_ms: f64,
    ep: String,
    worker_pid: u32,
}

/// Raw binary IPC command to run ONNX inference via short-lived `VRCPA --ort-worker` child process.
/// Request body:  `[u32 LE header_len][JSON PocOrtHeader][raw f32 LE bytes]`
/// Response body: `[u32 LE header_len][JSON PocOrtOutHeader][raw output f32 LE bytes]`
#[tauri::command]
async fn poc_ort_infer(
    request: tauri::ipc::Request<'_>,
    state: State<'_, AppState>,
) -> Result<tauri::ipc::Response, String> {
    let raw = match request.body() {
        tauri::ipc::InvokeBody::Raw(bytes) => bytes.clone(),
        tauri::ipc::InvokeBody::Json(_) => return Err("expected raw binary body".into()),
    };
    if raw.len() < 4 {
        return Err("truncated binary header".into());
    }
    let header_len = u32::from_le_bytes([raw[0], raw[1], raw[2], raw[3]]) as usize;
    if header_len == 0 || 4 + header_len > raw.len() {
        return Err("invalid binary header length".into());
    }
    let header: PocOrtHeader = serde_json::from_slice(&raw[4..4 + header_len])
        .map_err(|e| format!("invalid header JSON: {e}"))?;
    let tensor_bytes = raw[4 + header_len..].to_vec();

    let model_path = OrtWorkerManager::resolve_model_file(&state.model_dir, &header.model)?;
    let (resp, out_bytes) = state.ort_worker.run_inference(
        &model_path,
        header.dims,
        &tensor_bytes,
        header.prefer_gpu,
        header.threads,
    )?;

    let out_header = PocOrtOutHeader {
        dims: resp.dims,
        load_ms: resp.load_ms,
        run_ms: resp.run_ms,
        ep: resp.ep,
        worker_pid: resp.worker_pid,
    };
    let out_header_bytes = serde_json::to_vec(&out_header).map_err(|e| e.to_string())?;
    let mut framed = Vec::with_capacity(4 + out_header_bytes.len() + out_bytes.len());
    framed.extend_from_slice(&(out_header_bytes.len() as u32).to_le_bytes());
    framed.extend_from_slice(&out_header_bytes);
    framed.extend_from_slice(&out_bytes);
    Ok(tauri::ipc::Response::new(framed))
}

#[tauri::command]
fn poc_ort_shutdown(state: State<'_, AppState>) -> bool {
    state.ort_worker.shutdown()
}

/// Automated PoC report hook: active ONLY when `VRCPA_POC_RESULT_FILE` env var is set.
#[tauri::command]
fn poc_report_result(app: tauri::AppHandle, payload: serde_json::Value) -> Result<(), String> {
    let dest = std::env::var_os("VRCPA_POC_RESULT_FILE")
        .ok_or_else(|| "PoC reporting is not enabled".to_string())?;
    let path = PathBuf::from(dest);
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let text = serde_json::to_string_pretty(&payload).map_err(|e| e.to_string())?;
    std::fs::write(&path, text).map_err(|e| e.to_string())?;
    if std::env::var_os("VRCPA_POC_AUTO_EXIT").is_some() {
        app.exit(0);
    }
    Ok(())
}

fn initial_workspace() -> Option<WorkspaceRoot> {
    let dir = std::env::var_os("VRCPA_POC_ROOT")?;
    let path = PathBuf::from(dir);
    let real = std::fs::canonicalize(&path).ok()?;
    if real.is_dir() {
        Some(WorkspaceRoot { path, real })
    } else {
        None
    }
}

fn initial_model_dir() -> PathBuf {
    if let Some(dir) = std::env::var_os("VRCPA_POC_MODEL_DIR") {
        return PathBuf::from(dir);
    }
    std::env::current_dir()
        .unwrap_or_else(|_| PathBuf::from("."))
        .join("public")
        .join("models")
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let poc_mode = std::env::var_os("VRCPA_POC_MODE").is_some();
    let poc_hidden = std::env::var_os("VRCPA_TEST_HIDDEN").is_some();

    let mut builder = tauri::Builder::default();

    if !poc_mode {
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(win) = app.get_webview_window("main") {
                let _ = win.unminimize();
                let _ = win.set_focus();
            }
        }));
    }

    builder
        .manage(AppState {
            workspace: Mutex::new(initial_workspace()),
            model_dir: initial_model_dir(),
            ort_worker: OrtWorkerManager::default(),
        })
        .register_asynchronous_uri_scheme_protocol("vrcpa", |ctx, request, responder| {
            let app_handle = ctx.app_handle().clone();
            let uri = request.uri().clone();
            std::thread::spawn(move || {
                let state = app_handle.state::<AppState>();
                let workspace_paths = state
                    .workspace
                    .lock()
                    .ok()
                    .and_then(|g| g.as_ref().map(|w| (w.path.clone(), w.real.clone())));
                let resp = protocol::handle_vrcpa_request(
                    &uri,
                    workspace_paths
                        .as_ref()
                        .map(|(p, r)| (p.as_path(), r.as_path())),
                );
                responder.respond(resp);
            });
        })
        .invoke_handler(tauri::generate_handler![
            poc_info,
            poc_raw_echo,
            poc_ort_infer,
            poc_ort_shutdown,
            poc_report_result,
        ])
        .setup(move |app| {
            if let Some(win) = app.get_webview_window("main") {
                let win_for_events = win.clone();
                win.on_window_event(move |event| {
                    if let WindowEvent::DragDrop(DragDropEvent::Drop { paths, .. }) = event {
                        let list: Vec<String> = paths
                            .iter()
                            .map(|p| p.to_string_lossy().into_owned())
                            .collect();
                        let _ = win_for_events.emit("vrcpa:file-drop", list);
                    }
                });

                if let Ok(poc_url) = std::env::var("VRCPA_POC_URL") {
                    if let Ok(parsed) = poc_url.parse() {
                        let _ = win.navigate(parsed);
                    }
                } else if poc_mode {
                    let _ = win.navigate(WebviewUrl::App("index.html".into()).to_string().parse().unwrap());
                }

                if !poc_hidden {
                    let _ = win.show();
                }
            }
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running VRC Photo Atelier (Tauri)");
}
