use crate::optional_models::resolve_installed_file;
use crate::path_boundary::resolve_workspace_path;
use ort::{
    ep,
    session::{builder::GraphOptimizationLevel, Session},
    value::Tensor,
};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, ChildStdout, Command, Stdio};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

/// Allowlisted ONNX model filenames matching `src/ai/ortWorkerCore.ts`.
pub const ALLOWED_MODELS: &[(&str, &str)] = &[
    ("subject", "rmbg-1.4-fp32.onnx"),
    ("scene-lite", "pp-mobileseg-base.onnx"),
    ("scene-hq", "upernet-convnext-tiny.onnx"),
    ("faceparse-ep", "easyportrait-bisenetv2.onnx"),
    ("censor", "anime-censor-v1.0s.onnx"),
    ("rating", "anime-rating-mnv3.onnx"),
];

pub const NORMAL_AI_IDLE_MS: u64 = 60_000;
pub const LOW_MEMORY_AI_IDLE_MS: u64 = 15_000;

const MAX_HEADER_BYTES: usize = 64 * 1024;
const MAX_TENSOR_BYTES: usize = 256 * 1024 * 1024;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum OrtSlotKind {
    Gpu,
    Cpu,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct OrtPolicy {
    pub idle_timeout: Duration,
    pub force_single_thread: bool,
    pub ai_gpu_enabled: bool,
}

impl Default for OrtPolicy {
    fn default() -> Self {
        Self::from_settings(false, true)
    }
}

impl OrtPolicy {
    pub fn from_settings(low_memory: bool, ai_gpu_enabled: bool) -> Self {
        Self {
            idle_timeout: Duration::from_millis(if low_memory {
                LOW_MEMORY_AI_IDLE_MS
            } else {
                NORMAL_AI_IDLE_MS
            }),
            force_single_thread: low_memory,
            ai_gpu_enabled,
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OrtManagerStats {
    pub gpu_pid: Option<u32>,
    pub cpu_pid: Option<u32>,
    pub cpu_threads: Option<usize>,
    pub idle_timeout_ms: u64,
    pub force_single_thread: bool,
    pub ai_gpu_enabled: bool,
}

/// Compute CPU intra-op thread count matching `src/ai/ortWorkerCore.ts`:
/// `min(6, max(1, cores - 2))` when multi-threading enabled, else `1`.
pub fn compute_cpu_threads(requested_threads: bool, force_single_thread: bool) -> usize {
    if !requested_threads || force_single_thread {
        return 1;
    }
    let cores = std::thread::available_parallelism()
        .map(|n| n.get())
        .unwrap_or(4);
    cores.saturating_sub(2).clamp(1, 6)
}

pub fn model_forces_cpu(model_id: &str) -> bool {
    matches!(model_id, "censor" | "rating")
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(tag = "cmd", rename_all = "snake_case")]
pub enum WorkerRequest {
    Ping,
    Run {
        model_path: String,
        dims: Vec<i64>,
        prefer_gpu: bool,
        threads: usize,
    },
    Exit,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct WorkerResponse {
    pub ok: bool,
    #[serde(default)]
    pub dims: Vec<i64>,
    #[serde(default)]
    pub load_ms: f64,
    #[serde(default)]
    pub run_ms: f64,
    #[serde(default)]
    pub ep: String,
    #[serde(default)]
    pub worker_pid: u32,
    #[serde(default)]
    pub error: Option<String>,
}

/// Write binary frame: `[u32 header_len][header_json][u64 payload_len][payload]`.
pub fn write_frame<W: Write, H: Serialize>(
    writer: &mut W,
    header: &H,
    payload: &[u8],
) -> io::Result<()> {
    let header_bytes = serde_json::to_vec(header)
        .map_err(|e| io::Error::new(io::ErrorKind::InvalidData, e))?;
    if header_bytes.len() > MAX_HEADER_BYTES {
        return Err(io::Error::new(io::ErrorKind::InvalidData, "header too large"));
    }
    if payload.len() > MAX_TENSOR_BYTES {
        return Err(io::Error::new(io::ErrorKind::InvalidData, "payload too large"));
    }
    writer.write_all(&(header_bytes.len() as u32).to_le_bytes())?;
    writer.write_all(&header_bytes)?;
    writer.write_all(&(payload.len() as u64).to_le_bytes())?;
    writer.write_all(payload)?;
    writer.flush()
}

/// Read binary frame; returns `Ok(None)` on clean EOF at frame boundary.
pub fn read_frame<R: Read, H: for<'de> Deserialize<'de>>(
    reader: &mut R,
) -> io::Result<Option<(H, Vec<u8>)>> {
    let mut len_buf = [0u8; 4];
    match reader.read_exact(&mut len_buf) {
        Ok(()) => {}
        Err(err) if err.kind() == io::ErrorKind::UnexpectedEof => return Ok(None),
        Err(err) => return Err(err),
    }
    let header_len = u32::from_le_bytes(len_buf) as usize;
    if header_len == 0 || header_len > MAX_HEADER_BYTES {
        return Err(io::Error::new(io::ErrorKind::InvalidData, "invalid header length"));
    }
    let mut header_buf = vec![0u8; header_len];
    reader.read_exact(&mut header_buf)?;
    let header: H = serde_json::from_slice(&header_buf)
        .map_err(|e| io::Error::new(io::ErrorKind::InvalidData, e))?;

    let mut payload_len_buf = [0u8; 8];
    reader.read_exact(&mut payload_len_buf)?;
    let payload_len = u64::from_le_bytes(payload_len_buf) as usize;
    if payload_len > MAX_TENSOR_BYTES {
        return Err(io::Error::new(io::ErrorKind::InvalidData, "invalid payload length"));
    }
    let mut payload = vec![0u8; payload_len];
    if payload_len > 0 {
        reader.read_exact(&mut payload)?;
    }
    Ok(Some((header, payload)))
}

fn bytes_to_f32_vec(bytes: &[u8], dims: &[i64]) -> Result<Vec<f32>, String> {
    if dims.is_empty() || dims.iter().any(|&d| d <= 0) {
        return Err("invalid tensor dimensions".into());
    }
    let mut elements: usize = 1;
    for &d in dims {
        elements = elements
            .checked_mul(d as usize)
            .ok_or_else(|| "tensor dimension overflow".to_string())?;
    }
    let expected_bytes = elements
        .checked_mul(4)
        .ok_or_else(|| "tensor byte size overflow".to_string())?;
    if bytes.len() != expected_bytes {
        return Err(format!(
            "tensor byte length mismatch: expected {expected_bytes}, got {}",
            bytes.len()
        ));
    }
    let mut out = Vec::with_capacity(elements);
    for chunk in bytes.chunks_exact(4) {
        out.push(f32::from_le_bytes([chunk[0], chunk[1], chunk[2], chunk[3]]));
    }
    Ok(out)
}

fn f32_slice_to_bytes(slice: &[f32]) -> Vec<u8> {
    let mut out = Vec::with_capacity(slice.len() * 4);
    for &v in slice {
        out.extend_from_slice(&v.to_le_bytes());
    }
    out
}

fn build_session(
    env: &ort::environment::Environment,
    model_path: &Path,
    prefer_gpu: bool,
    threads: usize,
) -> Result<(Session, String), String> {
    let mut builder = Session::builder(env)
        .map_err(|e| format!("session builder failed: {e}"))?
        .with_optimization_level(GraphOptimizationLevel::Level3)
        .map_err(|e| format!("opt level failed: {e}"))?;

    if prefer_gpu {
        #[cfg(target_os = "windows")]
        {
            let dml = ep::DirectML::default()
                .with_performance_preference(ep::directml::PerformancePreference::HighPerformance)
                .build()
                .error_on_failure();
            builder = builder
                .with_memory_pattern(false)
                .map_err(|e| format!("disable memory pattern failed: {e}"))?
                .with_parallel_execution(false)
                .map_err(|e| format!("disable parallel execution failed: {e}"))?
                .with_execution_providers([dml])
                .map_err(|e| format!("DirectML EP registration failed: {e}"))?;
            let session = builder
                .commit_from_file(model_path)
                .map_err(|e| format!("DirectML model load failed: {e}"))?;
            return Ok((session, "directml".into()));
        }
        #[cfg(target_os = "macos")]
        {
            let coreml = ep::CoreML::default().build().error_on_failure();
            builder = builder
                .with_execution_providers([coreml])
                .map_err(|e| format!("CoreML EP registration failed: {e}"))?;
            let session = builder
                .commit_from_file(model_path)
                .map_err(|e| format!("CoreML model load failed: {e}"))?;
            return Ok((session, "coreml".into()));
        }
    }

    let safe_threads = threads.clamp(1, 8);
    let session = builder
        .with_intra_threads(safe_threads)
        .map_err(|e| format!("intra threads failed: {e}"))?
        .commit_from_file(model_path)
        .map_err(|e| format!("CPU model load failed: {e}"))?;
    Ok((session, "cpu".into()))
}

/// Entrypoint for short-lived `VRCPA --ort-worker` child process.
/// Never initializes Tauri/WebView; exits cleanly on `Exit` command or stdin EOF.
pub fn run_stdio_worker() -> Result<(), String> {
    let env = ort::init()
        .with_name("vrcpa-ort-worker")
        .build()
        .map_err(|e| format!("ort::init failed: {e}"))?;
    let pid = std::process::id();

    let mut stdin = io::stdin().lock();
    let mut stdout = io::stdout().lock();
    let mut sessions: HashMap<(String, bool, usize), (Session, String)> = HashMap::new();

    while let Some((req, payload)) =
        read_frame::<_, WorkerRequest>(&mut stdin).map_err(|e| format!("read_frame failed: {e}"))?
    {
        match req {
            WorkerRequest::Ping => {
                let resp = WorkerResponse {
                    ok: true,
                    dims: Vec::new(),
                    load_ms: 0.0,
                    run_ms: 0.0,
                    ep: "ready".into(),
                    worker_pid: pid,
                    error: None,
                };
                write_frame(&mut stdout, &resp, &[]).map_err(|e| e.to_string())?;
            }
            WorkerRequest::Exit => {
                sessions.clear();
                let resp = WorkerResponse {
                    ok: true,
                    dims: Vec::new(),
                    load_ms: 0.0,
                    run_ms: 0.0,
                    ep: "exiting".into(),
                    worker_pid: pid,
                    error: None,
                };
                let _ = write_frame(&mut stdout, &resp, &[]);
                break;
            }
            WorkerRequest::Run {
                model_path,
                dims,
                prefer_gpu,
                threads,
            } => {
                let key = (model_path.clone(), prefer_gpu, threads);
                let mut load_ms = 0.0;
                if !sessions.contains_key(&key) {
                    let t0 = Instant::now();
                    match build_session(&env, Path::new(&model_path), prefer_gpu, threads) {
                        Ok(built) => {
                            load_ms = t0.elapsed().as_secs_f64() * 1000.0;
                            sessions.insert(key.clone(), built);
                        }
                        Err(err) => {
                            let resp = WorkerResponse {
                                ok: false,
                                dims: Vec::new(),
                                load_ms: t0.elapsed().as_secs_f64() * 1000.0,
                                run_ms: 0.0,
                                ep: String::new(),
                                worker_pid: pid,
                                error: Some(err),
                            };
                            write_frame(&mut stdout, &resp, &[]).map_err(|e| e.to_string())?;
                            continue;
                        }
                    }
                }

                let run_result: Result<(Vec<i64>, Vec<u8>, f64, String), String> = (|| {
                    let input_f32 = bytes_to_f32_vec(&payload, &dims)?;
                    let shape: Vec<usize> = dims.iter().map(|&d| d as usize).collect();
                    let tensor = Tensor::<f32>::from_array((shape, input_f32))
                        .map_err(|e| format!("tensor creation failed: {e}"))?;
                    let (session, ep_name) = sessions
                        .get_mut(&key)
                        .ok_or_else(|| "session disappeared".to_string())?;
                    let t1 = Instant::now();
                    let outputs = session
                        .run(ort::inputs![tensor])
                        .map_err(|e| format!("session.run failed: {e}"))?;
                    let (out_shape, out_slice) = outputs[0]
                        .try_extract_tensor::<f32>()
                        .map_err(|e| format!("extract f32 output failed: {e}"))?;
                    let out_dims: Vec<i64> = out_shape.iter().copied().collect();
                    let out_bytes = f32_slice_to_bytes(out_slice);
                    let run_ms = t1.elapsed().as_secs_f64() * 1000.0;
                    Ok((out_dims, out_bytes, run_ms, ep_name.clone()))
                })();

                match run_result {
                    Ok((out_dims, out_bytes, run_ms, ep_name)) => {
                        let resp = WorkerResponse {
                            ok: true,
                            dims: out_dims,
                            load_ms,
                            run_ms,
                            ep: ep_name,
                            worker_pid: pid,
                            error: None,
                        };
                        write_frame(&mut stdout, &resp, &out_bytes).map_err(|e| e.to_string())?;
                    }
                    Err(err) => {
                        sessions.remove(&key);
                        let resp = WorkerResponse {
                            ok: false,
                            dims: Vec::new(),
                            load_ms,
                            run_ms: 0.0,
                            ep: String::new(),
                            worker_pid: pid,
                            error: Some(err),
                        };
                        write_frame(&mut stdout, &resp, &[]).map_err(|e| e.to_string())?;
                    }
                }
            }
        }
    }

    Ok(())
}

struct WorkerChild {
    child: Child,
    stdin: ChildStdin,
    stdout: ChildStdout,
}

impl WorkerChild {
    fn spawn(exe_override: Option<&Path>) -> Result<Self, String> {
        let exe = match exe_override {
            Some(p) => p.to_path_buf(),
            None => std::env::current_exe().map_err(|e| format!("current_exe failed: {e}"))?,
        };
        let mut cmd = Command::new(exe);
        cmd.arg("--ort-worker")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::inherit());
        #[cfg(target_os = "windows")]
        {
            use std::os::windows::process::CommandExt;
            const CREATE_NO_WINDOW: u32 = 0x0800_0000;
            cmd.creation_flags(CREATE_NO_WINDOW);
        }
        let mut child = cmd
            .spawn()
            .map_err(|e| format!("worker-crash: spawn --ort-worker failed: {e}"))?;
        let stdin = child.stdin.take().ok_or("worker-crash: missing worker stdin")?;
        let stdout = child.stdout.take().ok_or("worker-crash: missing worker stdout")?;
        Ok(Self {
            child,
            stdin,
            stdout,
        })
    }

    fn pid(&self) -> u32 {
        self.child.id()
    }

    fn call(
        &mut self,
        req: &WorkerRequest,
        payload: &[u8],
    ) -> Result<(WorkerResponse, Vec<u8>), String> {
        write_frame(&mut self.stdin, req, payload)
            .map_err(|e| format!("worker-crash: worker write failed: {e}"))?;
        match read_frame::<_, WorkerResponse>(&mut self.stdout) {
            Ok(Some(res)) => Ok(res),
            Ok(None) => Err("worker-crash: worker closed stdout unexpectedly".into()),
            Err(e) => Err(format!("worker-crash: worker read failed: {e}")),
        }
    }

    fn stop(mut self) {
        let _ = write_frame(&mut self.stdin, &WorkerRequest::Exit, &[]);
        drop(self.stdin);
        let deadline = Instant::now() + Duration::from_secs(2);
        loop {
            match self.child.try_wait() {
                Ok(Some(_)) => return,
                Ok(None) if Instant::now() < deadline => {
                    std::thread::sleep(Duration::from_millis(20));
                }
                _ => {
                    let _ = self.child.kill();
                    let _ = self.child.wait();
                    return;
                }
            }
        }
    }
}

#[derive(Default)]
struct SlotInner {
    child: Option<WorkerChild>,
    threads: Option<usize>,
    in_flight: bool,
    idle_gen: u64,
}

struct OrtSlot {
    kind: OrtSlotKind,
    run_gate: tokio::sync::Mutex<()>,
    inner: Mutex<SlotInner>,
}

impl OrtSlot {
    fn new(kind: OrtSlotKind) -> Self {
        Self {
            kind,
            run_gate: tokio::sync::Mutex::new(()),
            inner: Mutex::new(SlotInner::default()),
        }
    }

    fn shutdown(&self) -> bool {
        let taken = {
            let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            inner.idle_gen += 1;
            inner.threads = None;
            inner.child.take()
        };
        if let Some(child) = taken {
            child.stop();
            true
        } else {
            false
        }
    }

    fn shutdown_if_idle(&self) -> bool {
        let taken = {
            let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            if inner.in_flight {
                return false;
            }
            inner.idle_gen += 1;
            inner.threads = None;
            inner.child.take()
        };
        if let Some(child) = taken {
            child.stop();
            true
        } else {
            false
        }
    }

    fn schedule_idle_reap(self: &Arc<Self>, delay: Duration) {
        if delay.is_zero() {
            let slot = Arc::clone(self);
            std::thread::spawn(move || {
                slot.shutdown_if_idle();
            });
            return;
        }
        let gen = {
            let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            inner.idle_gen += 1;
            inner.idle_gen
        };
        let slot = Arc::clone(self);
        if let Ok(handle) = tokio::runtime::Handle::try_current() {
            handle.spawn(async move {
                tokio::time::sleep(delay).await;
                let should_stop = {
                    let inner = slot.inner.lock().unwrap_or_else(|e| e.into_inner());
                    !inner.in_flight && inner.idle_gen == gen && inner.child.is_some()
                };
                if should_stop {
                    let slot_for_stop = Arc::clone(&slot);
                    let _ = tokio::task::spawn_blocking(move || {
                        let taken = {
                            let mut inner =
                                slot_for_stop.inner.lock().unwrap_or_else(|e| e.into_inner());
                            if !inner.in_flight && inner.idle_gen == gen {
                                inner.threads = None;
                                inner.child.take()
                            } else {
                                None
                            }
                        };
                        if let Some(child) = taken {
                            child.stop();
                        }
                    })
                    .await;
                }
            });
        }
    }

    fn run_blocking_inner(
        &self,
        exe_override: Option<&Path>,
        model_path: &Path,
        dims: Vec<i64>,
        input_bytes: &[u8],
        threads: usize,
    ) -> Result<(WorkerResponse, Vec<u8>), String> {
        struct InFlightGuard<'a>(&'a Mutex<SlotInner>);
        impl Drop for InFlightGuard<'_> {
            fn drop(&mut self) {
                let mut inner = self.0.lock().unwrap_or_else(|e| e.into_inner());
                inner.in_flight = false;
            }
        }

        let prefer_gpu = self.kind == OrtSlotKind::Gpu;
        // Take child out of Mutex while performing blocking IPC so status queries never stall.
        // RAII guard ensures `in_flight` resets even if spawn fails or panics.
        let (thread_changed, existing) = {
            let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            inner.in_flight = true;
            inner.idle_gen += 1;
            let changed =
                self.kind == OrtSlotKind::Cpu && inner.threads.is_some_and(|t| t != threads);
            let old = inner.child.take();
            if changed {
                inner.threads = None;
            }
            (changed, old)
        };
        let _in_flight_guard = InFlightGuard(&self.inner);

        let mut child = if thread_changed {
            if let Some(old) = existing {
                old.stop();
            }
            WorkerChild::spawn(exe_override)?
        } else {
            match existing {
                Some(c) => c,
                None => WorkerChild::spawn(exe_override)?,
            }
        };

        let req = WorkerRequest::Run {
            model_path: model_path.to_string_lossy().into_owned(),
            dims,
            prefer_gpu,
            threads,
        };
        let call_res = child.call(&req, input_bytes);

        match call_res {
            Ok((resp, out)) if resp.ok => {
                let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
                inner.child = Some(child);
                inner.threads = if self.kind == OrtSlotKind::Cpu {
                    Some(threads)
                } else {
                    None
                };
                Ok((resp, out))
            }
            Ok((resp, _)) => {
                // Model-level error (child is still healthy and responsive)
                let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
                inner.child = Some(child);
                inner.threads = if self.kind == OrtSlotKind::Cpu {
                    Some(threads)
                } else {
                    None
                };
                Err(resp.error.unwrap_or_else(|| "ort inference failed".into()))
            }
            Err(crash_err) => {
                // Child died or broke pipe: reap it cleanly so next call respawns fresh.
                child.stop();
                let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
                inner.threads = None;
                Err(crash_err)
            }
        }
    }
}

/// Parent-side dual-slot (`gpu` / `cpu`) manager for isolated short-lived `--ort-worker` children.
#[derive(Clone)]
pub struct OrtWorkerManager {
    gpu: Arc<OrtSlot>,
    cpu: Arc<OrtSlot>,
    policy: Arc<Mutex<OrtPolicy>>,
    exe_override: Option<PathBuf>,
}

impl Default for OrtWorkerManager {
    fn default() -> Self {
        Self::new(None)
    }
}

impl OrtWorkerManager {
    pub fn new(exe_override: Option<PathBuf>) -> Self {
        Self {
            gpu: Arc::new(OrtSlot::new(OrtSlotKind::Gpu)),
            cpu: Arc::new(OrtSlot::new(OrtSlotKind::Cpu)),
            policy: Arc::new(Mutex::new(OrtPolicy::default())),
            exe_override,
        }
    }

    pub fn set_policy(&self, policy: OrtPolicy) {
        let prev = {
            let mut guard = self.policy.lock().unwrap_or_else(|e| e.into_inner());
            let old = *guard;
            *guard = policy;
            old
        };
        // Immediately retire idle GPU worker when aiGpu is turned off
        if !policy.ai_gpu_enabled {
            let gpu = Arc::clone(&self.gpu);
            std::thread::spawn(move || {
                gpu.shutdown_if_idle();
            });
        }
        // Immediately retire idle workers when switching to low-memory mode (matches segmentation.ts)
        if policy.force_single_thread && !prev.force_single_thread {
            let gpu = Arc::clone(&self.gpu);
            let cpu = Arc::clone(&self.cpu);
            std::thread::spawn(move || {
                gpu.shutdown_if_idle();
                cpu.shutdown_if_idle();
            });
        }
    }

    pub fn policy(&self) -> OrtPolicy {
        *self.policy.lock().unwrap_or_else(|e| e.into_inner())
    }

    pub fn stats(&self) -> OrtManagerStats {
        let pol = self.policy();
        let gpu_pid = self
            .gpu
            .inner
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .child
            .as_ref()
            .map(WorkerChild::pid);
        let (cpu_pid, cpu_threads) = {
            let inner = self.cpu.inner.lock().unwrap_or_else(|e| e.into_inner());
            (inner.child.as_ref().map(WorkerChild::pid), inner.threads)
        };
        OrtManagerStats {
            gpu_pid,
            cpu_pid,
            cpu_threads,
            idle_timeout_ms: pol.idle_timeout.as_millis() as u64,
            force_single_thread: pol.force_single_thread,
            ai_gpu_enabled: pol.ai_gpu_enabled,
        }
    }

    /// Resolve an allowlisted model id strictly from `userData/optional-models/<group>/`
    /// (verified via `receipt.json` and exact file sizes), or an explicit dev/PoC override dir.
    pub fn resolve_model_for_user(
        user_data: &Path,
        dev_override: Option<&Path>,
        model_id: &str,
    ) -> Result<PathBuf, String> {
        let filename = ALLOWED_MODELS
            .iter()
            .find_map(|(id, name)| if *id == model_id { Some(*name) } else { None })
            .ok_or_else(|| format!("Unknown model id: {model_id}"))?;

        if let Some(dir) = dev_override {
            return Self::resolve_model_file(dir, model_id);
        }

        match resolve_installed_file(user_data, filename)? {
            Some(path) => Ok(path),
            None => Err(format!("Model file not installed: {filename}")),
        }
    }

    /// Direct directory resolution for PoC / explicit env-override benchmark harnesses.
    pub fn resolve_model_file(model_dir: &Path, model_id: &str) -> Result<PathBuf, String> {
        let filename = ALLOWED_MODELS
            .iter()
            .find_map(|(id, name)| if *id == model_id { Some(*name) } else { None })
            .ok_or_else(|| format!("Unknown model id: {model_id}"))?;
        let root_real = std::fs::canonicalize(model_dir)
            .map_err(|_| format!("Model directory unavailable: {}", model_dir.display()))?;
        let abs = resolve_workspace_path(model_dir, &root_real, filename)
            .ok_or_else(|| format!("Model path boundary check failed: {filename}"))?;
        if !abs.is_file() {
            return Err(format!("Model file not installed: {filename}"));
        }
        Ok(abs)
    }

    /// Production async dual-slot inference runner (never blocks Tokio threads or cross-slot calls).
    pub async fn run_async(
        &self,
        model_id: &str,
        model_path: PathBuf,
        dims: Vec<i64>,
        input_bytes: Vec<u8>,
        prefer_gpu: bool,
        requested_threads: bool,
    ) -> Result<(WorkerResponse, Vec<u8>), String> {
        let effective_gpu = prefer_gpu && !model_forces_cpu(model_id);
        let slot = if effective_gpu {
            Arc::clone(&self.gpu)
        } else {
            Arc::clone(&self.cpu)
        };
        let pol_before = self.policy();
        let threads = compute_cpu_threads(requested_threads, pol_before.force_single_thread);
        let exe_override = self.exe_override.clone();

        let _gate = slot.run_gate.lock().await;
        let slot_for_block = Arc::clone(&slot);
        let result = tokio::task::spawn_blocking(move || {
            slot_for_block.run_blocking_inner(
                exe_override.as_deref(),
                &model_path,
                dims,
                &input_bytes,
                threads,
            )
        })
        .await
        .map_err(|e| format!("worker-crash: join error: {e}"))?;

        let pol_after = self.policy();
        let idle_delay = if slot.kind == OrtSlotKind::Gpu && !pol_after.ai_gpu_enabled {
            Duration::ZERO
        } else {
            pol_after.idle_timeout
        };
        slot.schedule_idle_reap(idle_delay);

        result
    }

    /// Legacy synchronous helper retained for Stage 1 `poc_ort_infer`.
    pub fn run_inference(
        &self,
        model_path: &Path,
        dims: Vec<i64>,
        input_bytes: &[u8],
        prefer_gpu: bool,
        threads: usize,
    ) -> Result<(WorkerResponse, Vec<u8>), String> {
        let slot = if prefer_gpu {
            Arc::clone(&self.gpu)
        } else {
            Arc::clone(&self.cpu)
        };
        let res = slot.run_blocking_inner(
            self.exe_override.as_deref(),
            model_path,
            dims,
            input_bytes,
            threads,
        );
        let pol = self.policy();
        slot.schedule_idle_reap(pol.idle_timeout);
        res
    }

    pub fn shutdown_slot(&self, kind: OrtSlotKind) -> bool {
        match kind {
            OrtSlotKind::Gpu => self.gpu.shutdown(),
            OrtSlotKind::Cpu => self.cpu.shutdown(),
        }
    }

    pub fn shutdown_all(&self) -> bool {
        let g = self.gpu.shutdown();
        let c = self.cpu.shutdown();
        g || c
    }

    /// Alias kept for Stage 1 `poc_ort_shutdown`.
    pub fn shutdown(&self) -> bool {
        self.shutdown_all()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Cursor;

    #[test]
    fn binary_frame_round_trips_header_and_tensor_bytes() {
        let req = WorkerRequest::Run {
            model_path: "rmbg-1.4-fp32.onnx".into(),
            dims: vec![1, 3, 2, 2],
            prefer_gpu: true,
            threads: 4,
        };
        let payload = f32_slice_to_bytes(&[0.5, -1.25, 0.0, 42.0]);
        let mut wire = Vec::new();
        write_frame(&mut wire, &req, &payload).unwrap();

        let mut cursor = Cursor::new(wire);
        let (decoded, decoded_payload) = read_frame::<_, WorkerRequest>(&mut cursor)
            .unwrap()
            .unwrap();
        assert_eq!(decoded_payload, payload);
        match decoded {
            WorkerRequest::Run {
                model_path,
                dims,
                prefer_gpu,
                threads,
            } => {
                assert_eq!(model_path, "rmbg-1.4-fp32.onnx");
                assert_eq!(dims, vec![1, 3, 2, 2]);
                assert!(prefer_gpu);
                assert_eq!(threads, 4);
            }
            _ => panic!("unexpected variant"),
        }
        assert!(read_frame::<_, WorkerRequest>(&mut cursor).unwrap().is_none());
    }

    #[test]
    fn validates_tensor_byte_length_strictly() {
        assert!(bytes_to_f32_vec(&[0u8; 16], &[1, 2, 2]).is_ok());
        assert!(bytes_to_f32_vec(&[0u8; 12], &[1, 2, 2]).is_err());
        assert!(bytes_to_f32_vec(&[], &[0, 2]).is_err());
        assert!(bytes_to_f32_vec(&[], &[-1, 2]).is_err());
    }

    #[test]
    fn rejects_unknown_model_ids_and_traversal() {
        let dir = std::env::temp_dir();
        assert!(OrtWorkerManager::resolve_model_file(&dir, "../evil").is_err());
        assert!(OrtWorkerManager::resolve_model_file(&dir, "not-a-model").is_err());
        assert!(OrtWorkerManager::resolve_model_for_user(&dir, None, "../evil").is_err());
    }

    #[test]
    fn enforces_cpu_thread_and_model_slot_policies() {
        assert_eq!(compute_cpu_threads(false, false), 1);
        assert_eq!(compute_cpu_threads(true, true), 1);
        let multi = compute_cpu_threads(true, false);
        assert!((1..=6).contains(&multi));

        assert!(model_forces_cpu("censor"));
        assert!(model_forces_cpu("rating"));
        assert!(!model_forces_cpu("subject"));
        assert!(!model_forces_cpu("scene-hq"));

        let mgr = OrtWorkerManager::default();
        mgr.set_policy(OrtPolicy::from_settings(true, false));
        let st = mgr.stats();
        assert_eq!(st.idle_timeout_ms, LOW_MEMORY_AI_IDLE_MS);
        assert!(st.force_single_thread);
        assert!(!st.ai_gpu_enabled);
    }

    #[tokio::test]
    async fn resets_in_flight_flag_when_worker_spawn_fails() {
        let mgr = OrtWorkerManager::new(Some(PathBuf::from("__nonexistent_vrcpa_worker__.exe")));
        let err = mgr
            .run_async(
                "rating",
                PathBuf::from("dummy.onnx"),
                vec![1, 3, 2, 2],
                vec![0u8; 48],
                false,
                true,
            )
            .await
            .unwrap_err();
        assert!(err.starts_with("worker-crash:"));
        assert!(!mgr.cpu.inner.lock().unwrap().in_flight);
    }
}
