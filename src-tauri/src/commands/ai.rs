use crate::ort_worker::{OrtManagerStats, OrtSlotKind, OrtWorkerManager};
use crate::AppState;
use serde::{Deserialize, Serialize};
use tauri::State;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiOrtRunHeader {
    pub model: String,
    pub dims: Vec<i64>,
    #[serde(default)]
    pub prefer_gpu: bool,
    #[serde(default = "default_true")]
    pub threads: bool,
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AiOrtRunOutHeader {
    pub dims: Vec<i64>,
    pub load_ms: f64,
    pub run_ms: f64,
    pub ep: String,
    pub worker_pid: u32,
}

pub(crate) fn parse_ort_request_frame(raw: &[u8]) -> Result<(AiOrtRunHeader, &[u8]), String> {
    if raw.len() < 4 {
        return Err("truncated binary header".into());
    }
    let header_len = u32::from_le_bytes([raw[0], raw[1], raw[2], raw[3]]) as usize;
    if header_len == 0 || 4 + header_len > raw.len() {
        return Err("invalid binary header length".into());
    }
    let header: AiOrtRunHeader = serde_json::from_slice(&raw[4..4 + header_len])
        .map_err(|e| format!("invalid header JSON: {e}"))?;
    Ok((header, &raw[4 + header_len..]))
}

pub(crate) fn pack_ort_response_frame(
    header: &AiOrtRunOutHeader,
    out_bytes: &[u8],
) -> Result<Vec<u8>, String> {
    let hdr_bytes = serde_json::to_vec(header).map_err(|e| e.to_string())?;
    let mut framed = Vec::with_capacity(4 + hdr_bytes.len() + out_bytes.len());
    framed.extend_from_slice(&(hdr_bytes.len() as u32).to_le_bytes());
    framed.extend_from_slice(&hdr_bytes);
    framed.extend_from_slice(out_bytes);
    Ok(framed)
}

/// Production Raw binary IPC ONNX inference command (`[u32 hdr_len][JSON][f32 LE bytes]`).
/// Executes inside isolated short-lived `VRCPA --ort-worker` (`gpu` or `cpu` slot).
#[tauri::command]
pub async fn ai_ort_run(
    request: tauri::ipc::Request<'_>,
    state: State<'_, AppState>,
) -> Result<tauri::ipc::Response, String> {
    let (header, tensor_bytes) = match request.body() {
        tauri::ipc::InvokeBody::Raw(bytes) => {
            let (hdr, payload) = parse_ort_request_frame(bytes)?;
            (hdr, payload.to_vec())
        }
        tauri::ipc::InvokeBody::Json(_) => return Err("expected raw binary body".into()),
    };

    let dev_override = state.ort_model_dir_override.as_deref();
    let model_path =
        OrtWorkerManager::resolve_model_for_user(&state.user_data, dev_override, &header.model)?;

    let (resp, out_bytes) = state
        .ort_worker
        .run_async(
            &header.model,
            model_path,
            header.dims,
            tensor_bytes,
            header.prefer_gpu,
            header.threads,
        )
        .await?;

    let out_header = AiOrtRunOutHeader {
        dims: resp.dims,
        load_ms: resp.load_ms,
        run_ms: resp.run_ms,
        ep: resp.ep,
        worker_pid: resp.worker_pid,
    };
    let framed = pack_ort_response_frame(&out_header, &out_bytes)?;
    Ok(tauri::ipc::Response::new(framed))
}

#[tauri::command]
pub async fn ai_ort_reset(
    state: State<'_, AppState>,
    slot: Option<String>,
) -> Result<bool, String> {
    let mgr = state.ort_worker.clone();
    tokio::task::spawn_blocking(move || match slot.as_deref() {
        Some("gpu") => mgr.shutdown_slot(OrtSlotKind::Gpu),
        Some("cpu") => mgr.shutdown_slot(OrtSlotKind::Cpu),
        _ => mgr.shutdown_all(),
    })
    .await
    .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn ai_ort_stats(state: State<'_, AppState>) -> OrtManagerStats {
    state.ort_worker.stats()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn frames_and_parses_ai_ort_binary_ipc() {
        let req_hdr = serde_json::to_vec(&serde_json::json!({
            "model": "subject",
            "dims": [1, 3, 2, 2],
            "preferGpu": true,
            "threads": true
        }))
        .unwrap();
        let mut raw = Vec::new();
        raw.extend_from_slice(&(req_hdr.len() as u32).to_le_bytes());
        raw.extend_from_slice(&req_hdr);
        raw.extend_from_slice(&[0u8; 48]);

        let (parsed, payload) = parse_ort_request_frame(&raw).unwrap();
        assert_eq!(parsed.model, "subject");
        assert_eq!(parsed.dims, vec![1, 3, 2, 2]);
        assert!(parsed.prefer_gpu);
        assert!(parsed.threads);
        assert_eq!(payload.len(), 48);

        let out = pack_ort_response_frame(
            &AiOrtRunOutHeader {
                dims: vec![1, 1, 2, 2],
                load_ms: 12.5,
                run_ms: 3.2,
                ep: "directml".into(),
                worker_pid: 42,
            },
            &[1, 2, 3, 4],
        )
        .unwrap();
        let out_hdr_len = u32::from_le_bytes([out[0], out[1], out[2], out[3]]) as usize;
        let out_json: serde_json::Value =
            serde_json::from_slice(&out[4..4 + out_hdr_len]).unwrap();
        assert_eq!(out_json["ep"], "directml");
        assert_eq!(&out[4 + out_hdr_len..], &[1, 2, 3, 4]);
    }
}
