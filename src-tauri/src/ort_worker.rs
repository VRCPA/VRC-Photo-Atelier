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
use std::sync::Mutex;
use std::time::Instant;

/// Allowlisted ONNX model filenames matching `src/ai/ortWorkerCore.ts`.
pub const ALLOWED_MODELS: &[(&str, &str)] = &[
    ("subject", "rmbg-1.4-fp32.onnx"),
    ("scene-lite", "pp-mobileseg-base.onnx"),
    ("scene-hq", "upernet-convnext-tiny.onnx"),
    ("faceparse-ep", "easyportrait-bisenetv2.onnx"),
    ("censor", "anime-censor-v1.0s.onnx"),
    ("rating", "anime-rating-mnv3.onnx"),
];

const MAX_HEADER_BYTES: usize = 64 * 1024;
const MAX_TENSOR_BYTES: usize = 256 * 1024 * 1024;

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
    fn spawn() -> Result<Self, String> {
        let exe = std::env::current_exe().map_err(|e| format!("current_exe failed: {e}"))?;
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
        let mut child = cmd.spawn().map_err(|e| format!("spawn --ort-worker failed: {e}"))?;
        let stdin = child.stdin.take().ok_or("missing worker stdin")?;
        let stdout = child.stdout.take().ok_or("missing worker stdout")?;
        Ok(Self { child, stdin, stdout })
    }

    fn call(&mut self, req: &WorkerRequest, payload: &[u8]) -> Result<(WorkerResponse, Vec<u8>), String> {
        write_frame(&mut self.stdin, req, payload).map_err(|e| format!("worker write failed: {e}"))?;
        match read_frame::<_, WorkerResponse>(&mut self.stdout) {
            Ok(Some(res)) => Ok(res),
            Ok(None) => Err("worker closed stdout unexpectedly".into()),
            Err(e) => Err(format!("worker read failed: {e}")),
        }
    }

    fn stop(mut self) {
        let _ = write_frame(&mut self.stdin, &WorkerRequest::Exit, &[]);
        drop(self.stdin);
        let deadline = Instant::now() + std::time::Duration::from_secs(2);
        loop {
            match self.child.try_wait() {
                Ok(Some(_)) => return,
                Ok(None) if Instant::now() < deadline => {
                    std::thread::sleep(std::time::Duration::from_millis(20));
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

/// Parent-side manager for isolated short-lived `--ort-worker` child process.
#[derive(Default)]
pub struct OrtWorkerManager {
    child: Mutex<Option<WorkerChild>>,
}

impl OrtWorkerManager {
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

    pub fn run_inference(
        &self,
        model_path: &Path,
        dims: Vec<i64>,
        input_bytes: &[u8],
        prefer_gpu: bool,
        threads: usize,
    ) -> Result<(WorkerResponse, Vec<u8>), String> {
        let mut guard = self.child.lock().map_err(|_| "worker mutex poisoned")?;
        if guard.is_none() {
            *guard = Some(WorkerChild::spawn()?);
        }
        let req = WorkerRequest::Run {
            model_path: model_path.to_string_lossy().into_owned(),
            dims,
            prefer_gpu,
            threads,
        };
        let result = guard.as_mut().unwrap().call(&req, input_bytes);
        match result {
            Ok((resp, out)) if resp.ok => Ok((resp, out)),
            Ok((resp, _)) => Err(resp.error.unwrap_or_else(|| "ort inference failed".into())),
            Err(io_err) => {
                // Worker crashed or closed pipe: clean up dead child so next call spawns fresh.
                if let Some(dead) = guard.take() {
                    dead.stop();
                }
                Err(io_err)
            }
        }
    }

    pub fn shutdown(&self) -> bool {
        if let Ok(mut guard) = self.child.lock() {
            if let Some(child) = guard.take() {
                child.stop();
                return true;
            }
        }
        false
    }
}

impl Drop for OrtWorkerManager {
    fn drop(&mut self) {
        self.shutdown();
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
        let (decoded, decoded_payload) = read_frame::<_, WorkerRequest>(&mut cursor).unwrap().unwrap();
        assert_eq!(decoded_payload, payload);
        match decoded {
            WorkerRequest::Run { model_path, dims, prefer_gpu, threads } => {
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
    }
}
