//! Tauri ↔ Windows Electron LiveCam Helper cross-process bridge (`protocolVersion = 1`).
//!
//! Security & architectural invariants (`task/todo-154.md` §3 & §4.5):
//! - Binds strictly to `127.0.0.1:0` (ephemeral loopback port).
//! - Constant-time Bearer token authentication (256-bit random token per session);
//!   token is passed to the helper ONLY via environment variables (`VRCPA_BRIDGE_*`),
//!   never in command-line arguments.
//! - Rejects non-loopback `Host` headers and any request carrying a browser `Origin` header.
//! - Single-writer ownership: only Tauri writes `vrcpa-config.json` and `luts/`.
//!   Helper settings patches are strictly allowlisted to safe `settings.livecam.*` keys
//!   (cannot alter `livecam.enabled`, `mcp.*`, `aiKeys`, or `export.*`).
//! - Bidirectional liveness: helper receives a piped `stdin` handle and sends periodic
//!   heartbeats; Tauri triggers graceful `/helper/shutdown` (running `shutdownLivecam`)
//!   with a kill fallback on close/exit so no orphan helper locks `vrcpa-vcam.dll`.

use crate::extensions::{livecam_install_dir, LIVECAM_PROTOCOL_VERSION};
use crate::gallery::WorkspaceEntry;
use crate::luts::{LutPayload, StoredLut};
use crate::mcp::CALL_TIMEOUT;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::future::Future;
use std::path::{Path, PathBuf};
use std::pin::Pin;
use std::process::{ChildStdin, Command, Stdio};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::{oneshot, watch, Mutex as AsyncMutex};
use uuid::Uuid;

const MAX_HEADER_BYTES: usize = 32 * 1024;
const MAX_JSON_BODY: usize = 4 * 1024 * 1024;
const MAX_BINARY_BODY: usize = 16 * 1024 * 1024;
const REGISTER_WAIT_TIMEOUT: Duration = Duration::from_secs(10);
const SHUTDOWN_HTTP_TIMEOUT: Duration = Duration::from_millis(2500);
const SHUTDOWN_EXIT_TIMEOUT: Duration = Duration::from_millis(2500);

/// Whitelisted `settings.livecam.*` subkeys that the LiveCam Helper is allowed to patch.
/// Notably excludes `enabled` (owned exclusively by Tauri main Settings UI).
pub const ALLOWED_LIVECAM_PATCH_KEYS: [&str; 8] = [
    "autoEdit",
    "moveSpeed",
    "timer",
    "motion",
    "printMode",
    "onboardingSeen",
    "vcam",
    "guide",
];

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct LiveCamHelperStatus {
    pub supported: bool,
    pub protocol_version: u32,
    pub installed: bool,
    pub running: bool,
    pub connected: bool,
    pub pid: Option<u32>,
    pub bridge_port: u16,
    pub helper_port: Option<u16>,
    pub camera_on: bool,
    pub vcam_running: bool,
    pub error: Option<String>,
}

impl Default for LiveCamHelperStatus {
    fn default() -> Self {
        Self {
            supported: cfg!(target_os = "windows"),
            protocol_version: LIVECAM_PROTOCOL_VERSION,
            installed: false,
            running: false,
            connected: false,
            pid: None,
            bridge_port: 0,
            helper_port: None,
            camera_on: false,
            vcam_running: false,
            error: None,
        }
    }
}

pub type BoxFut<T> = Pin<Box<dyn Future<Output = T> + Send>>;

pub struct BridgeCallbacks {
    pub snapshot: Arc<dyn Fn() -> Value + Send + Sync>,
    pub lut_read: Arc<dyn Fn(&str) -> Result<Option<StoredLut>, String> + Send + Sync>,
    pub lut_save: Arc<dyn Fn(String, LutPayload) -> BoxFut<Result<(), String>> + Send + Sync>,
    pub lut_remove: Arc<dyn Fn(String) -> BoxFut<Result<(), String>> + Send + Sync>,
    pub patch_livecam_settings: Arc<dyn Fn(Value) -> Result<Value, String> + Send + Sync>,
    pub vrc_import_resolve:
        Arc<dyn Fn(String, PathBuf) -> BoxFut<Option<String>> + Send + Sync>,
    pub import_paths:
        Arc<dyn Fn(Vec<String>) -> BoxFut<Result<Vec<WorkspaceEntry>, String>> + Send + Sync>,
    pub on_capture_imported: Arc<dyn Fn(Value, bool) + Send + Sync>,
    pub run_privacy_ort: Arc<dyn Fn(Vec<u8>) -> BoxFut<Result<Vec<u8>, String>> + Send + Sync>,
    pub on_helper_status: Arc<dyn Fn(LiveCamHelperStatus) + Send + Sync>,
    pub on_helper_event: Arc<dyn Fn(Value) + Send + Sync>,
    pub is_installed: Arc<dyn Fn() -> bool + Send + Sync>,
}

impl Default for BridgeCallbacks {
    fn default() -> Self {
        Self {
            snapshot: Arc::new(|| json!({ "protocolVersion": LIVECAM_PROTOCOL_VERSION })),
            lut_read: Arc::new(|_| Ok(None)),
            lut_save: Arc::new(|_, _| Box::pin(async { Err("not configured".into()) })),
            lut_remove: Arc::new(|_| Box::pin(async { Err("not configured".into()) })),
            patch_livecam_settings: Arc::new(|_| Err("not configured".into())),
            vrc_import_resolve: Arc::new(|_, _| Box::pin(async { None })),
            import_paths: Arc::new(|_| Box::pin(async { Err("not configured".into()) })),
            on_capture_imported: Arc::new(|_, _| {}),
            run_privacy_ort: Arc::new(|_| Box::pin(async { Err("not configured".into()) })),
            on_helper_status: Arc::new(|_| {}),
            on_helper_event: Arc::new(|_| {}),
            is_installed: Arc::new(|| false),
        }
    }
}

/// Sanitize and merge a LiveCam settings patch into an existing `settings` JSON value.
/// Only keys listed in `ALLOWED_LIVECAM_PATCH_KEYS` under `livecam` are applied.
pub fn merge_allowed_livecam_patch(
    existing_settings: Option<Value>,
    patch_livecam: &Value,
) -> Result<Value, String> {
    let Some(patch_obj) = patch_livecam.as_object() else {
        return Err("Expected livecam object".into());
    };
    let mut root = match existing_settings {
        Some(Value::Object(map)) => map,
        _ => serde_json::Map::new(),
    };
    let mut livecam_map = match root.remove("livecam") {
        Some(Value::Object(map)) => map,
        _ => serde_json::Map::new(),
    };
    for (k, v) in patch_obj {
        if ALLOWED_LIVECAM_PATCH_KEYS.contains(&k.as_str()) {
            livecam_map.insert(k.clone(), v.clone());
        }
    }
    root.insert("livecam".into(), Value::Object(livecam_map));
    Ok(Value::Object(root))
}

#[derive(Debug, Clone)]
pub struct HelperLaunchSpec {
    pub program: PathBuf,
    pub args: Vec<String>,
    pub working_dir: Option<PathBuf>,
}

/// Locate the LiveCam Electron Helper executable:
/// 1. Explicit test/dev override via `VRCPA_LIVECAM_HELPER_EXE` (+ optional JSON array `VRCPA_LIVECAM_HELPER_ARGS`).
/// 2. Installed GitHub Release extension under `userData/extensions/livecam/v1/`.
/// 3. Unpackaged local dev fallback (`node_modules/electron/dist/electron.exe` + `electron/livecam-helper-main.cjs`).
pub fn resolve_helper_launch(user_data: &Path) -> Option<HelperLaunchSpec> {
    if let Ok(exe) = std::env::var("VRCPA_LIVECAM_HELPER_EXE") {
        let trimmed = exe.trim();
        if !trimmed.is_empty() {
            let args = std::env::var("VRCPA_LIVECAM_HELPER_ARGS")
                .ok()
                .and_then(|raw| serde_json::from_str::<Vec<String>>(&raw).ok())
                .unwrap_or_default();
            return Some(HelperLaunchSpec {
                program: PathBuf::from(trimmed),
                args,
                working_dir: None,
            });
        }
    }

    let install_dir = livecam_install_dir(user_data);
    let receipt_path = install_dir.join("receipt.json");
    if receipt_path.is_file() {
        for rel in [
            "VRCPA-LiveCam.exe",
            "bin/VRCPA-LiveCam.exe",
            "vrcpa-livecam.exe",
        ] {
            let candidate = install_dir.join(rel);
            if candidate.is_file() {
                return Some(HelperLaunchSpec {
                    program: candidate,
                    args: Vec::new(),
                    working_dir: Some(install_dir),
                });
            }
        }
    }

    // Local development fallback (debug builds running inside the repository checkout)
    #[cfg(all(target_os = "windows", debug_assertions))]
    {
        if let Ok(cwd) = std::env::current_dir() {
            for base in [Some(cwd.as_path()), cwd.parent()] {
                let Some(repo) = base else { continue };
                let electron_exe = repo
                    .join("node_modules")
                    .join("electron")
                    .join("dist")
                    .join("electron.exe");
                let helper_entry = repo.join("electron").join("livecam-helper-main.cjs");
                if electron_exe.is_file() && helper_entry.is_file() {
                    return Some(HelperLaunchSpec {
                        program: electron_exe,
                        args: vec![helper_entry.to_string_lossy().into_owned()],
                        working_dir: Some(repo.to_path_buf()),
                    });
                }
            }
        }
    }

    None
}

fn generate_256bit_token() -> String {
    format!("{}{}", Uuid::new_v4().simple(), Uuid::new_v4().simple())
}

fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut diff = 0u8;
    for (&x, &y) in a.iter().zip(b.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

struct RunningServer {
    port: u16,
    token: String,
    shutdown_tx: watch::Sender<bool>,
}

struct HelperEndpoint {
    port: u16,
    token: String,
    pid: u32,
    #[allow(dead_code)]
    last_heartbeat: Instant,
    camera_on: bool,
    vcam_running: bool,
}

struct RunningProcess {
    generation: u64,
    pid: u32,
    _stdin: Option<ChildStdin>,
    kill_tx: Option<watch::Sender<bool>>,
    exited_rx: watch::Receiver<bool>,
}

struct BridgeInner {
    server: Option<RunningServer>,
    process: Option<RunningProcess>,
    endpoint: Option<HelperEndpoint>,
    next_generation: u64,
    register_waiters: Vec<oneshot::Sender<()>>,
    last_error: Option<String>,
    callbacks: Arc<BridgeCallbacks>,
}

/// Manages the local authenticated HTTP bridge server and the Windows LiveCam Electron Helper process.
#[derive(Clone)]
pub struct LiveCamBridge {
    user_data: PathBuf,
    http_client: reqwest::Client,
    inner: Arc<Mutex<BridgeInner>>,
    lifecycle: Arc<AsyncMutex<()>>,
}

impl LiveCamBridge {
    pub fn new(user_data: PathBuf, http_client: reqwest::Client) -> Self {
        Self {
            user_data,
            http_client,
            inner: Arc::new(Mutex::new(BridgeInner {
                server: None,
                process: None,
                endpoint: None,
                next_generation: 0,
                register_waiters: Vec::new(),
                last_error: None,
                callbacks: Arc::new(BridgeCallbacks::default()),
            })),
            lifecycle: Arc::new(AsyncMutex::new(())),
        }
    }

    pub fn set_callbacks(&self, callbacks: BridgeCallbacks) {
        let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        inner.callbacks = Arc::new(callbacks);
    }

    pub fn status(&self) -> LiveCamHelperStatus {
        let inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        self.build_status_locked(&inner)
    }

    fn build_status_locked(&self, inner: &BridgeInner) -> LiveCamHelperStatus {
        let installed = (inner.callbacks.is_installed)()
            || resolve_helper_launch(&self.user_data).is_some();
        let running = inner.process.is_some() || inner.endpoint.is_some();
        let connected = inner.endpoint.is_some();
        let pid = inner
            .endpoint
            .as_ref()
            .map(|e| e.pid)
            .or_else(|| inner.process.as_ref().map(|p| p.pid));
        LiveCamHelperStatus {
            supported: cfg!(target_os = "windows"),
            protocol_version: LIVECAM_PROTOCOL_VERSION,
            installed,
            running,
            connected,
            pid,
            bridge_port: inner.server.as_ref().map(|s| s.port).unwrap_or(0),
            helper_port: inner.endpoint.as_ref().map(|e| e.port),
            camera_on: inner.endpoint.as_ref().is_some_and(|e| e.camera_on),
            vcam_running: inner.endpoint.as_ref().is_some_and(|e| e.vcam_running),
            error: inner.last_error.clone(),
        }
    }

    fn emit_status(&self) {
        let (st, cb) = {
            let inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            (
                self.build_status_locked(&inner),
                Arc::clone(&inner.callbacks.on_helper_status),
            )
        };
        cb(st);
    }

    /// Start the ephemeral `127.0.0.1:0` authenticated bridge HTTP server if not already running.
    pub async fn ensure_server_started(&self) -> Result<(u16, String), String> {
        {
            let inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            if let Some(srv) = &inner.server {
                return Ok((srv.port, srv.token.clone()));
            }
        }

        let listener = TcpListener::bind("127.0.0.1:0")
            .await
            .map_err(|e| format!("Failed to bind LiveCam bridge: {e}"))?;
        let port = listener
            .local_addr()
            .map_err(|e| e.to_string())?
            .port();
        let token = generate_256bit_token();
        let (shutdown_tx, mut shutdown_rx) = watch::channel(false);

        {
            let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            if let Some(srv) = &inner.server {
                return Ok((srv.port, srv.token.clone()));
            }
            inner.server = Some(RunningServer {
                port,
                token: token.clone(),
                shutdown_tx,
            });
        }

        let bridge = self.clone();
        tokio::spawn(async move {
            loop {
                tokio::select! {
                    changed = shutdown_rx.changed() => {
                        if changed.is_err() || *shutdown_rx.borrow() {
                            break;
                        }
                    }
                    accepted = listener.accept() => {
                        match accepted {
                            Ok((stream, _)) => {
                                let conn_bridge = bridge.clone();
                                tokio::spawn(async move {
                                    handle_bridge_connection(conn_bridge, stream).await;
                                });
                            }
                            Err(_) => {
                                tokio::time::sleep(Duration::from_millis(25)).await;
                            }
                        }
                    }
                }
            }
        });

        Ok((port, token))
    }

    pub fn stop_server(&self) {
        let srv = {
            let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            inner.server.take()
        };
        if let Some(s) = srv {
            let _ = s.shutdown_tx.send(true);
        }
    }

    /// Launch (or focus if already open) the standalone Windows LiveCam Electron Helper window.
    pub async fn open_helper(&self) -> Result<LiveCamHelperStatus, String> {
        let _guard = self.lifecycle.lock().await;

        if !cfg!(target_os = "windows") && std::env::var_os("VRCPA_LIVECAM_HELPER_EXE").is_none() {
            return Err("LiveCam extension is only supported on Windows.".into());
        }

        // If already connected, just bring it to front.
        if self.is_connected() {
            let _ = self.focus_helper_inner().await;
            return Ok(self.status());
        }

        let spec = resolve_helper_launch(&self.user_data)
            .ok_or_else(|| "not_installed".to_string())?;
        let (bridge_port, bridge_token) = self.ensure_server_started().await?;

        let mut cmd = Command::new(&spec.program);
        cmd.args(&spec.args);
        if let Some(wd) = &spec.working_dir {
            cmd.current_dir(wd);
        }
        // Pass bridge secrets EXCLUSIVELY via environment variables (never CLI args).
        cmd.env("VRCPA_BRIDGE_PORT", bridge_port.to_string());
        cmd.env("VRCPA_BRIDGE_TOKEN", &bridge_token);
        cmd.env(
            "VRCPA_BRIDGE_PROTOCOL",
            LIVECAM_PROTOCOL_VERSION.to_string(),
        );
        cmd.env("VRCPA_PARENT_PID", std::process::id().to_string());
        cmd.env("VRCPA_USER_DATA", &self.user_data);
        cmd.env_remove("ELECTRON_RUN_AS_NODE");
        cmd.stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(Stdio::null());

        let mut child = cmd
            .spawn()
            .map_err(|e| format!("Failed to launch LiveCam helper: {e}"))?;
        let pid = child.id();
        let stdin = child.stdin.take();

        let (kill_tx, kill_rx) = watch::channel(false);
        let (exited_tx, mut exited_rx) = watch::channel(false);
        let (reg_tx, reg_rx) = oneshot::channel::<()>();

        let generation = {
            let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            inner.next_generation += 1;
            let gen = inner.next_generation;
            inner.last_error = None;
            inner.endpoint = None;
            inner.process = Some(RunningProcess {
                generation: gen,
                pid,
                _stdin: stdin,
                kill_tx: Some(kill_tx),
                exited_rx: exited_rx.clone(),
            });
            inner.register_waiters.push(reg_tx);
            gen
        };
        self.emit_status();

        // Background reaper task: guarantees the child is waited on and clears state on exit.
        let bridge_for_wait = self.clone();
        std::thread::spawn(move || {
            loop {
                if *kill_rx.borrow() {
                    let _ = child.kill();
                    let _ = child.wait();
                    break;
                }
                match child.try_wait() {
                    Ok(Some(_)) => break,
                    Ok(None) => std::thread::sleep(Duration::from_millis(50)),
                    Err(_) => break,
                }
            }
            let _ = exited_tx.send(true);
            let cleared = {
                let mut inner = bridge_for_wait
                    .inner
                    .lock()
                    .unwrap_or_else(|e| e.into_inner());
                if inner
                    .process
                    .as_ref()
                    .is_some_and(|p| p.generation == generation)
                {
                    inner.process = None;
                    inner.endpoint = None;
                    inner.register_waiters.clear();
                    true
                } else {
                    false
                }
            };
            if cleared {
                bridge_for_wait.emit_status();
            }
        });

        // Wait briefly for the helper to register over `/bridge/register` (or exit early)
        tokio::select! {
            _ = reg_rx => {}
            _ = exited_rx.changed() => {
                let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
                inner.last_error = Some("helper_exited_early".into());
            }
            _ = tokio::time::sleep(REGISTER_WAIT_TIMEOUT) => {}
        }

        Ok(self.status())
    }

    pub fn is_connected(&self) -> bool {
        self.inner
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .endpoint
            .is_some()
    }

    fn helper_endpoint(&self) -> Option<(u16, String)> {
        let inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        inner
            .endpoint
            .as_ref()
            .map(|e| (e.port, e.token.clone()))
    }

    async fn post_to_helper(
        &self,
        path: &str,
        body: &Value,
        timeout: Duration,
    ) -> Result<Value, String> {
        let Some((port, token)) = self.helper_endpoint() else {
            return Err("The Live Cam window is not open.".into());
        };
        let url = format!("http://127.0.0.1:{port}{path}");
        let resp = self
            .http_client
            .post(&url)
            .timeout(timeout)
            .header("Authorization", format!("Bearer {token}"))
            .json(body)
            .send()
            .await
            .map_err(|e| format!("LiveCam helper unreachable: {e}"))?;
        let status = resp.status();
        let parsed: Value = resp
            .json()
            .await
            .unwrap_or_else(|_| json!({ "ok": status.is_success() }));
        if !status.is_success() {
            let msg = parsed
                .get("error")
                .and_then(Value::as_str)
                .unwrap_or("LiveCam helper request failed");
            return Err(msg.to_string());
        }
        Ok(parsed)
    }

    async fn focus_helper_inner(&self) -> Result<bool, String> {
        if !self.is_connected() {
            return Ok(false);
        }
        self.post_to_helper("/helper/focus", &json!({}), Duration::from_secs(2))
            .await?;
        Ok(true)
    }

    pub async fn focus_helper(&self) -> Result<bool, String> {
        self.focus_helper_inner().await
    }

    /// Push a partial state update (`settings`, `workspace`, `luts`, `vrcImport`, `models`) to the helper.
    pub fn notify_sync_async(&self, patch: Value) {
        if !self.is_connected() {
            return;
        }
        let bridge = self.clone();
        tokio::spawn(async move {
            let _ = bridge
                .post_to_helper("/helper/sync", &patch, Duration::from_secs(3))
                .await;
        });
    }

    /// Forward an MCP `livecam_*` tool call to the running LiveCam Helper window.
    pub async fn forward_mcp_call(&self, name: String, args: Value) -> Result<Value, String> {
        if !self.is_connected() {
            return Err(
                "The Live Cam window is not open. Ask the user to open VirtualLens2 Live Cam first."
                    .into(),
            );
        }
        let resp = self
            .post_to_helper(
                "/helper/mcp-call",
                &json!({ "name": name, "args": args }),
                CALL_TIMEOUT,
            )
            .await?;
        if resp.get("ok").and_then(Value::as_bool) == Some(false) {
            let err = resp
                .get("error")
                .and_then(Value::as_str)
                .unwrap_or("LiveCam tool call failed");
            return Err(err.to_string());
        }
        Ok(resp.get("result").cloned().unwrap_or(Value::Null))
    }

    /// Gracefully shut down the LiveCam Helper (running `shutdownLivecam` to restore VL2/VCam/Spout),
    /// falling back to terminating the child process if it does not exit in time.
    pub async fn close_helper(&self) -> Result<LiveCamHelperStatus, String> {
        let _guard = self.lifecycle.lock().await;

        let endpoint = self.helper_endpoint();
        if let Some((port, token)) = endpoint {
            let url = format!("http://127.0.0.1:{port}/helper/shutdown");
            let _ = self
                .http_client
                .post(&url)
                .timeout(SHUTDOWN_HTTP_TIMEOUT)
                .header("Authorization", format!("Bearer {token}"))
                .json(&json!({}))
                .send()
                .await;
        }

        let taken = {
            let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            inner.endpoint = None;
            inner.process.take()
        };

        if let Some(mut proc_handle) = taken {
            // Drop stdin pipe immediately so helper sees EOF even if HTTP shutdown raced
            proc_handle._stdin = None;
            let already_exited = *proc_handle.exited_rx.borrow();
            if !already_exited {
                let waited = tokio::time::timeout(
                    SHUTDOWN_EXIT_TIMEOUT,
                    proc_handle.exited_rx.changed(),
                )
                .await;
                if waited.is_err() {
                    if let Some(kill_tx) = proc_handle.kill_tx.take() {
                        let _ = kill_tx.send(true);
                    }
                    let _ = tokio::time::timeout(
                        Duration::from_secs(1),
                        proc_handle.exited_rx.changed(),
                    )
                    .await;
                }
            }
        }

        self.emit_status();
        Ok(self.status())
    }

    /// Synchronous shutdown helper invoked from `WindowEvent::Destroyed`.
    pub fn shutdown_sync(&self) {
        let has_anything = {
            let inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            inner.process.is_some() || inner.endpoint.is_some() || inner.server.is_some()
        };
        if !has_anything {
            return;
        }
        let bridge = self.clone();
        let _ = tauri::async_runtime::block_on(async move {
            let _ = tokio::time::timeout(Duration::from_secs(4), bridge.close_helper()).await;
            bridge.stop_server();
        });
    }

    fn expected_token(&self) -> Option<String> {
        self.inner
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .server
            .as_ref()
            .map(|s| s.token.clone())
    }

    fn callbacks(&self) -> Arc<BridgeCallbacks> {
        Arc::clone(
            &self
                .inner
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .callbacks,
        )
    }

    fn register_endpoint(&self, port: u16, token: String, pid: u32) {
        let waiters = {
            let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            inner.endpoint = Some(HelperEndpoint {
                port,
                token,
                pid,
                last_heartbeat: Instant::now(),
                camera_on: false,
                vcam_running: false,
            });
            inner.last_error = None;
            std::mem::take(&mut inner.register_waiters)
        };
        for tx in waiters {
            let _ = tx.send(());
        }
        self.emit_status();
    }

    fn update_heartbeat(&self, camera_on: Option<bool>, vcam_running: Option<bool>) {
        let changed = {
            let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            if let Some(ep) = &mut inner.endpoint {
                ep.last_heartbeat = Instant::now();
                let mut diff = false;
                if let Some(c) = camera_on {
                    if ep.camera_on != c {
                        ep.camera_on = c;
                        diff = true;
                    }
                }
                if let Some(v) = vcam_running {
                    if ep.vcam_running != v {
                        ep.vcam_running = v;
                        diff = true;
                    }
                }
                diff
            } else {
                false
            }
        };
        if changed {
            self.emit_status();
        }
    }

    fn mark_endpoint_closing(&self) {
        let had = {
            let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            inner.endpoint.take().is_some()
        };
        if had {
            self.emit_status();
        }
    }
}

async fn write_http_bytes(
    stream: &mut TcpStream,
    status: u16,
    reason: &str,
    content_type: &str,
    extra_headers: &[(&str, &str)],
    body: &[u8],
) {
    let mut head = format!(
        "HTTP/1.1 {status} {reason}\r\nContent-Type: {content_type}\r\nCache-Control: no-store\r\nContent-Length: {}\r\nConnection: close\r\n",
        body.len()
    );
    for (k, v) in extra_headers {
        head.push_str(&format!("{k}: {v}\r\n"));
    }
    head.push_str("\r\n");
    let _ = stream.write_all(head.as_bytes()).await;
    if !body.is_empty() {
        let _ = stream.write_all(body).await;
    }
    let _ = stream.flush().await;
}

async fn write_json(stream: &mut TcpStream, status: u16, reason: &str, val: &Value) {
    let body = val.to_string();
    write_http_bytes(
        stream,
        status,
        reason,
        "application/json",
        &[],
        body.as_bytes(),
    )
    .await;
}

async fn read_chunked_body<R: AsyncBufReadExt + AsyncReadExt + Unpin>(
    reader: &mut R,
    max_body: usize,
) -> Result<Vec<u8>, u16> {
    let mut out = Vec::new();
    let mut line = String::new();
    loop {
        line.clear();
        let n = reader.read_line(&mut line).await.map_err(|_| 400u16)?;
        if n == 0 {
            return Err(400);
        }
        let size_hex = line.trim().split(';').next().unwrap_or("").trim();
        let chunk_len = usize::from_str_radix(size_hex, 16).map_err(|_| 400u16)?;
        if chunk_len == 0 {
            loop {
                line.clear();
                let m = reader.read_line(&mut line).await.map_err(|_| 400u16)?;
                if m == 0 || line == "\r\n" || line == "\n" {
                    break;
                }
            }
            return Ok(out);
        }
        if out.len().saturating_add(chunk_len) > max_body {
            return Err(413);
        }
        let old = out.len();
        out.resize(old + chunk_len, 0);
        reader
            .read_exact(&mut out[old..old + chunk_len])
            .await
            .map_err(|_| 400u16)?;
        let mut crlf = [0u8; 2];
        reader.read_exact(&mut crlf).await.map_err(|_| 400u16)?;
        if &crlf != b"\r\n" {
            return Err(400);
        }
    }
}

async fn handle_bridge_connection(bridge: LiveCamBridge, stream: TcpStream) {
    let mut reader = BufReader::new(stream);
    let mut request_line = String::new();
    let read_head = tokio::time::timeout(Duration::from_secs(10), async {
        let n = reader.read_line(&mut request_line).await.ok()?;
        if n == 0 || request_line.len() > 8192 {
            return None;
        }
        let mut headers = HashMap::<String, String>::new();
        let mut total = n;
        loop {
            let mut line = String::new();
            let m = reader.read_line(&mut line).await.ok()?;
            if m == 0 {
                return None;
            }
            total += m;
            if total > MAX_HEADER_BYTES {
                return None;
            }
            if line == "\r\n" || line == "\n" {
                break;
            }
            if let Some((k, v)) = line.split_once(':') {
                headers.insert(k.trim().to_ascii_lowercase(), v.trim().to_string());
            }
        }
        Some(headers)
    })
    .await;

    let Ok(Some(headers)) = read_head else {
        let mut stream = reader.into_inner();
        write_json(&mut stream, 400, "Bad Request", &json!({"error": "Bad request"})).await;
        return;
    };

    let mut parts = request_line.trim().split_whitespace();
    let method = parts.next().unwrap_or("");
    let target = parts.next().unwrap_or("");
    let path = target.split('?').next().unwrap_or("");

    // Loopback-only Host check + forbid browser Origin (anti-DNS-rebinding & anti-CSRF)
    let raw_host = headers.get("host").map(String::as_str).unwrap_or("");
    let host_no_port = raw_host
        .rsplit_once(':')
        .filter(|(_, port)| port.bytes().all(|b| b.is_ascii_digit()))
        .map(|(h, _)| h)
        .unwrap_or(raw_host);
    if host_no_port != "127.0.0.1" && host_no_port != "localhost" {
        let mut stream = reader.into_inner();
        write_json(
            &mut stream,
            403,
            "Forbidden",
            &json!({"error": "Forbidden host"}),
        )
        .await;
        return;
    }
    if headers.contains_key("origin") {
        let mut stream = reader.into_inner();
        write_json(
            &mut stream,
            403,
            "Forbidden",
            &json!({"error": "Browser origins are not allowed"}),
        )
        .await;
        return;
    }

    let auth_ok = bridge.expected_token().as_deref().is_some_and(|expected| {
        headers.get("authorization").is_some_and(|hdr| {
            let trimmed = hdr.trim();
            let Some(rest) = trimmed.get(..7).and_then(|p| {
                if p.eq_ignore_ascii_case("bearer ") {
                    Some(trimmed[7..].trim())
                } else {
                    None
                }
            }) else {
                return false;
            };
            constant_time_eq(rest.as_bytes(), expected.as_bytes())
        })
    });
    if !auth_ok {
        let mut stream = reader.into_inner();
        write_http_bytes(
            &mut stream,
            401,
            "Unauthorized",
            "application/json",
            &[("WWW-Authenticate", "Bearer")],
            br#"{"error":"Unauthorized"}"#,
        )
        .await;
        return;
    }

    let max_body = if path == "/bridge/ai-ort-run" {
        MAX_BINARY_BODY
    } else {
        MAX_JSON_BODY
    };

    let is_chunked = headers
        .get("transfer-encoding")
        .is_some_and(|v| v.to_ascii_lowercase().contains("chunked"));
    let body_res: Result<Vec<u8>, u16> = if is_chunked {
        read_chunked_body(&mut reader, max_body).await
    } else if let Some(cl_str) = headers.get("content-length") {
        match cl_str.parse::<usize>() {
            Ok(len) if len > max_body => Err(413),
            Ok(len) => {
                let mut buf = vec![0u8; len];
                if len > 0 && reader.read_exact(&mut buf).await.is_err() {
                    Err(400)
                } else {
                    Ok(buf)
                }
            }
            Err(_) => Err(400),
        }
    } else {
        Ok(Vec::new())
    };

    let mut stream = reader.into_inner();
    let body_bytes = match body_res {
        Ok(b) => b,
        Err(413) => {
            write_json(
                &mut stream,
                413,
                "Payload Too Large",
                &json!({"error": "Payload too large"}),
            )
            .await;
            return;
        }
        Err(_) => {
            write_json(&mut stream, 400, "Bad Request", &json!({"error": "Invalid body"})).await;
            return;
        }
    };

    let cbs = bridge.callbacks();

    match (method, path) {
        ("GET", "/bridge/snapshot") => {
            let snap = (cbs.snapshot)();
            write_json(&mut stream, 200, "OK", &snap).await;
        }
        ("GET", p) if p.starts_with("/bridge/luts/") => {
            let id = &p["/bridge/luts/".len()..];
            match (cbs.lut_read)(id) {
                Ok(Some(lut)) => {
                    let val = serde_json::to_value(lut).unwrap_or(Value::Null);
                    write_json(&mut stream, 200, "OK", &val).await;
                }
                Ok(None) => {
                    write_json(&mut stream, 404, "Not Found", &json!({"error": "LUT not found"})).await;
                }
                Err(err) => {
                    write_json(&mut stream, 400, "Bad Request", &json!({"error": err})).await;
                }
            }
        }
        ("POST", "/bridge/luts/save") => {
            #[derive(Deserialize)]
            struct SaveReq {
                id: String,
                payload: LutPayload,
            }
            match serde_json::from_slice::<SaveReq>(&body_bytes) {
                Ok(req) => match (cbs.lut_save)(req.id, req.payload).await {
                    Ok(()) => write_json(&mut stream, 200, "OK", &json!({"ok": true})).await,
                    Err(err) => {
                        write_json(&mut stream, 400, "Bad Request", &json!({"ok": false, "error": err})).await
                    }
                },
                Err(_) => {
                    write_json(&mut stream, 400, "Bad Request", &json!({"error": "Invalid JSON"})).await;
                }
            }
        }
        ("POST", "/bridge/luts/remove") => {
            #[derive(Deserialize)]
            struct RmReq {
                id: String,
            }
            match serde_json::from_slice::<RmReq>(&body_bytes) {
                Ok(req) => match (cbs.lut_remove)(req.id).await {
                    Ok(()) => write_json(&mut stream, 200, "OK", &json!({"ok": true})).await,
                    Err(err) => {
                        write_json(&mut stream, 400, "Bad Request", &json!({"ok": false, "error": err})).await
                    }
                },
                Err(_) => {
                    write_json(&mut stream, 400, "Bad Request", &json!({"error": "Invalid JSON"})).await;
                }
            }
        }
        ("POST", "/bridge/settings-patch") => {
            let Ok(val) = serde_json::from_slice::<Value>(&body_bytes) else {
                write_json(&mut stream, 400, "Bad Request", &json!({"error": "Invalid JSON"})).await;
                return;
            };
            let livecam_patch = val.get("livecam").unwrap_or(&val);
            match (cbs.patch_livecam_settings)(livecam_patch.clone()) {
                Ok(settings) => {
                    write_json(
                        &mut stream,
                        200,
                        "OK",
                        &json!({"ok": true, "settings": settings}),
                    )
                    .await;
                }
                Err(err) => {
                    write_json(
                        &mut stream,
                        400,
                        "Bad Request",
                        &json!({"ok": false, "error": err}),
                    )
                    .await;
                }
            }
        }
        ("POST", "/bridge/vrc-import-resolve") => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct ResolveReq {
                workspace: String,
                file_path: String,
            }
            let Ok(req) = serde_json::from_slice::<ResolveReq>(&body_bytes) else {
                write_json(&mut stream, 400, "Bad Request", &json!({"error": "Invalid JSON"})).await;
                return;
            };
            let rel = (cbs.vrc_import_resolve)(req.workspace, PathBuf::from(req.file_path)).await;
            write_json(&mut stream, 200, "OK", &json!({"ok": true, "rel": rel})).await;
        }
        ("POST", "/bridge/import-paths") => {
            #[derive(Deserialize)]
            struct ImportReq {
                paths: Vec<String>,
            }
            let Ok(req) = serde_json::from_slice::<ImportReq>(&body_bytes) else {
                write_json(&mut stream, 400, "Bad Request", &json!({"error": "Invalid JSON"})).await;
                return;
            };
            match (cbs.import_paths)(req.paths).await {
                Ok(entries) => {
                    write_json(
                        &mut stream,
                        200,
                        "OK",
                        &json!({"ok": true, "entries": entries}),
                    )
                    .await;
                }
                Err(err) => {
                    write_json(
                        &mut stream,
                        400,
                        "Bad Request",
                        &json!({"ok": false, "error": err}),
                    )
                    .await;
                }
            }
        }
        ("POST", "/bridge/capture-imported") => {
            let Ok(mut val) = serde_json::from_slice::<Value>(&body_bytes) else {
                write_json(&mut stream, 400, "Bad Request", &json!({"error": "Invalid JSON"})).await;
                return;
            };
            let auto_edit = val
                .get("autoEdit")
                .and_then(Value::as_bool)
                .unwrap_or(false);

            // Support two modes:
            // (a) Helper already imported via `/bridge/import-paths` and passes `{ rel, entry, liveParams, guide, size, autoEdit }`
            // (b) Direct `{ filePath, liveParams, guide, size, autoEdit }` where Tauri imports first
            if val.get("entry").is_none() {
                if let Some(fp) = val.get("filePath").and_then(Value::as_str) {
                    match (cbs.import_paths)(vec![fp.to_string()]).await {
                        Ok(entries) if !entries.is_empty() => {
                            let first = entries.into_iter().next().unwrap();
                            if let Some(obj) = val.as_object_mut() {
                                obj.insert("rel".into(), json!(first.rel));
                                obj.insert(
                                    "entry".into(),
                                    serde_json::to_value(&first).unwrap_or(Value::Null),
                                );
                            }
                        }
                        Ok(_) => {
                            write_json(
                                &mut stream,
                                400,
                                "Bad Request",
                                &json!({"ok": false, "error": "importFailed"}),
                            )
                            .await;
                            return;
                        }
                        Err(err) => {
                            write_json(
                                &mut stream,
                                400,
                                "Bad Request",
                                &json!({"ok": false, "error": err}),
                            )
                            .await;
                            return;
                        }
                    }
                }
            }

            (cbs.on_capture_imported)(val.clone(), auto_edit);
            write_json(
                &mut stream,
                200,
                "OK",
                &json!({
                    "ok": true,
                    "rel": val.get("rel").cloned().unwrap_or(Value::Null),
                    "entry": val.get("entry").cloned().unwrap_or(Value::Null)
                }),
            )
            .await;
        }
        ("POST", "/bridge/ai-ort-run") => match (cbs.run_privacy_ort)(body_bytes).await {
            Ok(framed) => {
                write_http_bytes(
                    &mut stream,
                    200,
                    "OK",
                    "application/octet-stream",
                    &[],
                    &framed,
                )
                .await;
            }
            Err(err) => {
                write_json(
                    &mut stream,
                    400,
                    "Bad Request",
                    &json!({"ok": false, "error": err}),
                )
                .await;
            }
        },
        ("POST", "/bridge/register") => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct RegReq {
                port: u16,
                token: String,
                pid: u32,
                protocol_version: u32,
            }
            let Ok(req) = serde_json::from_slice::<RegReq>(&body_bytes) else {
                write_json(&mut stream, 400, "Bad Request", &json!({"error": "Invalid JSON"})).await;
                return;
            };
            if req.protocol_version != LIVECAM_PROTOCOL_VERSION {
                write_json(
                    &mut stream,
                    409,
                    "Conflict",
                    &json!({
                        "ok": false,
                        "error": format!(
                            "Protocol mismatch: expected {}, got {}",
                            LIVECAM_PROTOCOL_VERSION, req.protocol_version
                        )
                    }),
                )
                .await;
                return;
            }
            if req.port == 0 || req.token.len() < 16 {
                write_json(
                    &mut stream,
                    400,
                    "Bad Request",
                    &json!({"ok": false, "error": "Invalid helper endpoint registration"}),
                )
                .await;
                return;
            }
            bridge.register_endpoint(req.port, req.token, req.pid);
            write_json(
                &mut stream,
                200,
                "OK",
                &json!({"ok": true, "protocolVersion": LIVECAM_PROTOCOL_VERSION}),
            )
            .await;
        }
        ("POST", "/bridge/heartbeat") => {
            let val = serde_json::from_slice::<Value>(&body_bytes).unwrap_or(Value::Null);
            let camera_on = val.get("cameraOn").and_then(Value::as_bool);
            let vcam_running = val.get("vcamRunning").and_then(Value::as_bool);
            bridge.update_heartbeat(camera_on, vcam_running);
            write_json(&mut stream, 200, "OK", &json!({"ok": true})).await;
        }
        ("POST", "/bridge/event") => {
            let Ok(val) = serde_json::from_slice::<Value>(&body_bytes) else {
                write_json(&mut stream, 400, "Bad Request", &json!({"error": "Invalid JSON"})).await;
                return;
            };
            let ev_type = val.get("type").and_then(Value::as_str).unwrap_or("");
            if ev_type == "closing" {
                bridge.mark_endpoint_closing();
            } else if matches!(ev_type, "openSettings" | "openManual" | "status") {
                (cbs.on_helper_event)(val);
            }
            write_json(&mut stream, 200, "OK", &json!({"ok": true})).await;
        }
        _ => {
            write_json(&mut stream, 404, "Not Found", &json!({"error": "Not found"})).await;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::workspace::import_paths_sync;
    use crate::config::AppConfig;
    use crate::gallery::canonical_clean;
    use crate::luts::LutStore;
    use std::fs;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};

    #[test]
    fn settings_patch_whitelists_livecam_keys_only() {
        let initial = json!({
            "theme": "dark",
            "mcp": { "enabled": false, "livecam": false },
            "livecam": { "enabled": true, "autoEdit": true, "moveSpeed": 1.0 }
        });
        let patch = json!({
            "enabled": false,
            "autoEdit": false,
            "moveSpeed": 2.5,
            "guide": { "style": "phi" },
            "mcp": { "enabled": true }
        });
        let merged = merge_allowed_livecam_patch(Some(initial), &patch).unwrap();
        // Forbidden overrides ignored
        assert_eq!(merged["livecam"]["enabled"], true);
        assert_eq!(merged["mcp"]["enabled"], false);
        assert!(merged["livecam"].get("mcp").is_none());
        // Allowed fields merged
        assert_eq!(merged["livecam"]["autoEdit"], false);
        assert_eq!(merged["livecam"]["moveSpeed"], 2.5);
        assert_eq!(merged["livecam"]["guide"]["style"], "phi");
        assert_eq!(merged["theme"], "dark");
    }

    #[tokio::test]
    async fn enforces_auth_single_writer_capture_import_and_mcp_proxy() {
        let tmp = std::env::temp_dir().join(format!("vrcpa-lc-bridge-test-{}", Uuid::new_v4()));
        let ws = tmp.join("workspace");
        let album = tmp.join("album");
        let ud = tmp.join("userdata");
        fs::create_dir_all(&ws).unwrap();
        fs::create_dir_all(&album).unwrap();
        fs::create_dir_all(&ud).unwrap();
        let ws_real = canonical_clean(&ws).unwrap();

        let sample_png = album.join("VRChat_2026-12-31_12-00-00.png");
        fs::write(
            &sample_png,
            b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x04\x00\x00\x00\x04\x08\x02\x00\x00\x00\x26\x93\x09\x29",
        )
        .unwrap();

        let cfg = Arc::new(Mutex::new(AppConfig::load(&ud)));
        {
            let mut c = cfg.lock().unwrap();
            c.settings = Some(json!({
                "theme": "dark",
                "livecam": { "enabled": true, "autoEdit": true, "moveSpeed": 1.0 },
                "mcp": { "enabled": true, "livecam": true }
            }));
            c.save(&ud).unwrap();
        }
        let luts = Arc::new(LutStore::new(&ud));
        let captured_events = Arc::new(Mutex::new(Vec::<(Value, bool)>::new()));

        let client = reqwest::Client::builder().no_proxy().build().unwrap();
        let bridge = LiveCamBridge::new(ud.clone(), client.clone());

        let cfg_s = Arc::clone(&cfg);
        let ws_s = ws.clone();
        let luts_s = Arc::clone(&luts);
        let cfg_p = Arc::clone(&cfg);
        let ud_p = ud.clone();
        let ws_i = ws.clone();
        let ws_r = ws_real.clone();
        let cap_c = Arc::clone(&captured_events);

        bridge.set_callbacks(BridgeCallbacks {
            snapshot: Arc::new(move || {
                let c = cfg_s.lock().unwrap();
                json!({
                    "protocolVersion": LIVECAM_PROTOCOL_VERSION,
                    "workspace": ws_s.to_string_lossy(),
                    "settings": c.settings,
                    "luts": luts_s.list().unwrap_or_default(),
                })
            }),
            patch_livecam_settings: Arc::new(move |patch| {
                let mut c = cfg_p.lock().unwrap();
                let next = merge_allowed_livecam_patch(c.settings.clone(), &patch)?;
                c.settings = Some(next.clone());
                c.save(&ud_p)?;
                Ok(next)
            }),
            import_paths: Arc::new(move |paths| {
                let root = ws_i.clone();
                let real = ws_r.clone();
                Box::pin(async move {
                    let (res, _) = import_paths_sync(&root, &real, &paths);
                    Ok(res.entries)
                })
            }),
            on_capture_imported: Arc::new(move |ev, auto_edit| {
                cap_c.lock().unwrap().push((ev, auto_edit));
            }),
            ..BridgeCallbacks::default()
        });

        let (port, token) = bridge.ensure_server_started().await.unwrap();
        let base = format!("http://127.0.0.1:{port}");

        // 1. Security checks: missing auth (401), browser Origin (403)
        let r_unauth = client.get(format!("{base}/bridge/snapshot")).send().await.unwrap();
        assert_eq!(r_unauth.status().as_u16(), 401);

        let r_origin = client
            .get(format!("{base}/bridge/snapshot"))
            .header("Authorization", format!("Bearer {token}"))
            .header("Origin", "https://evil.example")
            .send()
            .await
            .unwrap();
        assert_eq!(r_origin.status().as_u16(), 403);

        // 2. Authorized snapshot read
        let snap: Value = client
            .get(format!("{base}/bridge/snapshot"))
            .header("Authorization", format!("Bearer {token}"))
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap();
        assert_eq!(snap["protocolVersion"], LIVECAM_PROTOCOL_VERSION);
        assert_eq!(snap["settings"]["livecam"]["autoEdit"], true);

        // 3. Single-writer settings-patch (updates autoEdit, blocks enabled override)
        let patch_resp: Value = client
            .post(format!("{base}/bridge/settings-patch"))
            .header("Authorization", format!("Bearer {token}"))
            .json(&json!({ "livecam": { "autoEdit": false, "enabled": false, "moveSpeed": 3.0 } }))
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap();
        assert_eq!(patch_resp["ok"], true);
        assert_eq!(patch_resp["settings"]["livecam"]["autoEdit"], false);
        assert_eq!(patch_resp["settings"]["livecam"]["enabled"], true);
        assert_eq!(patch_resp["settings"]["livecam"]["moveSpeed"], 3.0);
        // Verify persisted on disk by Tauri single-writer
        let reloaded = AppConfig::load(&ud);
        assert_eq!(
            reloaded.settings.as_ref().unwrap()["livecam"]["moveSpeed"],
            3.0
        );

        // 4. Direct capture-imported imports file into workspace and emits event
        let cap_resp: Value = client
            .post(format!("{base}/bridge/capture-imported"))
            .header("Authorization", format!("Bearer {token}"))
            .json(&json!({
                "filePath": sample_png.to_string_lossy(),
                "liveParams": { "exposure": 1.25 },
                "autoEdit": true
            }))
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap();
        assert_eq!(cap_resp["ok"], true);
        assert_eq!(cap_resp["rel"], "VRChat_2026-12-31_12-00-00.png");
        assert!(ws.join("VRChat_2026-12-31_12-00-00.png").is_file());
        {
            let evs = captured_events.lock().unwrap();
            assert_eq!(evs.len(), 1);
            assert_eq!(evs[0].1, true);
            assert_eq!(evs[0].0["liveParams"]["exposure"], 1.25);
        }

        // 5. MCP forwarding fails cleanly when helper not registered
        let err_closed = bridge
            .forward_mcp_call("livecam_get_state".into(), json!({}))
            .await
            .unwrap_err();
        assert!(err_closed.contains("not open"));

        // 6. Protocol mismatch rejected on /bridge/register (409)
        let bad_reg = client
            .post(format!("{base}/bridge/register"))
            .header("Authorization", format!("Bearer {token}"))
            .json(&json!({ "port": 12345, "token": "helper-secret-token-123456", "pid": 999, "protocolVersion": 999 }))
            .send()
            .await
            .unwrap();
        assert_eq!(bad_reg.status().as_u16(), 409);

        // 7. Start mock helper HTTP endpoint, register it, test MCP forwarding & shutdown
        let mock_listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let mock_port = mock_listener.local_addr().unwrap().port();
        let mock_token = "mock-helper-secret-token-0123456789";
        let shutdown_hit = Arc::new(Mutex::new(false));
        let shutdown_c = Arc::clone(&shutdown_hit);

        let mock_srv = tokio::spawn(async move {
            for _ in 0..2 {
                let (mut sock, _) = mock_listener.accept().await.unwrap();
                let mut buf = vec![0u8; 8192];
                let n = sock.read(&mut buf).await.unwrap();
                let req = String::from_utf8_lossy(&buf[..n]).into_owned();
                assert!(req.contains(&format!("Bearer {mock_token}")));
                let resp_body = if req.starts_with("POST /helper/mcp-call ") {
                    json!({
                        "ok": true,
                        "result": { "content": [{ "type": "text", "text": "{\"camera\":\"on\"}" }] }
                    })
                    .to_string()
                } else {
                    *shutdown_c.lock().unwrap() = true;
                    json!({ "ok": true }).to_string()
                };
                let head = format!(
                    "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                    resp_body.len()
                );
                sock.write_all(head.as_bytes()).await.unwrap();
                sock.write_all(resp_body.as_bytes()).await.unwrap();
            }
        });

        let ok_reg = client
            .post(format!("{base}/bridge/register"))
            .header("Authorization", format!("Bearer {token}"))
            .json(&json!({
                "port": mock_port,
                "token": mock_token,
                "pid": 4242,
                "protocolVersion": LIVECAM_PROTOCOL_VERSION
            }))
            .send()
            .await
            .unwrap();
        assert_eq!(ok_reg.status().as_u16(), 200);
        assert!(bridge.is_connected());

        // Heartbeat updates cameraOn/vcamRunning status
        let hb = client
            .post(format!("{base}/bridge/heartbeat"))
            .header("Authorization", format!("Bearer {token}"))
            .json(&json!({ "cameraOn": true, "vcamRunning": true }))
            .send()
            .await
            .unwrap();
        assert_eq!(hb.status().as_u16(), 200);
        let st = bridge.status();
        assert!(st.camera_on);
        assert!(st.vcam_running);

        // Forward MCP call to mock helper
        let mcp_res = bridge
            .forward_mcp_call("livecam_get_state".into(), json!({}))
            .await
            .unwrap();
        assert_eq!(mcp_res["content"][0]["text"], "{\"camera\":\"on\"}");

        // Graceful close triggers `/helper/shutdown` and clears connected state
        let after = bridge.close_helper().await.unwrap();
        mock_srv.await.unwrap();
        assert!(*shutdown_hit.lock().unwrap());
        assert!(!after.connected);

        bridge.stop_server();
        let _ = fs::remove_dir_all(&tmp);
    }
}
