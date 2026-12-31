pub mod brand;
pub mod commands;
pub mod config;
pub mod extensions;
pub mod gallery;
pub mod l10n;
pub mod luts;
pub mod mcp;
pub mod mcp_stdio;
pub mod optional_models;
pub mod ort_worker;
pub mod path_boundary;
pub mod platform;
pub mod protocol;
pub mod secrets;
pub mod shadowban;
pub mod updater;

use config::{user_data_dir, AppConfig};
use extensions::ExtensionManager;
use gallery::indexer::{IndexerService, PromotePriority};
use gallery::thumbnails::{ThumbnailMemoryPolicy, ThumbnailService};
use gallery::vrc_import::VrcImportService;
use gallery::{canonical_clean, path_key, same_path, WorkspaceEntry, VRC_IMPORT_DIR};
use luts::LutStore;
use mcp::{DisabledTools, McpPolicySnapshot, McpService};
use optional_models::OptionalModelStore;
use ort_worker::{OrtPolicy, OrtWorkerManager};
use platform::HardwareInfo;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::AtomicBool;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::{DragDropEvent, Emitter, Manager, State, WebviewUrl, WindowEvent};
use tokio::sync::Mutex as AsyncMutex;

const CLOSE_FALLBACK_TIMEOUT: Duration = Duration::from_secs(3);

pub(crate) struct WorkspaceRoot {
    pub(crate) path: PathBuf,
    pub(crate) real: PathBuf,
}

#[derive(Default)]
pub(crate) struct CloseGuard {
    pub(crate) allow_close: bool,
    pub(crate) pending_close_at: Option<Instant>,
}

pub(crate) struct ActiveScan {
    pub(crate) request_id: String,
    pub(crate) cancel: Arc<AtomicBool>,
}

pub struct AppState {
    pub(crate) user_data: PathBuf,
    pub(crate) config: Arc<Mutex<AppConfig>>,
    pub(crate) luts: LutStore,
    pub(crate) http_client: reqwest::Client,
    pub(crate) fonts_cache: Mutex<Option<Vec<String>>>,
    pub(crate) hw_cache: Mutex<Option<HardwareInfo>>,
    pub(crate) close_guard: Mutex<CloseGuard>,
    pub(crate) workspace: Mutex<Option<WorkspaceRoot>>,
    pub(crate) active_scan: Mutex<Option<ActiveScan>>,
    pub(crate) visibility_generation: Mutex<Option<i64>>,
    pub(crate) photo_locks: Mutex<HashMap<String, Arc<AsyncMutex<()>>>>,
    pub(crate) storage_cleanup_lock: AsyncMutex<()>,
    pub(crate) indexer: IndexerService,
    pub(crate) thumbnails: ThumbnailService,
    pub(crate) vrc_import: VrcImportService,
    pub(crate) mcp: McpService,
    pub(crate) models: OptionalModelStore,
    pub(crate) extensions: ExtensionManager,
    pub(crate) ort_model_dir_override: Option<PathBuf>,
    model_dir: PathBuf,
    pub(crate) ort_worker: OrtWorkerManager,
}

impl AppState {
    pub(crate) fn sync_mcp(&self) {
        let (allowed, port) = {
            let mut cfg = self.config.lock().unwrap_or_else(|e| e.into_inner());
            let allowed = cfg.mcp_allowed();
            if allowed {
                let _ = cfg.ensure_mcp_token(&self.user_data);
            }
            (allowed, cfg.mcp_port())
        };
        let mcp = self.mcp.clone();
        tauri::async_runtime::spawn(async move {
            if allowed {
                let _ = mcp.start(port).await;
            } else {
                mcp.stop().await;
            }
        });
    }

    pub(crate) fn sync_memory_mode(&self) {
        let (low_memory, ai_gpu) = {
            let cfg = self.config.lock().unwrap_or_else(|e| e.into_inner());
            let low = cfg
                .settings
                .as_ref()
                .and_then(|s| s.get("lowMemoryMode"))
                .and_then(serde_json::Value::as_bool)
                .unwrap_or(false);
            let gpu = cfg
                .settings
                .as_ref()
                .and_then(|s| s.get("aiGpu"))
                .and_then(serde_json::Value::as_bool)
                .unwrap_or(true);
            (low, gpu)
        };
        self.thumbnails
            .set_memory_policy(ThumbnailMemoryPolicy::for_low_memory(low_memory));
        self.ort_worker
            .set_policy(OrtPolicy::from_settings(low_memory, ai_gpu));
    }

    pub(crate) fn photo_lock(&self, abs: &Path) -> Arc<AsyncMutex<()>> {
        let key = path_key(abs);
        let mut map = self.photo_locks.lock().unwrap_or_else(|e| e.into_inner());
        map.entry(key)
            .or_insert_with(|| Arc::new(AsyncMutex::new(())))
            .clone()
    }

    pub(crate) fn index_imported(&self, root: &Path, entries: Vec<WorkspaceEntry>) {
        if entries.is_empty() {
            return;
        }
        let still_same = self
            .workspace
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .as_ref()
            .is_some_and(|w| same_path(&w.path, root));
        if !still_same {
            return;
        }
        let scan_id = self
            .active_scan
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .as_ref()
            .map(|a| a.request_id.clone())
            .unwrap_or_else(|| "imported".into());
        let rels: Vec<String> = entries.iter().map(|e| e.rel.clone()).collect();
        self.indexer.start(&scan_id, root, entries);
        self.indexer.enqueue(&rels, PromotePriority::Visible);
    }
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
    let real = canonical_clean(&path).ok()?;
    if real.is_dir() {
        Some(WorkspaceRoot { path, real })
    } else {
        None
    }
}

fn initial_ort_model_dir_override() -> Option<PathBuf> {
    std::env::var_os("VRCPA_ORT_MODEL_DIR")
        .or_else(|| std::env::var_os("VRCPA_POC_MODEL_DIR"))
        .filter(|v| !v.is_empty())
        .map(PathBuf::from)
}

fn initial_model_dir() -> PathBuf {
    if let Some(dir) = initial_ort_model_dir_override() {
        return dir;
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

    let user_data = user_data_dir();
    let config = Arc::new(Mutex::new(AppConfig::load(&user_data)));
    let luts = LutStore::new(&user_data);
    let http_client = reqwest::Client::builder()
        .build()
        .unwrap_or_else(|_| reqwest::Client::new());
    let indexer = IndexerService::new(user_data.join("meta-cache").join("v1"));
    let thumbnails = ThumbnailService::new(&user_data);

    let cfg_for_vrc = Arc::clone(&config);
    let vrc_import = VrcImportService::new(
        &user_data,
        Arc::new(move || {
            let cfg = cfg_for_vrc.lock().unwrap_or_else(|e| e.into_inner());
            cfg.export_subfolder().eq_ignore_ascii_case(VRC_IMPORT_DIR)
        }),
    );

    let cfg_for_mcp = Arc::clone(&config);
    let ud_for_mcp = user_data.clone();
    let mcp = McpService::new(Arc::new(move || {
        let mut cfg = cfg_for_mcp.lock().unwrap_or_else(|e| e.into_inner());
        let token = if cfg.mcp_allowed() {
            cfg.ensure_mcp_token(&ud_for_mcp).ok()
        } else {
            None
        };
        let mcp_obj = cfg.settings.as_ref().and_then(|s| s.get("mcp"));
        let disabled_tools = match mcp_obj.and_then(|m| m.get("disabledTools")) {
            None => DisabledTools::None,
            Some(serde_json::Value::Array(arr)) => DisabledTools::List(
                arr.iter()
                    .filter_map(serde_json::Value::as_str)
                    .map(str::to_string)
                    .collect(),
            ),
            Some(_) => DisabledTools::Invalid,
        };
        let livecam_enabled = cfg
            .settings
            .as_ref()
            .and_then(|s| s.get("livecam"))
            .and_then(|l| l.get("enabled"))
            .and_then(serde_json::Value::as_bool)
            .unwrap_or(false);
        let mcp_livecam = mcp_obj
            .and_then(|m| m.get("livecam"))
            .and_then(serde_json::Value::as_bool)
            .unwrap_or(false);
        let livecam_available = cfg!(target_os = "windows") && livecam_enabled && mcp_livecam;
        McpPolicySnapshot {
            token,
            disabled_tools,
            livecam_available,
        }
    }));

    let models = OptionalModelStore::new(&user_data, http_client.clone());
    let extensions = ExtensionManager::new(user_data.clone(), http_client.clone());

    let app_state = AppState {
        user_data,
        config,
        luts,
        http_client,
        fonts_cache: Mutex::new(None),
        hw_cache: Mutex::new(None),
        close_guard: Mutex::new(CloseGuard::default()),
        workspace: Mutex::new(initial_workspace()),
        active_scan: Mutex::new(None),
        visibility_generation: Mutex::new(None),
        photo_locks: Mutex::new(HashMap::new()),
        storage_cleanup_lock: AsyncMutex::new(()),
        indexer,
        thumbnails,
        vrc_import,
        mcp,
        models,
        extensions,
        ort_model_dir_override: initial_ort_model_dir_override(),
        model_dir: initial_model_dir(),
        ort_worker: OrtWorkerManager::default(),
    };
    app_state.sync_memory_mode();

    let mut builder = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init());

    if !poc_mode {
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(win) = app.get_webview_window("main") {
                let _ = win.unminimize();
                let _ = win.set_focus();
            }
        }));
    }

    builder
        .manage(app_state)
        .register_asynchronous_uri_scheme_protocol("vrcpa", |ctx, request, responder| {
            let app_handle = ctx.app_handle().clone();
            let uri = request.uri().clone();
            tauri::async_runtime::spawn(async move {
                let state = app_handle.state::<AppState>();
                let workspace_paths = state
                    .workspace
                    .lock()
                    .ok()
                    .and_then(|g| g.as_ref().map(|w| (w.path.clone(), w.real.clone())));
                let thumbs = state.thumbnails.clone();
                let resp = protocol::handle_vrcpa_request(
                    &uri,
                    workspace_paths
                        .as_ref()
                        .map(|(p, r)| (p.as_path(), r.as_path())),
                    &thumbs,
                )
                .await;
                responder.respond(resp);
            });
        })
        .invoke_handler(tauri::generate_handler![
            // Stage 1 PoC commands (kept until Stage 6 cleanup)
            poc_info,
            poc_raw_echo,
            poc_ort_infer,
            poc_ort_shutdown,
            poc_report_result,
            // Stage 2: Settings & Secrets
            commands::settings::settings_get,
            commands::settings::settings_set,
            commands::settings::mcp_regen_token,
            commands::settings::ai_key_status,
            commands::settings::ai_set_key,
            commands::settings::ai_shadowban,
            // Stage 2: LUTs
            commands::luts::luts_list,
            commands::luts::luts_read,
            commands::luts::luts_save,
            commands::luts::luts_remove,
            // Stage 2: App / Window / Export / System
            commands::app::fonts_list,
            commands::app::app_hardware_info,
            commands::app::app_check_update,
            commands::app::app_open_x_compose,
            commands::app::win_set_theme,
            commands::app::app_confirm_close,
            commands::app::app_cancel_close,
            commands::app::ui_unsaved,
            commands::app::dialog_choose_dir,
            commands::app::clipboard_write_image,
            commands::app::export_write,
            // Stage 3: Workspace / Gallery / Indexer / Thumbnails / Storage / VRC Auto-Import
            commands::workspace::ws_get_state,
            commands::workspace::ws_choose,
            commands::workspace::ws_open,
            commands::workspace::ws_commit,
            commands::workspace::ws_forget,
            commands::workspace::ws_scan,
            commands::workspace::ws_scan_stream,
            commands::workspace::ws_cancel_scan,
            commands::workspace::ws_import_dialog,
            commands::workspace::ws_import_paths,
            commands::workspace::ws_read_sidecar,
            commands::workspace::ws_save_sidecar,
            commands::workspace::ws_delete_photo,
            commands::workspace::ws_reveal,
            commands::workspace::gallery_visible,
            commands::workspace::meta_retry,
            commands::storage::storage_usage,
            commands::storage::storage_clear,
            commands::vrc_import::vrc_import_activate,
            commands::vrc_import::vrc_import_detect,
            commands::vrc_import::vrc_import_choose,
            commands::vrc_import::vrc_import_reveal,
            commands::vrc_import::vrc_import_configure,
            commands::vrc_import::vrc_import_sync,
            // Stage 4: Rust native ORT isolated inference service
            commands::ai::ai_ort_run,
            commands::ai::ai_ort_reset,
            commands::ai::ai_ort_stats,
            // Stage 5: Rust MCP server, optional model store, and LiveCam extension manager
            commands::mcp::mcp_info,
            commands::mcp::mcp_reply,
            commands::models::models_status,
            commands::models::models_download,
            commands::models::models_remove,
            commands::models::models_license,
            commands::models::models_verify,
            commands::extensions::ext_livecam_status,
            commands::extensions::ext_livecam_check,
            commands::extensions::ext_livecam_install,
            commands::extensions::ext_livecam_remove,
        ])
        .setup(move |app| {
            let state = app.state::<AppState>();
            if let Some(win) = app.get_webview_window("main") {
                // Wire indexer meta:patches events
                let win_meta = win.clone();
                state.indexer.set_on_patches(move |batch| {
                    let _ = win_meta.emit("meta:patches", batch);
                });

                // Wire MCP renderer tool-call and status events
                let win_mcp_call = win.clone();
                let win_mcp_status = win.clone();
                state.mcp.set_emitters(
                    move |call_ev| {
                        let _ = win_mcp_call.emit("mcp:call", call_ev);
                    },
                    move |status| {
                        let _ = win_mcp_status.emit("mcp:status", status);
                    },
                );
                if !poc_mode {
                    state.sync_mcp();
                }

                // Wire VRC Auto-Import status + entries events (and feed newly imported entries to indexer)
                let win_vrc_status = win.clone();
                let win_vrc_entries = win.clone();
                let app_vrc = app.handle().clone();
                state.vrc_import.set_callbacks(
                    move |status| {
                        let _ = win_vrc_status.emit("vrcImport:status", status);
                    },
                    move |ev| {
                        let _ = win_vrc_entries.emit("vrcImport:entries", &ev);
                        let st = app_vrc.state::<AppState>();
                        st.index_imported(Path::new(&ev.workspace), ev.entries);
                    },
                );

                let win_for_events = win.clone();
                let app_for_events = app.handle().clone();
                win.on_window_event(move |event| match event {
                    WindowEvent::DragDrop(DragDropEvent::Drop { paths, .. }) => {
                        let list: Vec<String> = paths
                            .iter()
                            .map(|p| p.to_string_lossy().into_owned())
                            .collect();
                        let _ = win_for_events.emit("vrcpa:file-drop", list);
                    }
                    WindowEvent::CloseRequested { api, .. } if !poc_mode => {
                        let state = app_for_events.state::<AppState>();
                        let mut guard = state
                            .close_guard
                            .lock()
                            .unwrap_or_else(|e| e.into_inner());
                        if guard.allow_close {
                            return;
                        }
                        if let Some(since) = guard.pending_close_at {
                            if since.elapsed() > CLOSE_FALLBACK_TIMEOUT {
                                return;
                            }
                            api.prevent_close();
                            return;
                        }
                        api.prevent_close();
                        guard.pending_close_at = Some(Instant::now());
                        drop(guard);
                        let _ = win_for_events.emit("app:requestClose", ());
                    }
                    WindowEvent::Destroyed => {
                        let state = app_for_events.state::<AppState>();
                        state.mcp.stop_now();
                        state.vrc_import.close();
                        state.indexer.flush_sync();
                        state.ort_worker.shutdown_all();
                    }
                    _ => {}
                });

                if let Ok(poc_url) = std::env::var("VRCPA_POC_URL") {
                    if let Ok(parsed) = poc_url.parse() {
                        let _ = win.navigate(parsed);
                    }
                } else if poc_mode {
                    let _ = win.navigate(
                        WebviewUrl::App("index.html".into())
                            .to_string()
                            .parse()
                            .unwrap(),
                    );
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
