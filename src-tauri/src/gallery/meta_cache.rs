use crate::brand::brand;
use crate::gallery::sidecar::SidecarStat;
use crate::gallery::{
    mtime_ms, path_key, PhotoMetaPatch, SidecarSummary, StorageAmount, VrcMeta, WorkspaceEntry,
};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha1::{Digest, Sha1};
use std::collections::{HashMap, HashSet, VecDeque};
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Instant, SystemTime, UNIX_EPOCH};
use uuid::Uuid;

pub const FORMAT_VERSION: u32 = 1;
pub const PARSER_VERSION: u32 = 2;
pub const MAX_CACHED_STORES: usize = 2;
pub const MAX_DISK_CACHE_BYTES: u64 = 256 * 1024 * 1024;
const MAX_RETIRED_REVISIONS: usize = 4096;
const MAGIC: &[u8; 8] = b"VRCPAM01";
const MAX_AGE_MS: f64 = 90.0 * 86_400_000.0;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CacheRecord {
    pub rel: String,
    pub size: u64,
    pub mtime: f64,
    pub status: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub width: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub height: Option<u32>,
    pub vrc: Option<VrcMeta>,
    pub sidecar: Option<SidecarSummary>,
    pub sidecar_size: Option<u64>,
    pub sidecar_mtime: Option<f64>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CachePrediction {
    pub rel: String,
    pub name: String,
    pub size: u64,
    pub mtime: f64,
    pub has_sidecar: bool,
    pub meta: PhotoMetaPatch,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(untagged)]
enum DeltaEntry {
    Deleted { rel: String, deleted: bool },
    Record(CacheRecord),
}

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StoreStats {
    pub hits: u64,
    pub reads: u64,
    pub sidecar_stats: u64,
    pub load_ms: f64,
}

#[derive(Debug, Clone, Default)]
pub struct ClearResult {
    pub count: u64,
    pub bytes: u64,
    pub failed: u64,
}

fn valid_rel(rel: &str) -> bool {
    !rel.is_empty()
        && !Path::new(rel).is_absolute()
        && !rel.split(['/', '\\']).any(|part| part.is_empty() || part == "..")
}

fn valid_record(rec: &CacheRecord) -> bool {
    valid_rel(&rec.rel)
        && rec.status == "ready"
        && rec.mtime.is_finite()
        && match (rec.sidecar_size, rec.sidecar_mtime) {
            (None, None) => true,
            (Some(_), Some(m)) => m.is_finite(),
            _ => false,
        }
}

pub fn as_patch(rec: &CacheRecord) -> PhotoMetaPatch {
    PhotoMetaPatch {
        rel: rec.rel.clone(),
        size: rec.size,
        mtime: rec.mtime,
        status: rec.status.clone(),
        width: rec.width,
        height: rec.height,
        vrc: rec.vrc.clone(),
        sidecar: rec.sidecar.clone(),
        error: None,
    }
}

pub fn prediction(rec: &CacheRecord) -> CachePrediction {
    let name = rec
        .rel
        .rsplit(['/', '\\'])
        .next()
        .unwrap_or(&rec.rel)
        .to_string();
    CachePrediction {
        rel: rec.rel.clone(),
        name,
        size: rec.size,
        mtime: rec.mtime,
        has_sidecar: rec.sidecar_mtime.is_some(),
        meta: as_patch(rec),
    }
}

pub fn decode_records(
    buffer: &[u8],
    parser_version: u32,
) -> Result<(HashMap<String, CacheRecord>, Vec<String>, usize), String> {
    if buffer.len() < 24 || &buffer[0..8] != MAGIC {
        return Err("Cache version".into());
    }
    let fmt = u32::from_le_bytes([buffer[8], buffer[9], buffer[10], buffer[11]]);
    let pv = u32::from_le_bytes([buffer[12], buffer[13], buffer[14], buffer[15]]);
    if fmt != FORMAT_VERSION || pv != parser_version {
        return Err("Cache version".into());
    }
    let count = u32::from_le_bytes([buffer[16], buffer[17], buffer[18], buffer[19]]) as usize;
    let length = u32::from_le_bytes([buffer[20], buffer[21], buffer[22], buffer[23]]) as usize;
    if 24 + length > buffer.len() {
        return Err("Cache length".into());
    }
    let base: Vec<CacheRecord> =
        serde_json::from_slice(&buffer[24..24 + length]).map_err(|_| "Cache records".to_string())?;
    if base.len() != count || !base.iter().all(valid_record) {
        return Err("Cache records".into());
    }
    let mut records = HashMap::with_capacity(base.len());
    let mut insertion_order = Vec::with_capacity(base.len());
    for rec in base {
        if !records.contains_key(&rec.rel) {
            insertion_order.push(rec.rel.clone());
        }
        records.insert(rec.rel.clone(), rec);
    }

    let mut appended = 0usize;
    let mut offset = 24 + length;
    while offset < buffer.len() {
        if offset + 8 > buffer.len() {
            return Err("Cache frame".into());
        }
        let bytes =
            u32::from_le_bytes([buffer[offset], buffer[offset + 1], buffer[offset + 2], buffer[offset + 3]])
                as usize;
        let entries = u32::from_le_bytes([
            buffer[offset + 4],
            buffer[offset + 5],
            buffer[offset + 6],
            buffer[offset + 7],
        ]) as usize;
        offset += 8;
        if offset + bytes > buffer.len() {
            return Err("Cache frame length".into());
        }
        let changes: Vec<Value> = serde_json::from_slice(&buffer[offset..offset + bytes])
            .map_err(|_| "Cache frame record".to_string())?;
        offset += bytes;
        if changes.len() != entries {
            return Err("Cache frame count".into());
        }
        for item in changes {
            if item.get("deleted").and_then(Value::as_bool) == Some(true) {
                let rel = item
                    .get("rel")
                    .and_then(Value::as_str)
                    .ok_or_else(|| "Cache frame record".to_string())?;
                if !valid_rel(rel) {
                    return Err("Cache frame record".into());
                }
                records.remove(rel);
            } else {
                let rec: CacheRecord =
                    serde_json::from_value(item).map_err(|_| "Cache frame record".to_string())?;
                if !valid_record(&rec) {
                    return Err("Cache frame record".into());
                }
                if !records.contains_key(&rec.rel) {
                    insertion_order.push(rec.rel.clone());
                }
                records.insert(rec.rel.clone(), rec);
            }
        }
        appended += entries;
    }

    insertion_order.retain(|rel| records.contains_key(rel));
    Ok((records, insertion_order, appended))
}

fn store_key(root: &Path) -> String {
    // Match Node's `path.resolve(root).toLowerCase()` so Electron cache files are reused verbatim.
    let abs = if root.is_absolute() {
        crate::gallery::strip_verbatim(root)
    } else {
        std::env::current_dir()
            .map(|cwd| cwd.join(root))
            .unwrap_or_else(|_| root.to_path_buf())
    };
    let s = abs.to_string_lossy();
    s.to_lowercase()
}

fn sha1_hex(input: &str) -> String {
    let mut hasher = Sha1::new();
    hasher.update(input.as_bytes());
    let digest = hasher.finalize();
    let mut out = String::with_capacity(40);
    for b in digest {
        out.push_str(&format!("{b:02x}"));
    }
    out
}

fn is_cache_bin_or_tmp(name: &str) -> bool {
    if let Some(stem) = name.strip_suffix(".bin") {
        return stem.len() == 40 && stem.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'));
    }
    if let Some(idx) = name.find(".bin.") {
        let stem = &name[..idx];
        return name.ends_with(".tmp")
            && stem.len() == 40
            && stem.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'));
    }
    false
}

struct WorkspaceStore {
    file: PathBuf,
    records: HashMap<String, CacheRecord>,
    insertion_order: Vec<String>,
    pending: HashMap<String, DeltaEntry>,
    appended: usize,
    exists: bool,
    order: Option<HashMap<String, usize>>,
    revisions: HashMap<String, u64>,
    retired: HashMap<String, u64>,
    retired_fifo: VecDeque<String>,
    stats: StoreStats,
}

impl WorkspaceStore {
    fn current_revision(&self, rel: &str) -> u64 {
        self.revisions
            .get(rel)
            .or_else(|| self.retired.get(rel))
            .copied()
            .unwrap_or(0)
    }

    fn remember_retired(&mut self, rel: &str, rev: u64) {
        if self.retired.contains_key(rel) {
            self.retired_fifo.retain(|r| r != rel);
        }
        self.retired.insert(rel.to_string(), rev);
        self.retired_fifo.push_back(rel.to_string());
        while self.retired.len() > MAX_RETIRED_REVISIONS {
            if let Some(oldest) = self.retired_fifo.pop_front() {
                self.retired.remove(&oldest);
            }
        }
    }

    fn retire_revision(&mut self, rel: &str) {
        let next = self.current_revision(rel) + 1;
        self.remember_retired(rel, next);
        self.revisions.remove(rel);
        if self.records.remove(rel).is_some() {
            self.pending.insert(
                rel.to_string(),
                DeltaEntry::Deleted {
                    rel: rel.to_string(),
                    deleted: true,
                },
            );
        }
    }

    fn bump_revision(&mut self, rel: &str) -> u64 {
        let next = self.current_revision(rel) + 1;
        self.retired.remove(rel);
        self.revisions.insert(rel.to_string(), next);
        next
    }

    fn flush(&mut self, directory: &Path, parser_version: u32, compact: bool) -> Result<(), String> {
        if !compact && self.pending.is_empty() {
            return Ok(());
        }
        let changes: Vec<DeltaEntry> = self.pending.drain().map(|(_, v)| v).collect();
        let res = (|| -> Result<(), String> {
            fs::create_dir_all(directory).map_err(|e| e.to_string())?;
            let threshold = ((self.records.len() as f64) * 0.3).max(1.0);
            let need_compact =
                compact || !self.exists || ((self.appended + changes.len()) as f64) > threshold;
            if need_compact {
                let mut recs: Vec<&CacheRecord> = self.records.values().collect();
                if let Some(order) = &self.order {
                    recs.sort_by_key(|r| order.get(&r.rel).copied().unwrap_or(usize::MAX));
                } else {
                    let pos: HashMap<&str, usize> = self
                        .insertion_order
                        .iter()
                        .enumerate()
                        .map(|(i, r)| (r.as_str(), i))
                        .collect();
                    recs.sort_by_key(|r| pos.get(r.rel.as_str()).copied().unwrap_or(usize::MAX));
                }
                let payload = serde_json::to_vec(&recs).map_err(|e| e.to_string())?;
                let mut buf = Vec::with_capacity(24 + payload.len());
                buf.extend_from_slice(MAGIC);
                buf.extend_from_slice(&FORMAT_VERSION.to_le_bytes());
                buf.extend_from_slice(&parser_version.to_le_bytes());
                buf.extend_from_slice(&(recs.len() as u32).to_le_bytes());
                buf.extend_from_slice(&(payload.len() as u32).to_le_bytes());
                buf.extend_from_slice(&payload);

                let tmp = PathBuf::from(format!("{}.{}.tmp", self.file.display(), Uuid::new_v4()));
                let write_res = fs::write(&tmp, &buf).and_then(|_| fs::rename(&tmp, &self.file));
                if let Err(err) = write_res {
                    let _ = fs::remove_file(&tmp);
                    return Err(err.to_string());
                }
                self.appended = 0;
                self.exists = true;
            } else {
                let payload = serde_json::to_vec(&changes).map_err(|e| e.to_string())?;
                let mut frame = Vec::with_capacity(8 + payload.len());
                frame.extend_from_slice(&(payload.len() as u32).to_le_bytes());
                frame.extend_from_slice(&(changes.len() as u32).to_le_bytes());
                frame.extend_from_slice(&payload);
                let mut f = OpenOptions::new()
                    .append(true)
                    .open(&self.file)
                    .map_err(|e| e.to_string())?;
                f.write_all(&frame).map_err(|e| e.to_string())?;
                self.appended += changes.len();
            }
            Ok(())
        })();

        if res.is_err() {
            self.exists = false;
            for entry in changes {
                let rel = match &entry {
                    DeltaEntry::Deleted { rel, .. } => rel.clone(),
                    DeltaEntry::Record(r) => r.rel.clone(),
                };
                self.pending.entry(rel).or_insert(entry);
            }
        }
        res
    }
}

struct MetaCacheInner {
    stores: HashMap<String, WorkspaceStore>,
    lru: VecDeque<String>,
}

/// 100% binary-compatible Rust implementation of `electron/indexer/meta-cache.cjs` (`VRCPAM01`).
pub struct MetaCache {
    directory: PathBuf,
    parser_version: u32,
    max_disk_bytes: u64,
    max_stores: usize,
    inner: Mutex<MetaCacheInner>,
}

impl MetaCache {
    pub fn new(directory: PathBuf) -> Self {
        Self::with_options(directory, PARSER_VERSION, MAX_DISK_CACHE_BYTES, MAX_CACHED_STORES)
    }

    pub fn with_options(
        directory: PathBuf,
        parser_version: u32,
        max_disk_bytes: u64,
        max_stores: usize,
    ) -> Self {
        Self {
            directory,
            parser_version,
            max_disk_bytes,
            max_stores: max_stores.max(1),
            inner: Mutex::new(MetaCacheInner {
                stores: HashMap::new(),
                lru: VecDeque::new(),
            }),
        }
    }

    fn ensure_loaded<'a>(
        &self,
        inner: &'a mut MetaCacheInner,
        root: &Path,
    ) -> &'a mut WorkspaceStore {
        let key = store_key(root);
        if inner.stores.contains_key(&key) {
            inner.lru.retain(|k| k != &key);
            inner.lru.push_back(key.clone());
            return inner.stores.get_mut(&key).unwrap();
        }

        let started = Instant::now();
        let file = self.directory.join(format!("{}.bin", sha1_hex(&key)));
        let mut store = WorkspaceStore {
            file: file.clone(),
            records: HashMap::new(),
            insertion_order: Vec::new(),
            pending: HashMap::new(),
            appended: 0,
            exists: false,
            order: None,
            revisions: HashMap::new(),
            retired: HashMap::new(),
            retired_fifo: VecDeque::new(),
            stats: StoreStats::default(),
        };
        if let Ok(bytes) = fs::read(&file) {
            match decode_records(&bytes, self.parser_version) {
                Ok((recs, order, appended)) => {
                    store.records = recs;
                    store.insertion_order = order;
                    store.appended = appended;
                    store.exists = true;
                    // Best-effort touch mtime for LRU disk retention
                    if let Ok(f) = OpenOptions::new().write(true).open(&file) {
                        let _ = f.set_modified(SystemTime::now());
                    }
                }
                Err(_) => {
                    let _ = fs::remove_file(&file);
                }
            }
        }
        store.stats.load_ms = started.elapsed().as_secs_f64() * 1000.0;

        inner.stores.insert(key.clone(), store);
        inner.lru.push_back(key.clone());

        while inner.stores.len() > self.max_stores {
            let Some(evict_key) = inner.lru.pop_front() else {
                break;
            };
            if evict_key == key {
                inner.lru.push_back(evict_key);
                break;
            }
            if let Some(mut old) = inner.stores.remove(&evict_key) {
                let _ = old.flush(&self.directory, self.parser_version, false);
            }
        }

        inner.stores.get_mut(&key).unwrap()
    }

    pub fn entries(&self, root: &Path, limit: Option<usize>) -> Vec<CachePrediction> {
        let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        let store = self.ensure_loaded(&mut inner, root);
        let iter = store
            .insertion_order
            .iter()
            .filter_map(|rel| store.records.get(rel))
            .map(prediction);
        match limit {
            Some(lim) => iter.take(lim).collect(),
            None => iter.collect(),
        }
    }

    pub fn check(
        &self,
        root: &Path,
        entries: &[WorkspaceEntry],
    ) -> (Vec<PhotoMetaPatch>, Vec<WorkspaceEntry>) {
        let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        let store = self.ensure_loaded(&mut inner, root);
        let sidecar_ext = &brand().sidecar_ext;
        let mut hits = Vec::new();
        let mut misses = Vec::new();

        for entry in entries {
            let rec_opt = store.records.get(&entry.rel).cloned();
            let mut hit = rec_opt.as_ref().is_some_and(|r| {
                r.size == entry.size
                    && r.mtime == entry.mtime
                    && r.sidecar_mtime.is_some() == entry.has_sidecar
            });
            if hit && entry.has_sidecar {
                store.stats.sidecar_stats += 1;
                let rec = rec_opt.as_ref().unwrap();
                let side_path = PathBuf::from(format!("{}{}", root.join(&entry.rel).display(), sidecar_ext));
                match fs::metadata(&side_path) {
                    Ok(meta) => {
                        hit = Some(meta.len()) == rec.sidecar_size
                            && Some(mtime_ms(&meta)) == rec.sidecar_mtime;
                    }
                    Err(_) => hit = false,
                }
            }
            if hit {
                store.stats.hits += 1;
                hits.push(as_patch(rec_opt.as_ref().unwrap()));
            } else {
                misses.push(entry.clone());
                if store.records.remove(&entry.rel).is_some() {
                    store.pending.insert(
                        entry.rel.clone(),
                        DeltaEntry::Deleted {
                            rel: entry.rel.clone(),
                            deleted: true,
                        },
                    );
                }
            }
        }
        (hits, misses)
    }

    pub fn current_revision(&self, root: &Path, rel: &str) -> u64 {
        let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        let store = self.ensure_loaded(&mut inner, root);
        store.stats.reads += 1;
        store.current_revision(rel)
    }

    pub fn bump_revision(&self, root: &Path, rel: &str) -> u64 {
        let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        let store = self.ensure_loaded(&mut inner, root);
        store.bump_revision(rel)
    }

    pub fn get_record(&self, root: &Path, rel: &str) -> Option<CacheRecord> {
        let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        let store = self.ensure_loaded(&mut inner, root);
        store.records.get(rel).cloned()
    }

    pub fn put(
        &self,
        root: &Path,
        patch: &PhotoMetaPatch,
        side: Option<SidecarStat>,
        expected_revision: Option<u64>,
    ) {
        let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        let store = self.ensure_loaded(&mut inner, root);
        if let Some(rev) = expected_revision {
            if rev != store.current_revision(&patch.rel) {
                return;
            }
        }
        if patch.status != "ready" {
            if store.records.remove(&patch.rel).is_some() {
                store.pending.insert(
                    patch.rel.clone(),
                    DeltaEntry::Deleted {
                        rel: patch.rel.clone(),
                        deleted: true,
                    },
                );
            }
            return;
        }
        let rec = CacheRecord {
            rel: patch.rel.clone(),
            size: patch.size,
            mtime: patch.mtime,
            status: patch.status.clone(),
            width: patch.width,
            height: patch.height,
            vrc: patch.vrc.clone(),
            sidecar: patch.sidecar.clone(),
            sidecar_size: side.map(|s| s.size),
            sidecar_mtime: side.map(|s| s.mtime),
        };
        if !valid_record(&rec) {
            return;
        }
        if !store.records.contains_key(&rec.rel) {
            store.insertion_order.push(rec.rel.clone());
        }
        store.records.insert(rec.rel.clone(), rec.clone());
        store.pending.insert(rec.rel.clone(), DeltaEntry::Record(rec));
    }

    pub fn remove(&self, root: &Path, rel: &str) {
        let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        let store = self.ensure_loaded(&mut inner, root);
        store.retire_revision(rel);
    }

    pub fn reconcile(&self, root: &Path, rels: &[String]) {
        let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        let store = self.ensure_loaded(&mut inner, root);
        let seen: HashSet<&str> = rels.iter().map(String::as_str).collect();
        store.order = Some(
            rels.iter()
                .enumerate()
                .map(|(i, r)| (r.clone(), i))
                .collect(),
        );
        let dead_records: Vec<String> = store
            .records
            .keys()
            .filter(|r| !seen.contains(r.as_str()))
            .cloned()
            .collect();
        for rel in dead_records {
            store.retire_revision(&rel);
        }
        let dead_revs: Vec<String> = store
            .revisions
            .keys()
            .filter(|r| !seen.contains(r.as_str()))
            .cloned()
            .collect();
        for rel in dead_revs {
            store.retire_revision(&rel);
        }
    }

    pub fn flush(&self, compact: bool) -> Result<(), String> {
        let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        let mut last_err = None;
        for store in inner.stores.values_mut() {
            if let Err(e) = store.flush(&self.directory, self.parser_version, compact) {
                last_err = Some(e);
            }
        }
        match last_err {
            Some(e) => Err(e),
            None => Ok(()),
        }
    }

    pub fn cleanup(&self) {
        let active: HashSet<String> = {
            let inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            inner
                .stores
                .values()
                .map(|s| path_key(&s.file))
                .collect()
        };
        let Ok(entries) = fs::read_dir(&self.directory) else {
            return;
        };
        let now_ms = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_millis() as f64)
            .unwrap_or(0.0);
        let mut files = Vec::new();
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().into_owned();
            if !is_cache_bin_or_tmp(&name) {
                continue;
            }
            let path = entry.path();
            let Ok(meta) = fs::metadata(&path) else {
                continue;
            };
            let m = mtime_ms(&meta);
            if now_ms - m > MAX_AGE_MS {
                if !active.contains(&path_key(&path)) {
                    let _ = fs::remove_file(&path);
                }
                continue;
            }
            files.push((path, meta.len(), m));
        }
        let mut total: u64 = files.iter().map(|(_, sz, _)| *sz).sum();
        if total <= self.max_disk_bytes {
            return;
        }
        files.sort_by(|a, b| {
            a.2.partial_cmp(&b.2)
                .unwrap_or(std::cmp::Ordering::Equal)
                .then_with(|| a.0.cmp(&b.0))
        });
        for (path, size, _) in files {
            if total <= self.max_disk_bytes {
                break;
            }
            if active.contains(&path_key(&path)) {
                continue;
            }
            if fs::remove_file(&path).is_ok() {
                total = total.saturating_sub(size);
            }
        }
    }

    pub fn storage_usage(&self) -> Result<StorageAmount, String> {
        let mut total = StorageAmount::default();
        let entries = match fs::read_dir(&self.directory) {
            Ok(rd) => rd,
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => return Ok(total),
            Err(err) => return Err(err.to_string()),
        };
        for entry in entries.flatten() {
            let Ok(ft) = entry.file_type() else { continue };
            if !ft.is_file() {
                continue;
            }
            let name = entry.file_name().to_string_lossy().into_owned();
            if !is_cache_bin_or_tmp(&name) {
                continue;
            }
            let path = entry.path();
            let Ok(buf) = fs::read(&path) else { continue };
            total.bytes += buf.len() as u64;
            if name.ends_with(".bin") {
                if let Ok((recs, _, _)) = decode_records(&buf, self.parser_version) {
                    total.count += recs.len() as u64;
                }
            }
        }
        Ok(total)
    }

    pub fn clear_storage(&self) -> Result<ClearResult, String> {
        {
            let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            inner.stores.clear();
            inner.lru.clear();
        }
        let mut result = ClearResult::default();
        let entries = match fs::read_dir(&self.directory) {
            Ok(rd) => rd,
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => return Ok(result),
            Err(err) => return Err(err.to_string()),
        };
        for entry in entries.flatten() {
            let Ok(ft) = entry.file_type() else { continue };
            if !ft.is_file() {
                continue;
            }
            let name = entry.file_name().to_string_lossy().into_owned();
            if !is_cache_bin_or_tmp(&name) {
                continue;
            }
            let path = entry.path();
            let (count, bytes) = match fs::read(&path) {
                Ok(buf) => {
                    let c = if name.ends_with(".bin") {
                        decode_records(&buf, self.parser_version)
                            .map(|(r, _, _)| r.len() as u64)
                            .unwrap_or(0)
                    } else {
                        0
                    };
                    (c, buf.len() as u64)
                }
                Err(_) => (0, 0),
            };
            match fs::remove_file(&path) {
                Ok(()) => {
                    result.count += count;
                    result.bytes += bytes;
                }
                Err(err) if err.kind() == std::io::ErrorKind::NotFound => {}
                Err(_) => result.failed += 1,
            }
        }
        Ok(result)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_patch(rel: &str, mtime: f64) -> PhotoMetaPatch {
        PhotoMetaPatch {
            rel: rel.into(),
            size: 1234,
            mtime,
            status: "ready".into(),
            width: Some(1920),
            height: Some(1080),
            vrc: None,
            sidecar: None,
            error: None,
        }
    }

    #[test]
    fn binary_vrcpam01_round_trips_deltas_compaction_revisions_and_storage_clear() {
        let dir = std::env::temp_dir().join(format!("vrcpa-metacache-test-{}", Uuid::new_v4()));
        let ws = dir.join("workspace");
        let cache_dir = dir.join("cache");
        fs::create_dir_all(&ws).unwrap();

        let cache = MetaCache::new(cache_dir.clone());
        for i in 0..5 {
            cache.put(&ws, &sample_patch(&format!("p{i}.png"), 1000.0 + i as f64), None, Some(0));
        }
        cache.flush(false).unwrap();

        // Append a small delta frame (< 30% of 5 = 1.5 -> 1 change appends without compacting)
        cache.put(&ws, &sample_patch("p5.png", 2000.0), None, Some(0));
        cache.flush(false).unwrap();

        // Stale revision write is ignored after remove()
        let rev_before = cache.current_revision(&ws, "p0.png");
        cache.remove(&ws, "p0.png");
        cache.put(&ws, &sample_patch("p0.png", 9999.0), None, Some(rev_before));
        cache.flush(true).unwrap();

        // Reload in a brand-new MetaCache instance and verify exact binary read-back
        let reloaded = MetaCache::new(cache_dir.clone());
        let preds = reloaded.entries(&ws, None);
        assert_eq!(preds.len(), 5);
        assert!(!preds.iter().any(|p| p.rel == "p0.png"));
        assert!(preds.iter().any(|p| p.rel == "p5.png"));

        let usage = reloaded.storage_usage().unwrap();
        assert_eq!(usage.count, 5);
        assert!(usage.bytes > 24);

        let cleared = reloaded.clear_storage().unwrap();
        assert_eq!(cleared.count, 5);
        assert_eq!(cleared.failed, 0);
        assert_eq!(reloaded.storage_usage().unwrap().count, 0);

        let _ = fs::remove_dir_all(&dir);
    }
}
