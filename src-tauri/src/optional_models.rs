use crate::path_boundary::resolve_workspace_path;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::fs::{self, File, OpenOptions};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;
use time::format_description::well_known::Rfc3339;
use time::OffsetDateTime;
use tokio::sync::Mutex as AsyncMutex;

const DOWNLOAD_TIMEOUT: Duration = Duration::from_secs(15 * 60);

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OptionalModelFile {
    pub dest: String,
    pub url: String,
    pub size: u64,
    pub sha256: String,
    #[serde(default)]
    pub note: String,
    pub name: String,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OptionalModelGroup {
    pub id: String,
    pub name: String,
    pub revision: String,
    pub source: String,
    pub license_url: String,
    pub files: Vec<OptionalModelFile>,
    #[serde(default)]
    pub slot: Option<String>,
    #[serde(default)]
    pub tier: Option<String>,
    #[serde(default)]
    pub license_label: Option<String>,
    #[serde(default)]
    pub prefer_gpu: Option<bool>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelReceipt {
    pub revision: String,
    pub accepted: bool,
    #[serde(default)]
    pub accepted_at: Option<String>,
    #[serde(default)]
    pub license_url: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OptionalModelStatus {
    pub id: String,
    pub name: String,
    pub revision: String,
    pub source: String,
    pub license_url: String,
    pub slot: String,
    pub tier: String,
    pub license_label: String,
    pub prefer_gpu: bool,
    pub size: u64,
    pub installed: bool,
    pub downloading: bool,
    pub downloaded: u64,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ModelVerifyResult {
    pub checked: usize,
    pub failed: Vec<String>,
}

/// Compile-time single source of truth from `electron/optional-models.json`.
pub fn catalog() -> &'static [OptionalModelGroup] {
    static CELL: OnceLock<Vec<OptionalModelGroup>> = OnceLock::new();
    CELL.get_or_init(|| {
        serde_json::from_str(include_str!("../../electron/optional-models.json"))
            .expect("invalid electron/optional-models.json")
    })
}

pub fn models_root(user_data: &Path) -> PathBuf {
    user_data.join("optional-models")
}

pub fn hex_lower(bytes: &[u8]) -> String {
    let mut out = String::with_capacity(bytes.len() * 2);
    for b in bytes {
        out.push_str(&format!("{b:02x}"));
    }
    out
}

pub fn sha256_file(path: &Path) -> Result<String, String> {
    let mut fh = File::open(path).map_err(|e| e.to_string())?;
    let mut hasher = Sha256::new();
    let mut buf = vec![0u8; 64 * 1024];
    loop {
        let n = fh.read(&mut buf).map_err(|e| e.to_string())?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
    }
    Ok(hex_lower(&hasher.finalize()))
}

/// Verify whether an optional model group has a valid `receipt.json` matching the current
/// catalog revision (`accepted === true`) and every listed file exists with exact byte length.
pub fn is_group_ready(root: &Path, group: &OptionalModelGroup) -> bool {
    let group_dir = root.join(&group.id);
    let receipt_path = group_dir.join("receipt.json");
    let Ok(raw) = fs::read_to_string(&receipt_path) else {
        return false;
    };
    let Ok(receipt) = serde_json::from_str::<ModelReceipt>(&raw) else {
        return false;
    };
    if !receipt.accepted || receipt.revision != group.revision {
        return false;
    }
    for f in &group.files {
        let file = group_dir.join(&f.name);
        let Ok(meta) = fs::metadata(&file) else {
            return false;
        };
        if !meta.is_file() || meta.len() != f.size {
            return false;
        }
    }
    true
}

/// Resolve an allowlisted optional model filename strictly inside `userData/optional-models/<group_id>/`.
pub fn resolve_installed_file(user_data: &Path, filename: &str) -> Result<Option<PathBuf>, String> {
    let Some(group) = catalog()
        .iter()
        .find(|g| g.files.iter().any(|f| f.name == filename))
    else {
        return Ok(None);
    };
    let root = models_root(user_data);
    if !is_group_ready(&root, group) {
        return Ok(None);
    }
    let root_real = fs::canonicalize(&root)
        .map_err(|_| format!("Optional models root unavailable: {}", root.display()))?;
    let rel = format!("{}/{}", group.id, filename);
    let abs = resolve_workspace_path(&root, &root_real, &rel)
        .ok_or_else(|| format!("Model path boundary check failed: {rel}"))?;
    if !abs.is_file() {
        return Ok(None);
    }
    Ok(Some(abs))
}

/// Shared streaming downloader with HTTP `Range` resume, strict size bound, and SHA-256 verification.
/// Keeps `.part` on transient network interruption so retry resumes; removes `.part` on size/checksum tampering.
pub async fn download_file_verified<F>(
    client: &reqwest::Client,
    url: &str,
    target: &Path,
    expected_size: u64,
    expected_sha256: &str,
    mut on_delta: F,
) -> Result<(), String>
where
    F: FnMut(u64),
{
    if let Some(parent) = target.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let temp = PathBuf::from(format!("{}.part", target.display()));

    let existing_len = fs::metadata(&temp)
        .ok()
        .filter(|m| m.is_file())
        .map(|m| m.len())
        .unwrap_or(0);

    // If a complete `.part` already exists from an interrupted final rename, verify & promote immediately
    if existing_len == expected_size && expected_size > 0 {
        let digest = sha256_file(&temp)?;
        if digest.eq_ignore_ascii_case(expected_sha256) {
            on_delta(expected_size);
            atomic_replace(&temp, target)?;
            return Ok(());
        }
        let _ = fs::remove_file(&temp);
    } else if existing_len > expected_size {
        let _ = fs::remove_file(&temp);
    }

    let resume_from = fs::metadata(&temp)
        .ok()
        .filter(|m| m.is_file())
        .map(|m| m.len())
        .filter(|&len| len > 0 && len < expected_size)
        .unwrap_or(0);

    let mut req = client.get(url).timeout(DOWNLOAD_TIMEOUT);
    if resume_from > 0 {
        req = req.header("Range", format!("bytes={resume_from}-"));
    }

    let mut response = req.send().await.map_err(|e| e.to_string())?;
    let status = response.status().as_u16();
    if status != 200 && status != 206 {
        return Err(format!("HTTP {status}"));
    }

    let resumed = status == 206 && resume_from > 0;
    let mut hasher = Sha256::new();
    let mut written: u64 = 0;

    let mut out = if resumed {
        let mut prefix_fh = File::open(&temp).map_err(|e| e.to_string())?;
        let mut buf = vec![0u8; 64 * 1024];
        loop {
            let n = prefix_fh.read(&mut buf).map_err(|e| e.to_string())?;
            if n == 0 {
                break;
            }
            hasher.update(&buf[..n]);
            written += n as u64;
        }
        if written != resume_from {
            let _ = fs::remove_file(&temp);
            return Err("Resume prefix length mismatch".into());
        }
        on_delta(written);
        OpenOptions::new()
            .append(true)
            .open(&temp)
            .map_err(|e| e.to_string())?
    } else {
        OpenOptions::new()
            .write(true)
            .create(true)
            .truncate(true)
            .open(&temp)
            .map_err(|e| e.to_string())?
    };

    while let Some(chunk) = response.chunk().await.map_err(|e| e.to_string())? {
        written = written
            .checked_add(chunk.len() as u64)
            .ok_or_else(|| "Unexpected model size".to_string())?;
        if written > expected_size {
            drop(out);
            let _ = fs::remove_file(&temp);
            return Err("Unexpected model size".into());
        }
        out.write_all(&chunk).map_err(|e| e.to_string())?;
        hasher.update(&chunk);
        on_delta(chunk.len() as u64);
    }
    out.flush().map_err(|e| e.to_string())?;
    drop(out);

    let actual_sha = hex_lower(&hasher.finalize());
    if written != expected_size || !actual_sha.eq_ignore_ascii_case(expected_sha256) {
        let _ = fs::remove_file(&temp);
        return Err("Model checksum mismatch".into());
    }

    atomic_replace(&temp, target)
}

fn atomic_replace(src: &Path, dest: &Path) -> Result<(), String> {
    match fs::rename(src, dest) {
        Ok(()) => Ok(()),
        Err(_) => {
            let _ = fs::remove_file(dest);
            fs::rename(src, dest).map_err(|e| e.to_string())
        }
    }
}

#[derive(Debug, Clone, Default)]
struct JobState {
    downloading: bool,
    downloaded: u64,
    error: Option<String>,
}

/// Full Rust optional model store matching `electron/optional-models.cjs`.
#[derive(Clone)]
pub struct OptionalModelStore {
    root: PathBuf,
    client: reqwest::Client,
    models: Arc<Vec<OptionalModelGroup>>,
    jobs: Arc<Mutex<HashMap<String, JobState>>>,
    verify_lock: Arc<AsyncMutex<()>>,
}

impl OptionalModelStore {
    pub fn new(user_data: &Path, client: reqwest::Client) -> Self {
        Self::with_catalog(models_root(user_data), client, catalog().to_vec())
    }

    pub fn with_catalog(
        root: PathBuf,
        client: reqwest::Client,
        models: Vec<OptionalModelGroup>,
    ) -> Self {
        Self {
            root,
            client,
            models: Arc::new(models),
            jobs: Arc::new(Mutex::new(HashMap::new())),
            verify_lock: Arc::new(AsyncMutex::new(())),
        }
    }

    pub fn group(&self, id: &str) -> Result<OptionalModelGroup, String> {
        self.models
            .iter()
            .find(|g| g.id == id)
            .cloned()
            .ok_or_else(|| "Unknown optional model".to_string())
    }

    pub fn status(&self) -> Vec<OptionalModelStatus> {
        let jobs = self.jobs.lock().unwrap_or_else(|e| e.into_inner()).clone();
        self.models
            .iter()
            .map(|g| {
                let slot = g.slot.clone().unwrap_or_else(|| {
                    if g.id.starts_with("scene") {
                        "scene".into()
                    } else if g.id.starts_with("faceparse") {
                        "faceparse".into()
                    } else {
                        g.id.clone()
                    }
                });
                let tier = g.tier.clone().unwrap_or_else(|| {
                    if g.id == "scene-hq" {
                        "hq".into()
                    } else if g.id.starts_with("scene") {
                        "lite".into()
                    } else if g.id.starts_with("faceparse") {
                        "enhanced".into()
                    } else {
                        "standard".into()
                    }
                });
                let size: u64 = g.files.iter().map(|f| f.size).sum();
                let job = jobs.get(&g.id).cloned().unwrap_or_default();
                OptionalModelStatus {
                    id: g.id.clone(),
                    name: g.name.clone(),
                    revision: g.revision.clone(),
                    source: g.source.clone(),
                    license_url: g.license_url.clone(),
                    slot,
                    tier,
                    license_label: g.license_label.clone().unwrap_or_default(),
                    prefer_gpu: g.prefer_gpu.unwrap_or_else(|| g.id == "subject"),
                    size,
                    installed: is_group_ready(&self.root, g),
                    downloading: job.downloading,
                    downloaded: job.downloaded,
                    error: job.error,
                }
            })
            .collect()
    }

    pub async fn download(&self, id: &str, revision: &str, accepted: bool) -> Result<(), String> {
        let g = self.group(id)?;
        if !accepted || revision != g.revision {
            return Err("Review and acknowledge the current model terms first.".into());
        }
        {
            let mut jobs = self.jobs.lock().unwrap_or_else(|e| e.into_inner());
            if jobs.get(id).is_some_and(|j| j.downloading) {
                return Err("Download already running".into());
            }
            if is_group_ready(&self.root, &g) {
                return Ok(());
            }
            jobs.insert(
                id.to_string(),
                JobState {
                    downloading: true,
                    downloaded: 0,
                    error: None,
                },
            );
        }

        let dir = self.root.join(&g.id);
        let accepted_at = OffsetDateTime::now_utc()
            .format(&Rfc3339)
            .unwrap_or_default();

        let res: Result<(), String> = async {
            fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
            for f in &g.files {
                let target = dir.join(&f.name);
                // If an earlier file in this multi-file group already succeeded & matches size+sha256, skip it
                if fs::metadata(&target).ok().is_some_and(|m| m.len() == f.size)
                    && sha256_file(&target)
                        .ok()
                        .is_some_and(|h| h.eq_ignore_ascii_case(&f.sha256))
                {
                    let mut jobs = self.jobs.lock().unwrap_or_else(|e| e.into_inner());
                    if let Some(st) = jobs.get_mut(id) {
                        st.downloaded += f.size;
                    }
                    continue;
                }
                let jobs_ref = Arc::clone(&self.jobs);
                let id_owned = id.to_string();
                download_file_verified(&self.client, &f.url, &target, f.size, &f.sha256, move |delta| {
                    let mut jobs = jobs_ref.lock().unwrap_or_else(|e| e.into_inner());
                    if let Some(st) = jobs.get_mut(&id_owned) {
                        st.downloaded += delta;
                    }
                })
                .await?;
            }

            let receipt = ModelReceipt {
                revision: revision.to_string(),
                accepted: true,
                accepted_at: Some(accepted_at),
                license_url: Some(g.license_url.clone()),
            };
            let receipt_bytes = serde_json::to_vec(&receipt).map_err(|e| e.to_string())?;
            let tmp_receipt = dir.join("receipt.json.part");
            let final_receipt = dir.join("receipt.json");
            fs::write(&tmp_receipt, &receipt_bytes).map_err(|e| e.to_string())?;
            atomic_replace(&tmp_receipt, &final_receipt)?;
            Ok(())
        }
        .await;

        let mut jobs = self.jobs.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(st) = jobs.get_mut(id) {
            st.downloading = false;
            if let Err(ref err) = res {
                st.error = Some(err.clone());
            }
        }
        res
    }

    pub fn remove(&self, id: &str) -> Result<(), String> {
        let g = self.group(id)?;
        {
            let mut jobs = self.jobs.lock().unwrap_or_else(|e| e.into_inner());
            if jobs.get(id).is_some_and(|j| j.downloading) {
                return Err("Download already running".into());
            }
            jobs.remove(id);
        }
        let dir = self.root.join(&g.id);
        let _ = fs::remove_file(dir.join("receipt.json"));
        match fs::remove_dir_all(&dir) {
            Ok(()) => Ok(()),
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(()),
            Err(err) => Err(err.to_string()),
        }
    }

    pub async fn verify(&self, id: Option<&str>) -> Result<ModelVerifyResult, String> {
        let _lock = self.verify_lock.lock().await;
        let targets: Vec<OptionalModelGroup> = match id {
            Some(single) => vec![self.group(single)?],
            None => (*self.models).clone(),
        };
        let root = self.root.clone();
        let jobs = Arc::clone(&self.jobs);

        tokio::task::spawn_blocking(move || {
            let mut checked = 0usize;
            let mut failed = Vec::new();
            for g in targets {
                {
                    let map = jobs.lock().unwrap_or_else(|e| e.into_inner());
                    if map.get(&g.id).is_some_and(|j| j.downloading) {
                        continue;
                    }
                }
                if !is_group_ready(&root, &g) {
                    continue;
                }
                checked += 1;
                let mut ok = true;
                for f in &g.files {
                    let path = root.join(&g.id).join(&f.name);
                    let meta_ok = fs::metadata(&path)
                        .ok()
                        .is_some_and(|m| m.is_file() && m.len() == f.size);
                    let hash_ok = meta_ok
                        && sha256_file(&path)
                            .ok()
                            .is_some_and(|h| h.eq_ignore_ascii_case(&f.sha256));
                    if !hash_ok {
                        ok = false;
                        break;
                    }
                }
                let mut map = jobs.lock().unwrap_or_else(|e| e.into_inner());
                if !ok {
                    failed.push(g.id.clone());
                    let _ = fs::remove_file(root.join(&g.id).join("receipt.json"));
                    map.insert(
                        g.id.clone(),
                        JobState {
                            downloading: false,
                            downloaded: 0,
                            error: Some("Model checksum mismatch".into()),
                        },
                    );
                } else if !map.get(&g.id).is_some_and(|j| j.downloading) {
                    map.remove(&g.id);
                }
            }
            ModelVerifyResult { checked, failed }
        })
        .await
        .map_err(|e| e.to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;
    use uuid::Uuid;

    #[test]
    fn loads_catalog_and_validates_receipt_and_file_sizes() {
        assert!(catalog().iter().any(|g| g.id == "subject"));
        assert!(catalog().iter().any(|g| g.id == "scene-lite"));
        assert!(catalog().iter().any(|g| g.id == "scene-hq"));
        assert!(catalog().iter().any(|g| g.id == "aicheck"));

        let tmp_ud = std::env::temp_dir().join(format!("vrcpa-optmodels-test-{}", Uuid::new_v4()));
        let scene_group = catalog().iter().find(|g| g.id == "scene-lite").unwrap();
        let dir = models_root(&tmp_ud).join(&scene_group.id);
        fs::create_dir_all(&dir).unwrap();

        assert!(!is_group_ready(&models_root(&tmp_ud), scene_group));
        fs::write(
            dir.join("receipt.json"),
            serde_json::json!({ "revision": scene_group.revision, "accepted": true }).to_string(),
        )
        .unwrap();
        fs::write(dir.join(&scene_group.files[0].name), b"short").unwrap();
        assert!(!is_group_ready(&models_root(&tmp_ud), scene_group));
        assert_eq!(
            resolve_installed_file(&tmp_ud, &scene_group.files[0].name).unwrap(),
            None
        );

        let _ = fs::remove_dir_all(&tmp_ud);
    }

    #[tokio::test]
    async fn downloads_resumes_range_verifies_checksum_and_removes_model() {
        let payload = b"synthetic-onnx-model-bytes-for-range-resume-verification-1234567890";
        let sha = hex_lower(&Sha256::digest(payload));

        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let payload_copy = payload.to_vec();
        let server = tokio::spawn(async move {
            // Serve 1 Range 206 request cleanly
            let (mut sock, _) = listener.accept().await.unwrap();
            let mut req_buf = vec![0u8; 4096];
            let n = sock.read(&mut req_buf).await.unwrap();
            let req_text = String::from_utf8_lossy(&req_buf[..n]);
            assert!(req_text.contains("range: bytes=16-") || req_text.contains("Range: bytes=16-"));
            let slice = &payload_copy[16..];
            let resp_head = format!(
                "HTTP/1.1 206 Partial Content\r\nContent-Length: {}\r\nContent-Range: bytes 16-{}/{}\r\nConnection: close\r\n\r\n",
                slice.len(),
                payload_copy.len() - 1,
                payload_copy.len()
            );
            sock.write_all(resp_head.as_bytes()).await.unwrap();
            sock.write_all(slice).await.unwrap();
        });

        let root = std::env::temp_dir().join(format!("vrcpa-modeldl-test-{}", Uuid::new_v4()));
        let group = OptionalModelGroup {
            id: "test-slot".into(),
            name: "Test Model".into(),
            revision: "1".into(),
            source: "https://example.invalid".into(),
            license_url: "https://example.invalid/license".into(),
            files: vec![OptionalModelFile {
                dest: "public/models/test.onnx".into(),
                url: format!("http://{addr}/test.onnx"),
                size: payload.len() as u64,
                sha256: sha,
                note: String::new(),
                name: "test.onnx".into(),
            }],
            slot: Some("subject".into()),
            tier: Some("standard".into()),
            license_label: Some("MIT".into()),
            prefer_gpu: Some(true),
        };

        // Pre-seed first 16 bytes into .part to exercise HTTP 206 Range resume
        let part_dir = root.join("test-slot");
        fs::create_dir_all(&part_dir).unwrap();
        fs::write(part_dir.join("test.onnx.part"), &payload[..16]).unwrap();

        let client = reqwest::Client::builder().no_proxy().build().unwrap();
        let store = OptionalModelStore::with_catalog(root.clone(), client, vec![group]);

        // Unaccepted terms rejected
        assert!(store.download("test-slot", "1", false).await.is_err());

        // Download resumes and completes
        store.download("test-slot", "1", true).await.unwrap();
        server.await.unwrap();

        let st = store.status();
        assert!(st[0].installed);
        assert_eq!(st[0].downloaded, payload.len() as u64);

        // Verify passes
        let ok_ver = store.verify(Some("test-slot")).await.unwrap();
        assert_eq!(ok_ver, ModelVerifyResult { checked: 1, failed: vec![] });

        // Tamper 1 byte -> verify flags failure and removes receipt
        let mut tampered = payload.to_vec();
        tampered[0] ^= 0xff;
        fs::write(part_dir.join("test.onnx"), &tampered).unwrap();
        let bad_ver = store.verify(Some("test-slot")).await.unwrap();
        assert_eq!(
            bad_ver,
            ModelVerifyResult {
                checked: 1,
                failed: vec!["test-slot".into()]
            }
        );
        assert!(!store.status()[0].installed);

        store.remove("test-slot").unwrap();
        assert!(!part_dir.exists());

        let _ = fs::remove_dir_all(&root);
    }
}
