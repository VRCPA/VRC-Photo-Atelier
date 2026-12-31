use crate::brand::{about_meta, app_version};
use crate::optional_models::download_file_verified;
use crate::updater::{compare_semver, safe_release_url};
use flate2::read::DeflateDecoder;
use serde::{Deserialize, Serialize};
use std::cmp::Ordering;
use std::fs::{self, File};
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::{Component, Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use time::format_description::well_known::Rfc3339;
use time::OffsetDateTime;
use url::Url;
use uuid::Uuid;

/// Protocol version decoupling Tauri core from the on-demand Windows LiveCam Electron helper (DG-5).
pub const LIVECAM_PROTOCOL_VERSION: u32 = 1;
pub const LIVECAM_MANIFEST_ASSET_NAME: &str = "livecam-extension-manifest.json";

const MAX_EXTRACTED_BYTES: u64 = 1024 * 1024 * 1024;
const MAX_ZIP_ENTRIES: usize = 10_000;
const REQUEST_TIMEOUT: Duration = Duration::from_secs(15);

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct LiveCamExtensionManifest {
    pub protocol_version: u32,
    pub version: String,
    pub min_app_version: String,
    pub asset_name: String,
    pub download_url: String,
    pub size: u64,
    pub sha256: String,
    #[serde(default)]
    pub release_url: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExtensionReceipt {
    pub protocol_version: u32,
    pub version: String,
    pub sha256: String,
    pub installed_at: String,
    #[serde(default)]
    pub asset_name: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LiveCamExtensionStatus {
    pub supported: bool,
    pub protocol_version: u32,
    pub installed: bool,
    pub version: Option<String>,
    pub install_dir: String,
    pub downloading: bool,
    pub downloaded: u64,
    pub total_bytes: u64,
    pub error: Option<String>,
    pub latest: Option<LiveCamExtensionManifest>,
}

pub fn livecam_extensions_root(user_data: &Path) -> PathBuf {
    user_data.join("extensions").join("livecam")
}

pub fn livecam_install_dir(user_data: &Path) -> PathBuf {
    livecam_extensions_root(user_data).join(format!("v{LIVECAM_PROTOCOL_VERSION}"))
}

pub fn is_safe_github_download_url(candidate: &str, repo_url: &str) -> bool {
    let (Ok(parsed), Ok(repo)) = (Url::parse(candidate), Url::parse(repo_url)) else {
        return false;
    };
    let prefix = format!("{}/releases/download/", repo.path().trim_end_matches('/'));
    parsed.scheme() == "https"
        && parsed.origin() == repo.origin()
        && parsed.path().starts_with(&prefix)
}

fn validate_zip_rel_path(name: &str) -> Result<Option<PathBuf>, String> {
    if name.is_empty() || name.contains('\0') {
        return Err("Invalid zip entry name".into());
    }
    let normalized = name.replace('\\', "/");
    if normalized.starts_with('/') {
        return Err(format!("Zip entry escapes root: {name}"));
    }
    let is_dir = normalized.ends_with('/');
    let trimmed = normalized.trim_end_matches('/');
    if trimmed.is_empty() {
        return Ok(None);
    }
    let p = Path::new(trimmed);
    if p.is_absolute() {
        return Err(format!("Zip entry is absolute: {name}"));
    }
    let mut clean = PathBuf::new();
    for comp in p.components() {
        match comp {
            Component::Normal(seg) => {
                let s = seg.to_string_lossy();
                if s.contains(':') {
                    return Err(format!("Zip entry contains drive prefix: {name}"));
                }
                clean.push(seg);
            }
            Component::CurDir => {}
            Component::ParentDir | Component::RootDir | Component::Prefix(_) => {
                return Err(format!("Zip-slip traversal blocked: {name}"));
            }
        }
    }
    if clean.as_os_str().is_empty() {
        return Ok(None);
    }
    if is_dir {
        Ok(Some(clean))
    } else {
        Ok(Some(clean))
    }
}

/// Pure-Rust ZIP extractor supporting Stored (0) and Deflate (8) entries with CRC-32 validation,
/// strict Zip-Slip traversal/symlink rejection, and total extracted size cap (`1 GiB`).
pub fn extract_zip_safely(zip_path: &Path, dest_dir: &Path) -> Result<usize, String> {
    let mut file = File::open(zip_path).map_err(|e| format!("open zip failed: {e}"))?;
    let file_len = file
        .metadata()
        .map_err(|e| e.to_string())?
        .len();
    if file_len < 22 {
        return Err("Truncated zip archive".into());
    }

    // Locate End of Central Directory (EOCD) signature 0x06054b50 within last 65 KiB + 22 bytes
    let tail_len = file_len.min(65535 + 22) as usize;
    file.seek(SeekFrom::Start(file_len - tail_len as u64))
        .map_err(|e| e.to_string())?;
    let mut tail = vec![0u8; tail_len];
    file.read_exact(&mut tail).map_err(|e| e.to_string())?;

    let eocd_rel = (0..=tail.len().saturating_sub(22))
        .rev()
        .find(|&i| &tail[i..i + 4] == b"PK\x05\x06")
        .ok_or_else(|| "Invalid zip archive (missing EOCD)".to_string())?;

    let eocd = &tail[eocd_rel..];
    let total_entries = u16::from_le_bytes([eocd[10], eocd[11]]) as usize;
    let cd_size = u32::from_le_bytes([eocd[12], eocd[13], eocd[14], eocd[15]]) as u64;
    let cd_offset = u32::from_le_bytes([eocd[16], eocd[17], eocd[18], eocd[19]]) as u64;

    if total_entries > MAX_ZIP_ENTRIES {
        return Err("Too many entries in zip archive".into());
    }
    if cd_offset.saturating_add(cd_size) > file_len {
        return Err("Corrupt zip central directory bounds".into());
    }

    file.seek(SeekFrom::Start(cd_offset))
        .map_err(|e| e.to_string())?;
    let mut cd_buf = vec![0u8; cd_size as usize];
    file.read_exact(&mut cd_buf).map_err(|e| e.to_string())?;

    fs::create_dir_all(dest_dir).map_err(|e| e.to_string())?;

    let mut pos = 0usize;
    let mut extracted_files = 0usize;
    let mut total_extracted_bytes = 0u64;

    for _ in 0..total_entries {
        if pos + 46 > cd_buf.len() || &cd_buf[pos..pos + 4] != b"PK\x01\x02" {
            return Err("Corrupt zip central directory header".into());
        }
        let method = u16::from_le_bytes([cd_buf[pos + 10], cd_buf[pos + 11]]);
        let expected_crc = u32::from_le_bytes([
            cd_buf[pos + 16],
            cd_buf[pos + 17],
            cd_buf[pos + 18],
            cd_buf[pos + 19],
        ]);
        let comp_size = u32::from_le_bytes([
            cd_buf[pos + 20],
            cd_buf[pos + 21],
            cd_buf[pos + 22],
            cd_buf[pos + 23],
        ]) as u64;
        let uncomp_size = u32::from_le_bytes([
            cd_buf[pos + 24],
            cd_buf[pos + 25],
            cd_buf[pos + 26],
            cd_buf[pos + 27],
        ]) as u64;
        let name_len = u16::from_le_bytes([cd_buf[pos + 28], cd_buf[pos + 29]]) as usize;
        let extra_len = u16::from_le_bytes([cd_buf[pos + 30], cd_buf[pos + 31]]) as usize;
        let comment_len = u16::from_le_bytes([cd_buf[pos + 32], cd_buf[pos + 33]]) as usize;
        let ext_attr = u32::from_le_bytes([
            cd_buf[pos + 38],
            cd_buf[pos + 39],
            cd_buf[pos + 40],
            cd_buf[pos + 41],
        ]);
        let local_offset = u32::from_le_bytes([
            cd_buf[pos + 42],
            cd_buf[pos + 43],
            cd_buf[pos + 44],
            cd_buf[pos + 45],
        ]) as u64;

        let name_start = pos + 46;
        let name_end = name_start + name_len;
        if name_end + extra_len + comment_len > cd_buf.len() {
            return Err("Truncated zip central directory entry".into());
        }
        let raw_name = String::from_utf8_lossy(&cd_buf[name_start..name_end]).into_owned();
        pos = name_end + extra_len + comment_len;

        // Reject Unix symlinks stored inside ZIP
        let unix_mode = (ext_attr >> 16) & 0o170000;
        if unix_mode == 0o120000 {
            return Err(format!("Symlink entries are forbidden in zip: {raw_name}"));
        }

        let is_dir_entry = raw_name.ends_with('/') || raw_name.ends_with('\\');
        let Some(rel_path) = validate_zip_rel_path(&raw_name)? else {
            continue;
        };
        let out_path = dest_dir.join(&rel_path);
        if is_dir_entry {
            fs::create_dir_all(&out_path).map_err(|e| e.to_string())?;
            continue;
        }

        if total_extracted_bytes.saturating_add(uncomp_size) > MAX_EXTRACTED_BYTES {
            return Err("Zip extracted size exceeds safety limit".into());
        }

        // Read Local File Header to locate exact compressed payload start
        if local_offset + 30 > file_len {
            return Err("Corrupt zip local header offset".into());
        }
        file.seek(SeekFrom::Start(local_offset))
            .map_err(|e| e.to_string())?;
        let mut lfh = [0u8; 30];
        file.read_exact(&mut lfh).map_err(|e| e.to_string())?;
        if &lfh[0..4] != b"PK\x03\x04" {
            return Err("Invalid zip local file header".into());
        }
        let lfh_name_len = u16::from_le_bytes([lfh[26], lfh[27]]) as u64;
        let lfh_extra_len = u16::from_le_bytes([lfh[28], lfh[29]]) as u64;
        let data_offset = local_offset + 30 + lfh_name_len + lfh_extra_len;
        if data_offset.saturating_add(comp_size) > file_len {
            return Err("Zip entry payload out of bounds".into());
        }

        if let Some(parent) = out_path.parent() {
            fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        file.seek(SeekFrom::Start(data_offset))
            .map_err(|e| e.to_string())?;

        let mut out_fh = File::create(&out_path).map_err(|e| e.to_string())?;
        let mut hasher = crc32fast::Hasher::new();
        let mut written = 0u64;
        let mut buf = vec![0u8; 64 * 1024];

        match method {
            0 => {
                // Stored
                let mut limited = (&file).take(comp_size);
                loop {
                    let n = limited.read(&mut buf).map_err(|e| e.to_string())?;
                    if n == 0 {
                        break;
                    }
                    written += n as u64;
                    if total_extracted_bytes + written > MAX_EXTRACTED_BYTES {
                        return Err("Zip extracted size exceeds safety limit".into());
                    }
                    hasher.update(&buf[..n]);
                    out_fh.write_all(&buf[..n]).map_err(|e| e.to_string())?;
                }
            }
            8 => {
                // Deflate
                let limited = (&file).take(comp_size);
                let mut decoder = DeflateDecoder::new(limited);
                loop {
                    let n = decoder.read(&mut buf).map_err(|e| format!("deflate error: {e}"))?;
                    if n == 0 {
                        break;
                    }
                    written += n as u64;
                    if total_extracted_bytes + written > MAX_EXTRACTED_BYTES {
                        return Err("Zip extracted size exceeds safety limit".into());
                    }
                    hasher.update(&buf[..n]);
                    out_fh.write_all(&buf[..n]).map_err(|e| e.to_string())?;
                }
            }
            other => return Err(format!("Unsupported zip compression method: {other}")),
        }
        out_fh.flush().map_err(|e| e.to_string())?;

        if written != uncomp_size || hasher.finalize() != expected_crc {
            return Err(format!("Zip CRC/size mismatch on {raw_name}"));
        }
        total_extracted_bytes += written;
        extracted_files += 1;
    }

    Ok(extracted_files)
}

#[derive(Deserialize)]
struct GitHubReleaseSummary {
    draft: Option<bool>,
    html_url: Option<String>,
    #[serde(default)]
    assets: Vec<GitHubAssetSummary>,
}

#[derive(Deserialize)]
struct GitHubAssetSummary {
    name: String,
    browser_download_url: String,
}

#[derive(Default)]
struct ExtensionStateInner {
    downloading: bool,
    downloaded: u64,
    total_bytes: u64,
    error: Option<String>,
    latest: Option<LiveCamExtensionManifest>,
}

/// Manages on-demand Windows LiveCam Electron extension hosted on GitHub Releases (DG-5).
#[derive(Clone)]
pub struct ExtensionManager {
    user_data: PathBuf,
    client: reqwest::Client,
    inner: Arc<Mutex<ExtensionStateInner>>,
}

impl ExtensionManager {
    pub fn new(user_data: PathBuf, client: reqwest::Client) -> Self {
        Self {
            user_data,
            client,
            inner: Arc::new(Mutex::new(ExtensionStateInner::default())),
        }
    }

    pub fn read_installed_receipt(&self) -> Option<ExtensionReceipt> {
        let dir = livecam_install_dir(&self.user_data);
        let raw = fs::read_to_string(dir.join("receipt.json")).ok()?;
        let rec: ExtensionReceipt = serde_json::from_str(&raw).ok()?;
        if rec.protocol_version == LIVECAM_PROTOCOL_VERSION {
            Some(rec)
        } else {
            None
        }
    }

    pub fn status(&self) -> LiveCamExtensionStatus {
        let receipt = self.read_installed_receipt();
        let inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        LiveCamExtensionStatus {
            supported: cfg!(target_os = "windows"),
            protocol_version: LIVECAM_PROTOCOL_VERSION,
            installed: receipt.is_some(),
            version: receipt.map(|r| r.version),
            install_dir: livecam_install_dir(&self.user_data)
                .to_string_lossy()
                .into_owned(),
            downloading: inner.downloading,
            downloaded: inner.downloaded,
            total_bytes: inner.total_bytes,
            error: inner.error.clone(),
            latest: inner.latest.clone(),
        }
    }

    /// Query GitHub Releases for the latest compatible LiveCam extension manifest.
    pub async fn check_latest(
        &self,
        releases_api_override: Option<&str>,
    ) -> Result<Option<LiveCamExtensionManifest>, String> {
        let repo = &about_meta().repository;
        if releases_api_override.is_none() && repo.visibility != "public" {
            return Ok(None);
        }
        let endpoint = releases_api_override.map(str::to_string).unwrap_or_else(|| {
            format!(
                "https://api.github.com/repos/{}/{}/releases?per_page=10",
                repo.owner, repo.name
            )
        });
        let res = self
            .client
            .get(&endpoint)
            .timeout(REQUEST_TIMEOUT)
            .header("Accept", "application/vnd.github+json")
            .header("User-Agent", format!("{}/{}", repo.name, app_version()))
            .header("X-GitHub-Api-Version", "2022-11-28")
            .send()
            .await
            .map_err(|e| e.to_string())?;
        if !res.status().is_success() {
            return Err(format!("HTTP {}", res.status().as_u16()));
        }
        let releases: Vec<GitHubReleaseSummary> = res.json().await.map_err(|e| e.to_string())?;

        for rel in releases {
            if rel.draft == Some(true) {
                continue;
            }
            let Some(asset) = rel
                .assets
                .iter()
                .find(|a| a.name == LIVECAM_MANIFEST_ASSET_NAME)
            else {
                continue;
            };
            if releases_api_override.is_none()
                && !is_safe_github_download_url(&asset.browser_download_url, &repo.url)
            {
                continue;
            }
            let m_res = self
                .client
                .get(&asset.browser_download_url)
                .timeout(REQUEST_TIMEOUT)
                .send()
                .await
                .map_err(|e| e.to_string())?;
            if !m_res.status().is_success() {
                continue;
            }
            let Ok(mut manifest) = m_res.json::<LiveCamExtensionManifest>().await else {
                continue;
            };
            if manifest.protocol_version != LIVECAM_PROTOCOL_VERSION {
                continue;
            }
            if compare_semver(app_version(), &manifest.min_app_version) == Some(Ordering::Less) {
                continue;
            }
            if releases_api_override.is_none()
                && !is_safe_github_download_url(&manifest.download_url, &repo.url)
            {
                continue;
            }
            manifest.release_url = Some(safe_release_url(
                rel.html_url.as_deref(),
                &repo.url,
                &repo.releases_url,
            ));
            {
                let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
                inner.latest = Some(manifest.clone());
            }
            return Ok(Some(manifest));
        }

        Ok(None)
    }

    /// Download, verify SHA-256, safely extract ZIP into staging, and atomically install.
    pub async fn install(
        &self,
        manifest_override: Option<LiveCamExtensionManifest>,
        allow_non_github_url_for_test: bool,
    ) -> Result<LiveCamExtensionStatus, String> {
        let manifest = match manifest_override {
            Some(m) => m,
            None => {
                let cached = {
                    self.inner
                        .lock()
                        .unwrap_or_else(|e| e.into_inner())
                        .latest
                        .clone()
                };
                match cached {
                    Some(m) => m,
                    None => self
                        .check_latest(None)
                        .await?
                        .ok_or_else(|| "No compatible LiveCam extension release found".to_string())?,
                }
            }
        };

        if manifest.protocol_version != LIVECAM_PROTOCOL_VERSION {
            return Err("Incompatible LiveCam extension protocol version".into());
        }
        if compare_semver(app_version(), &manifest.min_app_version) == Some(Ordering::Less) {
            return Err("Please update VRC Photo Atelier before installing this LiveCam extension".into());
        }
        if !allow_non_github_url_for_test
            && !is_safe_github_download_url(&manifest.download_url, &about_meta().repository.url)
        {
            return Err("Untrusted LiveCam extension download URL".into());
        }

        {
            let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            if inner.downloading {
                return Err("Extension download already running".into());
            }
            inner.downloading = true;
            inner.downloaded = 0;
            inner.total_bytes = manifest.size;
            inner.error = None;
        }

        let ext_root = livecam_extensions_root(&self.user_data);
        let install_dir = livecam_install_dir(&self.user_data);
        let archive_path = ext_root.join(format!("livecam-v{}-{}.zip", manifest.protocol_version, manifest.version));
        let staging_dir = ext_root.join(format!("v{}.{}.staging", manifest.protocol_version, Uuid::new_v4()));

        let res: Result<(), String> = async {
            fs::create_dir_all(&ext_root).map_err(|e| e.to_string())?;
            let inner_ref = Arc::clone(&self.inner);
            download_file_verified(
                &self.client,
                &manifest.download_url,
                &archive_path,
                manifest.size,
                &manifest.sha256,
                move |delta| {
                    let mut inner = inner_ref.lock().unwrap_or_else(|e| e.into_inner());
                    inner.downloaded += delta;
                },
            )
            .await?;

            let arch_for_extract = archive_path.clone();
            let stage_for_extract = staging_dir.clone();
            tokio::task::spawn_blocking(move || extract_zip_safely(&arch_for_extract, &stage_for_extract))
                .await
                .map_err(|e| e.to_string())??;

            let receipt = ExtensionReceipt {
                protocol_version: manifest.protocol_version,
                version: manifest.version.clone(),
                sha256: manifest.sha256.clone(),
                installed_at: OffsetDateTime::now_utc()
                    .format(&Rfc3339)
                    .unwrap_or_default(),
                asset_name: Some(manifest.asset_name.clone()),
            };
            let receipt_json = serde_json::to_vec_pretty(&receipt).map_err(|e| e.to_string())?;
            fs::write(staging_dir.join("receipt.json"), receipt_json).map_err(|e| e.to_string())?;

            // Atomic directory swap (move previous aside first so failure rolls back cleanly)
            let backup_dir = ext_root.join(format!("v{}.{}.old", manifest.protocol_version, Uuid::new_v4()));
            let had_prev = install_dir.exists();
            if had_prev {
                fs::rename(&install_dir, &backup_dir).map_err(|e| e.to_string())?;
            }
            if let Err(err) = fs::rename(&staging_dir, &install_dir) {
                if had_prev {
                    let _ = fs::rename(&backup_dir, &install_dir);
                }
                return Err(err.to_string());
            }
            if had_prev {
                let _ = fs::remove_dir_all(&backup_dir);
            }
            let _ = fs::remove_file(&archive_path);
            Ok(())
        }
        .await;

        if res.is_err() {
            let _ = fs::remove_dir_all(&staging_dir);
        }

        {
            let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            inner.downloading = false;
            if let Err(ref err) = res {
                inner.error = Some(err.clone());
            }
        }
        res?;
        Ok(self.status())
    }

    pub fn remove(&self) -> Result<LiveCamExtensionStatus, String> {
        {
            let inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            if inner.downloading {
                return Err("Extension download already running".into());
            }
        }
        let dir = livecam_install_dir(&self.user_data);
        match fs::remove_dir_all(&dir) {
            Ok(()) => {}
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => {}
            Err(err) => return Err(err.to_string()),
        }
        Ok(self.status())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use flate2::write::DeflateEncoder;
    use flate2::Compression;
    use sha2::{Digest, Sha256};
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    /// Minimal ZIP builder for unit tests (supports method 0 Stored and method 8 Deflate).
    fn build_test_zip(entries: &[(&str, &[u8], u16)]) -> Vec<u8> {
        let mut out = Vec::new();
        let mut cd = Vec::new();
        for &(name, data, method) in entries {
            let crc = crc32fast::hash(data);
            let comp = if method == 8 {
                let mut enc = DeflateEncoder::new(Vec::new(), Compression::default());
                enc.write_all(data).unwrap();
                enc.finish().unwrap()
            } else {
                data.to_vec()
            };
            let local_offset = out.len() as u32;
            let name_bytes = name.as_bytes();
            // Local file header
            out.extend_from_slice(b"PK\x03\x04");
            out.extend_from_slice(&20u16.to_le_bytes());
            out.extend_from_slice(&0u16.to_le_bytes());
            out.extend_from_slice(&method.to_le_bytes());
            out.extend_from_slice(&0u16.to_le_bytes());
            out.extend_from_slice(&0u16.to_le_bytes());
            out.extend_from_slice(&crc.to_le_bytes());
            out.extend_from_slice(&(comp.len() as u32).to_le_bytes());
            out.extend_from_slice(&(data.len() as u32).to_le_bytes());
            out.extend_from_slice(&(name_bytes.len() as u16).to_le_bytes());
            out.extend_from_slice(&0u16.to_le_bytes());
            out.extend_from_slice(name_bytes);
            out.extend_from_slice(&comp);

            // Central directory entry
            cd.extend_from_slice(b"PK\x01\x02");
            cd.extend_from_slice(&20u16.to_le_bytes());
            cd.extend_from_slice(&20u16.to_le_bytes());
            cd.extend_from_slice(&0u16.to_le_bytes());
            cd.extend_from_slice(&method.to_le_bytes());
            cd.extend_from_slice(&0u16.to_le_bytes());
            cd.extend_from_slice(&0u16.to_le_bytes());
            cd.extend_from_slice(&crc.to_le_bytes());
            cd.extend_from_slice(&(comp.len() as u32).to_le_bytes());
            cd.extend_from_slice(&(data.len() as u32).to_le_bytes());
            cd.extend_from_slice(&(name_bytes.len() as u16).to_le_bytes());
            cd.extend_from_slice(&0u16.to_le_bytes());
            cd.extend_from_slice(&0u16.to_le_bytes());
            cd.extend_from_slice(&0u16.to_le_bytes());
            cd.extend_from_slice(&0u16.to_le_bytes());
            cd.extend_from_slice(&0u32.to_le_bytes());
            cd.extend_from_slice(&local_offset.to_le_bytes());
            cd.extend_from_slice(name_bytes);
        }
        let cd_offset = out.len() as u32;
        let cd_size = cd.len() as u32;
        out.extend_from_slice(&cd);
        // EOCD
        out.extend_from_slice(b"PK\x05\x06");
        out.extend_from_slice(&0u16.to_le_bytes());
        out.extend_from_slice(&0u16.to_le_bytes());
        out.extend_from_slice(&(entries.len() as u16).to_le_bytes());
        out.extend_from_slice(&(entries.len() as u16).to_le_bytes());
        out.extend_from_slice(&cd_size.to_le_bytes());
        out.extend_from_slice(&cd_offset.to_le_bytes());
        out.extend_from_slice(&0u16.to_le_bytes());
        out
    }

    #[test]
    fn zip_extractor_blocks_zip_slip_traversal() {
        let dir = std::env::temp_dir().join(format!("vrcpa-zipslip-test-{}", Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        let bad_zip = dir.join("evil.zip");
        fs::write(&bad_zip, build_test_zip(&[("../escaped.txt", b"boom", 0)])).unwrap();
        let out_dir = dir.join("dest");
        assert!(extract_zip_safely(&bad_zip, &out_dir).is_err());
        assert!(!dir.join("escaped.txt").exists());
        let _ = fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn downloads_verifies_extracts_and_removes_livecam_extension() {
        let zip_bytes = build_test_zip(&[
            ("bin/VRCPA-LiveCam.txt", b"helper-binary-placeholder", 8),
            ("manifest.txt", b"stored-entry-content", 0),
        ]);
        let sha = crate::optional_models::hex_lower(&Sha256::digest(&zip_bytes));

        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let zip_clone = zip_bytes.clone();
        let server = tokio::spawn(async move {
            let (mut sock, _) = listener.accept().await.unwrap();
            let mut req_buf = vec![0u8; 4096];
            let _ = sock.read(&mut req_buf).await;
            let head = format!(
                "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                zip_clone.len()
            );
            sock.write_all(head.as_bytes()).await.unwrap();
            sock.write_all(&zip_clone).await.unwrap();
        });

        let ud = std::env::temp_dir().join(format!("vrcpa-ext-test-{}", Uuid::new_v4()));
        let client = reqwest::Client::builder().no_proxy().build().unwrap();
        let mgr = ExtensionManager::new(ud.clone(), client);
        assert!(!mgr.status().installed);

        let manifest = LiveCamExtensionManifest {
            protocol_version: LIVECAM_PROTOCOL_VERSION,
            version: "1.0.0".into(),
            min_app_version: "1.0.0".into(),
            asset_name: "vrcpa-livecam-win-x64.zip".into(),
            download_url: format!("http://{addr}/livecam.zip"),
            size: zip_bytes.len() as u64,
            sha256: sha,
            release_url: None,
        };

        // Untrusted non-GitHub URL rejected unless test override enabled
        assert!(mgr.install(Some(manifest.clone()), false).await.is_err());

        // Safe URL check verifies GitHub Releases allowlist
        assert!(is_safe_github_download_url(
            "https://github.com/VRCPA/VRC-Photo-Atelier/releases/download/v1.0.5/livecam.zip",
            "https://github.com/VRCPA/VRC-Photo-Atelier"
        ));
        assert!(!is_safe_github_download_url(
            "https://evil.example/VRCPA/VRC-Photo-Atelier/releases/download/v1.0.5/livecam.zip",
            "https://github.com/VRCPA/VRC-Photo-Atelier"
        ));

        let st = mgr.install(Some(manifest), true).await.unwrap();
        server.await.unwrap();

        assert!(st.installed);
        assert_eq!(st.version.as_deref(), Some("1.0.0"));
        assert_eq!(
            fs::read(livecam_install_dir(&ud).join("bin/VRCPA-LiveCam.txt")).unwrap(),
            b"helper-binary-placeholder"
        );
        assert_eq!(
            fs::read(livecam_install_dir(&ud).join("manifest.txt")).unwrap(),
            b"stored-entry-content"
        );

        let after_rm = mgr.remove().unwrap();
        assert!(!after_rm.installed);
        let _ = fs::remove_dir_all(&ud);
    }
}
