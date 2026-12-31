use crate::brand::brand;
use crate::gallery::meta_cache::{ClearResult, MetaCache};
use crate::gallery::png_head::read_entry;
use crate::gallery::sidecar::{check_sidecar_size, read_sidecar_file, summarize_sidecar};
use crate::gallery::vrc_summary::summarize_vrc;
use crate::gallery::{
    mtime_ms, GalleryVisibleRange, PhotoMetaPatch, StorageAmount, WorkspaceEntry,
};
use serde::Serialize;
use std::collections::{HashMap, HashSet, VecDeque};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

const FLUSH_THROTTLE: Duration = Duration::from_millis(150);
const MAX_PATCH_BATCH: usize = 500;
const LATENCY_WINDOW: usize = 50;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MetaProgress {
    pub done: usize,
    pub total: usize,
    pub errors: usize,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MetaPatchesEvent {
    pub scan_id: String,
    pub patches: Vec<PhotoMetaPatch>,
    pub progress: MetaProgress,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PromotePriority {
    Visible,
    Prefetch,
}

struct SessionState {
    scan_id: String,
    root: PathBuf,
    entries: HashMap<String, WorkspaceEntry>,
    done: HashMap<String, PhotoMetaPatch>,
    outgoing: HashMap<String, PhotoMetaPatch>,
    queue: HashMap<String, WorkspaceEntry>,
    fifo: VecDeque<String>,
    promoted_visible: VecDeque<String>,
    promoted_prefetch: VecDeque<String>,
    promoted_visible_set: HashSet<String>,
    promoted_prefetch_set: HashSet<String>,
    active: usize,
    concurrency: usize,
    latencies_ms: Vec<f64>,
    last_sent: Option<Instant>,
    flush_scheduled: bool,
}

impl SessionState {
    fn new(scan_id: String, root: PathBuf) -> Self {
        Self {
            scan_id,
            root,
            entries: HashMap::new(),
            done: HashMap::new(),
            outgoing: HashMap::new(),
            queue: HashMap::new(),
            fifo: VecDeque::new(),
            promoted_visible: VecDeque::new(),
            promoted_prefetch: VecDeque::new(),
            promoted_visible_set: HashSet::new(),
            promoted_prefetch_set: HashSet::new(),
            active: 0,
            concurrency: 4,
            latencies_ms: Vec::with_capacity(LATENCY_WINDOW),
            last_sent: None,
            flush_scheduled: false,
        }
    }

    fn push_queue(&mut self, entry: WorkspaceEntry) {
        if !self.queue.contains_key(&entry.rel) {
            self.fifo.push_back(entry.rel.clone());
        }
        self.queue.insert(entry.rel.clone(), entry);
    }

    fn promote(&mut self, rel: &str, priority: PromotePriority) {
        self.promoted_visible_set.remove(rel);
        self.promoted_prefetch_set.remove(rel);
        match priority {
            PromotePriority::Visible => {
                if self.promoted_visible_set.insert(rel.to_string()) {
                    self.promoted_visible.push_back(rel.to_string());
                }
            }
            PromotePriority::Prefetch => {
                if self.promoted_prefetch_set.insert(rel.to_string()) {
                    self.promoted_prefetch.push_back(rel.to_string());
                }
            }
        }
    }

    fn next_entry(&mut self, range: &GalleryVisibleRange) -> Option<WorkspaceEntry> {
        for rel in &range.visible {
            if let Some(entry) = self.queue.remove(rel) {
                self.promoted_visible_set.remove(rel);
                self.promoted_prefetch_set.remove(rel);
                return Some(entry);
            }
        }
        while let Some(rel) = self.promoted_visible.pop_front() {
            self.promoted_visible_set.remove(&rel);
            self.promoted_prefetch_set.remove(&rel);
            if let Some(entry) = self.queue.remove(&rel) {
                return Some(entry);
            }
        }
        for rel in &range.prefetch {
            if let Some(entry) = self.queue.remove(rel) {
                self.promoted_visible_set.remove(rel);
                self.promoted_prefetch_set.remove(rel);
                return Some(entry);
            }
        }
        while let Some(rel) = self.promoted_prefetch.pop_front() {
            self.promoted_visible_set.remove(&rel);
            self.promoted_prefetch_set.remove(&rel);
            if let Some(entry) = self.queue.remove(&rel) {
                return Some(entry);
            }
        }
        while let Some(rel) = self.fifo.pop_front() {
            if let Some(entry) = self.queue.remove(&rel) {
                return Some(entry);
            }
        }
        None
    }

    fn record_latency(&mut self, ms: f64) {
        self.latencies_ms.push(ms);
        if self.latencies_ms.len() >= LATENCY_WINDOW {
            self.latencies_ms
                .sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
            let median = self.latencies_ms[self.latencies_ms.len() / 2];
            if median > 15.0 {
                self.concurrency = 1.max(2.min(self.concurrency.saturating_sub(1)));
            } else if median < 3.0 {
                self.concurrency = 8.min(self.concurrency + 1);
            }
            self.latencies_ms.clear();
        }
    }
}

struct IndexerInner {
    session: Option<SessionState>,
    last_range: GalleryVisibleRange,
    on_patches: Option<Arc<dyn Fn(MetaPatchesEvent) + Send + Sync>>,
    cache_resetting: bool,
}

/// In-process Rust metadata indexer replacing Electron's `utilityProcess` indexer.
#[derive(Clone)]
pub struct IndexerService {
    cache: Arc<MetaCache>,
    inner: Arc<Mutex<IndexerInner>>,
}

impl IndexerService {
    pub fn new(cache_dir: PathBuf) -> Self {
        let cache = Arc::new(MetaCache::new(cache_dir));
        let bg = Arc::clone(&cache);
        std::thread::spawn(move || bg.cleanup());
        Self {
            cache,
            inner: Arc::new(Mutex::new(IndexerInner {
                session: None,
                last_range: GalleryVisibleRange {
                    generation: -1,
                    visible: Vec::new(),
                    prefetch: Vec::new(),
                },
                on_patches: None,
                cache_resetting: false,
            })),
        }
    }

    pub fn set_on_patches<F>(&self, cb: F)
    where
        F: Fn(MetaPatchesEvent) + Send + Sync + 'static,
    {
        let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        inner.on_patches = Some(Arc::new(cb));
    }

    /// Initialize session for `scan_id` and return cached predictions packed as JSON string
    /// (matching `ws:cachedEntries` `{ requestId, patchesJson }`).
    pub fn load_cache_packed(&self, scan_id: &str, root: &Path, limit: usize) -> String {
        {
            let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            inner.session = Some(SessionState::new(scan_id.to_string(), root.to_path_buf()));
        }
        let preds = self.cache.entries(root, Some(limit));
        let patches: Vec<PhotoMetaPatch> = preds.into_iter().map(|p| p.meta).collect();
        serde_json::to_string(&patches).unwrap_or_else(|_| "[]".into())
    }

    /// Accept a batch of scanned entries: cache hits emit immediately; misses schedule into Tokio blocking pool.
    pub fn start(&self, scan_id: &str, root: &Path, entries: Vec<WorkspaceEntry>) {
        if entries.is_empty() {
            let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            let need_new = inner
                .session
                .as_ref()
                .is_none_or(|s| s.scan_id != scan_id || s.root != root);
            if need_new {
                inner.session = Some(SessionState::new(scan_id.to_string(), root.to_path_buf()));
            }
            return;
        }

        let fresh: Vec<WorkspaceEntry> = {
            let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            let need_new = inner
                .session
                .as_ref()
                .is_none_or(|s| s.scan_id != scan_id || s.root != root);
            if need_new {
                inner.session = Some(SessionState::new(scan_id.to_string(), root.to_path_buf()));
            }
            let session = inner.session.as_mut().unwrap();
            let mut out = Vec::new();
            for entry in entries {
                if let Some(old) = session.entries.get(&entry.rel) {
                    if old.size == entry.size
                        && old.mtime == entry.mtime
                        && old.has_sidecar == entry.has_sidecar
                    {
                        continue;
                    }
                }
                session.done.remove(&entry.rel);
                session.outgoing.remove(&entry.rel);
                session.entries.insert(entry.rel.clone(), entry.clone());
                out.push(entry);
            }
            out
        };

        if fresh.is_empty() {
            return;
        }

        let svc = self.clone();
        let scan_id_owned = scan_id.to_string();
        let root_owned = root.to_path_buf();
        tokio::spawn(async move {
            let cache = Arc::clone(&svc.cache);
            let root_for_check = root_owned.clone();
            let (hits, misses) =
                tokio::task::spawn_blocking(move || cache.check(&root_for_check, &fresh))
                    .await
                    .unwrap_or_else(|_| (Vec::new(), Vec::new()));

            let should_flush_now;
            {
                let mut inner = svc.inner.lock().unwrap_or_else(|e| e.into_inner());
                let Some(session) = inner.session.as_mut() else {
                    return;
                };
                if session.scan_id != scan_id_owned || session.root != root_owned {
                    return;
                }
                for patch in hits {
                    if let Some(entry) = session.entries.get(&patch.rel) {
                        if patch.mtime < entry.mtime
                            || (patch.mtime == entry.mtime && patch.size != entry.size)
                        {
                            continue;
                        }
                        session.done.insert(patch.rel.clone(), patch.clone());
                        session.outgoing.insert(patch.rel.clone(), patch);
                    }
                }
                for miss in misses {
                    session.push_queue(miss);
                }
                should_flush_now = !session.outgoing.is_empty();
            }

            if should_flush_now {
                svc.schedule_flush(&scan_id_owned);
            }
            svc.pump();
        });
    }

    pub fn enqueue(&self, rels: &[String], priority: PromotePriority) {
        {
            let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            if let Some(session) = inner.session.as_mut() {
                for rel in rels {
                    session.promote(rel, priority);
                }
            }
        }
        self.pump();
    }

    pub fn set_visible(&self, range: GalleryVisibleRange) {
        {
            let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            if range.generation < inner.last_range.generation {
                return;
            }
            inner.last_range = range;
        }
        self.pump();
    }

    pub fn retry(&self, rels: &[String]) {
        let scan_id = {
            let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            let Some(session) = inner.session.as_mut() else {
                return;
            };
            let mut any = false;
            for rel in rels {
                let Some(entry) = session.entries.get(rel).cloned() else {
                    continue;
                };
                any = true;
                let prev = session.done.remove(rel);
                let pending_patch = PhotoMetaPatch {
                    rel: entry.rel.clone(),
                    size: entry.size,
                    mtime: entry.mtime,
                    status: "pending".into(),
                    width: prev.as_ref().and_then(|p| p.width),
                    height: prev.as_ref().and_then(|p| p.height),
                    vrc: prev
                        .as_ref()
                        .and_then(|p| p.vrc.clone())
                        .or_else(|| summarize_vrc(None, &entry.name)),
                    sidecar: prev.as_ref().and_then(|p| p.sidecar.clone()),
                    error: None,
                };
                session.outgoing.insert(rel.clone(), pending_patch);
                session.push_queue(entry);
                session.promote(rel, PromotePriority::Visible);
            }
            if !any {
                return;
            }
            session.scan_id.clone()
        };
        self.schedule_flush(&scan_id);
        self.pump();
    }

    pub fn finish(&self, scan_id: &str, complete: bool) {
        if !complete {
            return;
        }
        let target = {
            let inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            inner.session.as_ref().and_then(|s| {
                if s.scan_id == scan_id {
                    let rels: Vec<String> = s.entries.keys().cloned().collect();
                    Some((s.root.clone(), rels))
                } else {
                    None
                }
            })
        };
        if let Some((root, rels)) = target {
            self.cache.reconcile(&root, &rels);
            let _ = self.cache.flush(false);
        }
    }

    pub fn update_sidecar(&self, root: &Path, rel: &str) {
        let Ok(root_real) = fs::canonicalize(root) else {
            return;
        };
        let Some(abs) = crate::path_boundary::resolve_workspace_path(root, &root_real, rel) else {
            return;
        };
        let side_path = PathBuf::from(format!("{}{}", abs.display(), brand().sidecar_ext));
        let rev = self.cache.bump_revision(root, rel);
        let Ok(photo_meta) = fs::metadata(&abs) else {
            return;
        };
        let Ok(side_meta) = fs::metadata(&side_path) else {
            return;
        };
        if check_sidecar_size(side_meta.len()).is_err() {
            return;
        }
        let photo_size = photo_meta.len();
        let photo_mtime = mtime_ms(&photo_meta);
        if let Some(prev) = self.cache.get_record(root, rel) {
            if prev.size == photo_size && prev.mtime == photo_mtime {
                if let Ok(side) = read_sidecar_file(&side_path) {
                    if let Some(summary) = summarize_sidecar(&side.text) {
                        let mut patch = crate::gallery::meta_cache::as_patch(&prev);
                        patch.sidecar = Some(summary);
                        self.cache.put(root, &patch, Some(side.stat), Some(rev));
                        let _ = self.cache.flush(false);
                        return;
                    }
                }
            }
        }
        let name = abs
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_default();
        let entry = WorkspaceEntry {
            rel: rel.to_string(),
            name,
            size: photo_size,
            mtime: photo_mtime,
            has_sidecar: true,
        };
        let (patch, side_stat) = read_entry(root, &entry);
        self.cache.put(root, &patch, side_stat, Some(rev));
        let _ = self.cache.flush(false);
    }

    pub fn remove(&self, root: &Path, rel: &str) {
        {
            let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            if let Some(session) = inner.session.as_mut() {
                if session.root == root {
                    session.entries.remove(rel);
                    session.done.remove(rel);
                    session.outgoing.remove(rel);
                    session.queue.remove(rel);
                }
            }
        }
        self.cache.remove(root, rel);
        let _ = self.cache.flush(false);
    }

    pub fn cancel(&self, scan_id: &str) {
        let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        if inner
            .session
            .as_ref()
            .is_some_and(|s| s.scan_id == scan_id)
        {
            inner.session = None;
            inner.last_range = GalleryVisibleRange {
                generation: -1,
                visible: Vec::new(),
                prefetch: Vec::new(),
            };
        }
    }

    pub fn cancel_current(&self) {
        let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        inner.session = None;
        inner.last_range = GalleryVisibleRange {
            generation: -1,
            visible: Vec::new(),
            prefetch: Vec::new(),
        };
    }

    pub fn is_busy(&self) -> bool {
        let inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        if inner.cache_resetting {
            return true;
        }
        inner
            .session
            .as_ref()
            .is_some_and(|s| s.active > 0 || !s.queue.is_empty() || s.done.len() < s.entries.len())
    }

    pub fn storage_usage(&self) -> Result<StorageAmount, String> {
        self.cache.storage_usage()
    }

    /// Returns `Ok(None)` when indexer is busy (so caller maps to `status: "busy"`).
    pub fn clear_storage(&self) -> Result<Option<ClearResult>, String> {
        {
            let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            if inner.cache_resetting
                || inner
                    .session
                    .as_ref()
                    .is_some_and(|s| s.active > 0 || !s.queue.is_empty())
            {
                return Ok(None);
            }
            inner.cache_resetting = true;
        }
        let res = self.cache.clear_storage();
        {
            let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            inner.cache_resetting = false;
        }
        res.map(Some)
    }

    pub fn flush_sync(&self) {
        let _ = self.cache.flush(true);
    }

    fn pump(&self) {
        let jobs: Vec<(String, PathBuf, WorkspaceEntry)> = {
            let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            if inner.cache_resetting {
                return;
            }
            let range = inner.last_range.clone();
            let Some(session) = inner.session.as_mut() else {
                return;
            };
            let mut out = Vec::new();
            while session.active < session.concurrency {
                let Some(entry) = session.next_entry(&range) else {
                    break;
                };
                session.active += 1;
                out.push((session.scan_id.clone(), session.root.clone(), entry));
            }
            out
        };

        for (scan_id, root, entry) in jobs {
            let svc = self.clone();
            tokio::spawn(async move {
                let started = Instant::now();
                let cache = Arc::clone(&svc.cache);
                let root_for_work = root.clone();
                let entry_for_work = entry.clone();
                let res = tokio::task::spawn_blocking(move || {
                    let rev = cache.current_revision(&root_for_work, &entry_for_work.rel);
                    let (patch, side_stat) = read_entry(&root_for_work, &entry_for_work);
                    cache.put(&root_for_work, &patch, side_stat, Some(rev));
                    patch
                })
                .await;
                let elapsed_ms = started.elapsed().as_secs_f64() * 1000.0;

                let (should_flush, drained_all) = {
                    let mut inner = svc.inner.lock().unwrap_or_else(|e| e.into_inner());
                    let Some(session) = inner.session.as_mut() else {
                        return;
                    };
                    if session.scan_id != scan_id || session.root != root {
                        return;
                    }
                    session.active = session.active.saturating_sub(1);
                    session.record_latency(elapsed_ms);
                    if let Ok(patch) = res {
                        if let Some(ent) = session.entries.get_mut(&patch.rel) {
                            ent.mtime = patch.mtime;
                            ent.size = patch.size;
                        }
                        session.done.insert(patch.rel.clone(), patch.clone());
                        session.outgoing.insert(patch.rel.clone(), patch);
                    }
                    let done_all = session.queue.is_empty() && session.active == 0;
                    (!session.outgoing.is_empty(), done_all)
                };

                if drained_all {
                    let cache_flush = Arc::clone(&svc.cache);
                    tokio::task::spawn_blocking(move || {
                        let _ = cache_flush.flush(false);
                    });
                }
                if should_flush {
                    svc.schedule_flush(&scan_id);
                }
                svc.pump();
            });
        }
    }

    fn schedule_flush(&self, scan_id: &str) {
        let wait = {
            let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            let Some(session) = inner.session.as_mut() else {
                return;
            };
            if session.scan_id != scan_id || session.flush_scheduled {
                return;
            }
            let delay = match session.last_sent {
                None => Duration::ZERO,
                Some(t) => FLUSH_THROTTLE.saturating_sub(t.elapsed()),
            };
            if delay.is_zero() {
                None
            } else {
                session.flush_scheduled = true;
                Some(delay)
            }
        };

        match wait {
            None => self.flush_outgoing(scan_id),
            Some(delay) => {
                let svc = self.clone();
                let id = scan_id.to_string();
                tokio::spawn(async move {
                    tokio::time::sleep(delay).await;
                    {
                        let mut inner = svc.inner.lock().unwrap_or_else(|e| e.into_inner());
                        if let Some(s) = inner.session.as_mut() {
                            if s.scan_id == id {
                                s.flush_scheduled = false;
                            }
                        }
                    }
                    svc.flush_outgoing(&id);
                });
            }
        }
    }

    fn flush_outgoing(&self, scan_id: &str) {
        let (event, cb, has_more) = {
            let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            let range = inner.last_range.clone();
            let cb = inner.on_patches.clone();
            let Some(session) = inner.session.as_mut() else {
                return;
            };
            if session.scan_id != scan_id || session.outgoing.is_empty() {
                return;
            }
            let mut batch = Vec::with_capacity(session.outgoing.len().min(MAX_PATCH_BATCH));
            for rel in range.visible.iter().chain(range.prefetch.iter()) {
                if batch.len() >= MAX_PATCH_BATCH {
                    break;
                }
                if let Some(patch) = session.outgoing.remove(rel) {
                    batch.push(patch);
                }
            }
            if batch.len() < MAX_PATCH_BATCH {
                let remaining_keys: Vec<String> = session
                    .outgoing
                    .keys()
                    .take(MAX_PATCH_BATCH - batch.len())
                    .cloned()
                    .collect();
                for k in remaining_keys {
                    if let Some(patch) = session.outgoing.remove(&k) {
                        batch.push(patch);
                    }
                }
            }
            session.last_sent = Some(Instant::now());
            let errors = session
                .done
                .values()
                .filter(|p| p.status == "error")
                .count();
            let ev = MetaPatchesEvent {
                scan_id: session.scan_id.clone(),
                patches: batch,
                progress: MetaProgress {
                    done: session.done.len(),
                    total: session.entries.len(),
                    errors,
                },
            };
            (ev, cb, !session.outgoing.is_empty())
        };

        if let Some(callback) = cb {
            callback(event);
        }
        if has_more {
            self.schedule_flush(scan_id);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::gallery::discover_entry;
    use image::{ImageBuffer, Rgb};
    use uuid::Uuid;

    #[tokio::test]
    async fn indexes_png_populates_cache_and_emits_patches() {
        let dir = std::env::temp_dir().join(format!("vrcpa-indexer-test-{}", Uuid::new_v4()));
        let ws = dir.join("ws");
        let cache = dir.join("meta-cache");
        fs::create_dir_all(&ws).unwrap();

        let img_path = ws.join("VRChat_2026-06-01_12-00-00.png");
        let img: ImageBuffer<Rgb<u8>, Vec<u8>> = ImageBuffer::from_pixel(32, 24, Rgb([10, 20, 30]));
        img.save(&img_path).unwrap();

        let entry = discover_entry(&img_path, &ws, &HashSet::new()).unwrap();
        let indexer = IndexerService::new(cache);
        let received = Arc::new(Mutex::new(Vec::<MetaPatchesEvent>::new()));
        let recv_clone = Arc::clone(&received);
        indexer.set_on_patches(move |ev| {
            recv_clone.lock().unwrap().push(ev);
        });

        indexer.start("scan-1", &ws, vec![entry]);

        for _ in 0..50 {
            if !indexer.is_busy() && !received.lock().unwrap().is_empty() {
                break;
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
        indexer.finish("scan-1", true);

        let events = received.lock().unwrap();
        assert!(!events.is_empty());
        let patch = &events[0].patches[0];
        assert_eq!(patch.status, "ready");
        assert_eq!(patch.width, Some(32));
        assert_eq!(patch.height, Some(24));
        assert_eq!(
            patch.vrc.as_ref().and_then(|v| v.taken_at.as_deref()),
            Some("2026-06-01T12:00:00")
        );

        // Reload via load_cache_packed returns cached entry immediately
        let packed = indexer.load_cache_packed("scan-2", &ws, 100);
        let decoded: Vec<PhotoMetaPatch> = serde_json::from_str(&packed).unwrap();
        assert_eq!(decoded.len(), 1);
        assert_eq!(decoded[0].width, Some(32));

        let _ = fs::remove_dir_all(&dir);
    }
}
