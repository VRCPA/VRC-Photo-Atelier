use crate::brand::brand;
use crate::gallery::{
    canonical_clean, discover_entry, ext_lower, files_equal, is_photo, path_key, rel_posix,
    same_path, WorkspaceEntry, VRC_IMPORT_DIR,
};
use crate::path_boundary::is_inside_dir;
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::fs::{self, File, OpenOptions};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use uuid::Uuid;

const DEFAULT_STABLE_MS: u64 = 750;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct VrcImportCandidate {
    pub token: String,
    pub path: String,
    pub detected: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub struct VrcImportCounts {
    pub added: u64,
    pub skipped: u64,
    pub deferred: u64,
    pub failed: u64,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct VrcImportReport {
    pub added: u64,
    pub skipped: u64,
    pub deferred: u64,
    pub failed: u64,
    pub error: Option<String>,
    pub at: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct VrcImportState {
    pub workspace: Option<String>,
    pub source: Option<String>,
    pub enabled: bool,
    pub frequency: String,
    pub progress: Option<VrcImportCounts>,
    pub last: Option<VrcImportReport>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VrcImportOfferReply {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub candidate: Option<VrcImportCandidate>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub path: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VrcImportEntriesEvent {
    pub workspace: String,
    pub entries: Vec<WorkspaceEntry>,
}

#[derive(Debug, Clone)]
struct ProfileRow {
    source: String,
    detected: i64,
    enabled: i64,
    frequency: String,
    report: Option<String>,
}

#[derive(Debug, Clone)]
struct PendingTransfer {
    rel: String,
    size: i64,
    dest: String,
    dest_key: String,
    temp: Option<String>,
}

#[derive(Debug, Clone)]
pub struct VrcImportError {
    pub code: &'static str,
}

impl VrcImportError {
    fn new(code: &'static str) -> Self {
        Self { code }
    }
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn interval_for(frequency: &str) -> Option<Duration> {
    match frequency {
        "1" => Some(Duration::from_secs(60)),
        "5" => Some(Duration::from_secs(300)),
        "10" => Some(Duration::from_secs(600)),
        _ => None,
    }
}

fn is_valid_frequency(frequency: &str) -> bool {
    matches!(frequency, "manual" | "startup" | "1" | "5" | "10")
}

/// Read-only lookup of VRChat's documented screenshot folder (`config.json` -> `picture_output_folder`)
/// with fallback to `Pictures/VRChat`. Does not launch, inspect, or touch any VRChat process.
pub fn guess_album() -> PathBuf {
    #[cfg(target_os = "windows")]
    if let Some(home) = dirs::home_dir() {
        let cfg = home
            .join("AppData")
            .join("LocalLow")
            .join("VRChat")
            .join("VRChat")
            .join("config.json");
        if let Ok(raw) = fs::read_to_string(&cfg) {
            let clean = raw.trim_start_matches('\u{feff}');
            if let Ok(val) = serde_json::from_str::<serde_json::Value>(clean) {
                if let Some(custom) = val.get("picture_output_folder").and_then(|v| v.as_str()) {
                    let p = PathBuf::from(custom);
                    if p.is_absolute() {
                        return p;
                    }
                }
            }
        }
    }
    dirs::picture_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .join("VRChat")
}

fn real_directory(dir: &Path) -> Result<PathBuf, VrcImportError> {
    let real = canonical_clean(dir).map_err(|_| VrcImportError::new("sourceUnavailable"))?;
    let meta = fs::metadata(&real).map_err(|_| VrcImportError::new("sourceUnavailable"))?;
    if !meta.is_dir() {
        return Err(VrcImportError::new("sourceUnavailable"));
    }
    Ok(real)
}

fn validate_source(root: &Path, candidate: &Path) -> Result<PathBuf, VrcImportError> {
    let source = real_directory(candidate)?;
    fs::read_dir(&source).map_err(|_| VrcImportError::new("sourceUnavailable"))?;
    if is_inside_dir(&source, root) || is_inside_dir(root, &source) {
        return Err(VrcImportError::new("overlap"));
    }
    Ok(source)
}

/// Build `root/VRC_Photos/<subdir...>` component-by-component, rejecting any symlink/junction redirection.
fn target_directory(root: &Path, album_rel: &str, create: bool) -> Result<Option<PathBuf>, VrcImportError> {
    let current_root = real_directory(root).map_err(|_| VrcImportError::new("targetUnavailable"))?;
    if !same_path(&current_root, root) {
        return Err(VrcImportError::new("targetUnavailable"));
    }
    let mut parts = vec![VRC_IMPORT_DIR];
    let rel_segs: Vec<&str> = album_rel.split('/').collect();
    if rel_segs.len() > 1 {
        parts.extend_from_slice(&rel_segs[..rel_segs.len() - 1]);
    }
    let mut dir = root.to_path_buf();
    for seg in parts {
        if seg.is_empty() || seg == "." || seg == ".." {
            return Err(VrcImportError::new("targetUnavailable"));
        }
        dir = dir.join(seg);
        if create {
            if let Err(err) = fs::create_dir(&dir) {
                if err.kind() != std::io::ErrorKind::AlreadyExists {
                    return Err(VrcImportError::new("targetUnavailable"));
                }
            }
        }
        let meta = match fs::symlink_metadata(&dir) {
            Ok(m) => m,
            Err(err) if err.kind() == std::io::ErrorKind::NotFound && !create => return Ok(None),
            Err(_) => return Err(VrcImportError::new("targetUnavailable")),
        };
        if !meta.is_dir() {
            return Err(VrcImportError::new("targetUnavailable"));
        }
        let real = canonical_clean(&dir).map_err(|_| VrcImportError::new("targetUnavailable"))?;
        if !same_path(&real, &dir) {
            return Err(VrcImportError::new("targetUnavailable"));
        }
        dir = real;
    }
    Ok(Some(dir))
}

fn collect_album_files(
    dir: &Path,
    cancel: &AtomicBool,
    out: &mut Vec<PathBuf>,
    failed_count: &mut u64,
    last_error: &mut Option<String>,
) {
    if cancel.load(Ordering::Relaxed) {
        return;
    }
    let Ok(rd) = fs::read_dir(dir) else {
        *failed_count += 1;
        *last_error = Some("io".into());
        return;
    };
    for entry in rd.flatten() {
        if cancel.load(Ordering::Relaxed) {
            return;
        }
        let name = entry.file_name().to_string_lossy().into_owned();
        if name.starts_with('.') {
            continue;
        }
        let path = entry.path();
        let Ok(ft) = entry.file_type() else {
            continue;
        };
        if ft.is_file() && is_photo(&name) {
            out.push(path);
        } else if ft.is_dir() {
            match canonical_clean(&path) {
                Ok(real) if same_path(&real, &path) => {
                    collect_album_files(&path, cancel, out, failed_count, last_error);
                }
                Ok(_) => {}
                Err(_) => {
                    if !cancel.load(Ordering::Relaxed) {
                        *failed_count += 1;
                        *last_error = Some("io".into());
                    }
                }
            }
        }
    }
}

fn choose_destination<F>(
    dir: &Path,
    original: &str,
    size: u64,
    mut is_reserved: F,
    src_file: &Path,
    cancel: &AtomicBool,
) -> Result<(PathBuf, bool), VrcImportError>
where
    F: FnMut(&Path) -> bool,
{
    let ext = ext_lower(original);
    // Keep original case of extension as in original filename
    let dot_idx = original.rfind('.').filter(|&i| i > 0);
    let (stem, orig_ext) = match dot_idx {
        Some(i) if !ext.is_empty() => (&original[..i], &original[i..]),
        _ => (original, ""),
    };
    let sidecar_ext = &brand().sidecar_ext;
    let mut index = 0u64;
    loop {
        if cancel.load(Ordering::Relaxed) {
            return Err(VrcImportError::new("aborted"));
        }
        let name = if index == 0 {
            original.to_string()
        } else {
            format!("{stem} ({index}){orig_ext}")
        };
        let dest = dir.join(&name);
        if is_reserved(&dest) {
            index += 1;
            continue;
        }
        match fs::symlink_metadata(&dest) {
            Ok(meta) => {
                if meta.is_file()
                    && meta.len() == size
                    && files_equal(src_file, &dest, Some(cancel)).unwrap_or(false)
                {
                    return Ok((dest, true));
                }
            }
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => {
                let side_path = PathBuf::from(format!("{}{}", dest.display(), sidecar_ext));
                if fs::symlink_metadata(&side_path).is_err() {
                    return Ok((dest, false));
                }
            }
            Err(_) => return Err(VrcImportError::new("io")),
        }
        index += 1;
    }
}

struct ActiveJob {
    id: u64,
    cancel: Arc<AtomicBool>,
    progress: VrcImportCounts,
}

struct ActiveSession {
    workspace: String,
    root: PathBuf,
    id: String,
    profile: Option<ProfileRow>,
    report: Option<VrcImportReport>,
    candidate: Option<VrcImportCandidate>,
    job: Option<ActiveJob>,
    timer_cancel: Option<Arc<AtomicBool>>,
}

struct Inner {
    db: Option<Connection>,
    session: Option<ActiveSession>,
    opened: HashSet<String>,
    closed: bool,
    next_job_id: u64,
    on_status: Option<Arc<dyn Fn(VrcImportState) + Send + Sync>>,
    on_entries: Option<Arc<dyn Fn(VrcImportEntriesEvent) + Send + Sync>>,
}

impl Inner {
    fn ensure_db(&mut self, db_path: &Path) -> Result<&Connection, String> {
        if self.db.is_none() {
            if let Some(parent) = db_path.parent() {
                fs::create_dir_all(parent).map_err(|e| e.to_string())?;
            }
            let conn = Connection::open(db_path).map_err(|e| e.to_string())?;
            conn.execute_batch(
                "PRAGMA journal_mode = WAL;
                 CREATE TABLE IF NOT EXISTS profiles (
                   workspace TEXT PRIMARY KEY,
                   source TEXT NOT NULL,
                   detected INTEGER NOT NULL,
                   enabled INTEGER NOT NULL,
                   frequency TEXT NOT NULL,
                   report TEXT
                 );
                 CREATE TABLE IF NOT EXISTS transfers (
                   workspace TEXT NOT NULL,
                   source TEXT NOT NULL,
                   rel TEXT NOT NULL,
                   size INTEGER NOT NULL,
                   dest TEXT NOT NULL,
                   dest_key TEXT NOT NULL,
                   temp TEXT,
                   done INTEGER NOT NULL,
                   PRIMARY KEY (workspace, source, rel, size)
                 );
                 CREATE INDEX IF NOT EXISTS pending_transfers
                   ON transfers (workspace, source) WHERE done = 0;
                 CREATE INDEX IF NOT EXISTS transfer_destination
                   ON transfers (workspace, source, dest_key);",
            )
            .map_err(|e| e.to_string())?;
            self.db = Some(conn);
        }
        Ok(self.db.as_ref().unwrap())
    }

    fn current_state(&self) -> VrcImportState {
        let Some(s) = &self.session else {
            return VrcImportState {
                workspace: None,
                source: None,
                enabled: false,
                frequency: "manual".into(),
                progress: None,
                last: None,
            };
        };
        VrcImportState {
            workspace: Some(s.workspace.clone()),
            source: s.profile.as_ref().map(|p| p.source.clone()),
            enabled: s.profile.as_ref().is_some_and(|p| p.enabled == 1),
            frequency: s
                .profile
                .as_ref()
                .map(|p| p.frequency.clone())
                .unwrap_or_else(|| "manual".into()),
            progress: s.job.as_ref().map(|j| j.progress.clone()),
            last: s.report.clone(),
        }
    }

    fn stop_session(&mut self) {
        if let Some(s) = &mut self.session {
            if let Some(t) = s.timer_cancel.take() {
                t.store(true, Ordering::Relaxed);
            }
            if let Some(j) = s.job.take() {
                j.cancel.store(true, Ordering::Relaxed);
            }
        }
    }
}

/// 100% `vrc-import.sqlite`-compatible Rust VRChat auto-import engine.
#[derive(Clone)]
pub struct VrcImportService {
    db_path: PathBuf,
    stable_ms: u64,
    detect_source: Arc<dyn Fn() -> PathBuf + Send + Sync>,
    target_reserved: Arc<dyn Fn() -> bool + Send + Sync>,
    inner: Arc<Mutex<Inner>>,
    run_lock: Arc<tokio::sync::Mutex<()>>,
}

impl VrcImportService {
    pub fn new(
        user_data: &Path,
        target_reserved: Arc<dyn Fn() -> bool + Send + Sync>,
    ) -> Self {
        Self::with_options(
            user_data.join("vrc-import.sqlite"),
            DEFAULT_STABLE_MS,
            Arc::new(guess_album),
            target_reserved,
        )
    }

    pub fn with_options(
        db_path: PathBuf,
        stable_ms: u64,
        detect_source: Arc<dyn Fn() -> PathBuf + Send + Sync>,
        target_reserved: Arc<dyn Fn() -> bool + Send + Sync>,
    ) -> Self {
        Self {
            db_path,
            stable_ms,
            detect_source,
            target_reserved,
            inner: Arc::new(Mutex::new(Inner {
                db: None,
                session: None,
                opened: HashSet::new(),
                closed: false,
                next_job_id: 0,
                on_status: None,
                on_entries: None,
            })),
            run_lock: Arc::new(tokio::sync::Mutex::new(())),
        }
    }

    pub fn set_callbacks<FS, FE>(&self, on_status: FS, on_entries: FE)
    where
        FS: Fn(VrcImportState) + Send + Sync + 'static,
        FE: Fn(VrcImportEntriesEvent) + Send + Sync + 'static,
    {
        let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        inner.on_status = Some(Arc::new(on_status));
        inner.on_entries = Some(Arc::new(on_entries));
    }

    pub fn state(&self) -> VrcImportState {
        let inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        inner.current_state()
    }

    fn emit_status(&self) {
        let (st, cb) = {
            let inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            (inner.current_state(), inner.on_status.clone())
        };
        if let Some(f) = cb {
            f(st);
        }
    }

    pub fn activate(&self, workspace: &str) -> Result<VrcImportState, VrcImportError> {
        let (need_schedule, startup) = {
            let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            if inner.closed
                || inner
                    .session
                    .as_ref()
                    .is_some_and(|s| s.workspace == workspace)
            {
                return Ok(inner.current_state());
            }
            let root = real_directory(Path::new(workspace))
                .map_err(|_| VrcImportError::new("workspaceUnavailable"))?;
            inner.stop_session();
            let id = path_key(&root);
            let conn = inner
                .ensure_db(&self.db_path)
                .map_err(|_| VrcImportError::new("io"))?;
            let profile: Option<ProfileRow> = conn
                .query_row(
                    "SELECT source, detected, enabled, frequency, report FROM profiles WHERE workspace = ?1",
                    params![&id],
                    |r| {
                        Ok(ProfileRow {
                            source: r.get(0)?,
                            detected: r.get(1)?,
                            enabled: r.get(2)?,
                            frequency: r.get(3)?,
                            report: r.get(4)?,
                        })
                    },
                )
                .optional()
                .map_err(|_| VrcImportError::new("io"))?;
            let report = profile
                .as_ref()
                .and_then(|p| p.report.as_deref())
                .and_then(|txt| serde_json::from_str::<VrcImportReport>(txt).ok());
            let startup = inner.opened.insert(id.clone());
            inner.session = Some(ActiveSession {
                workspace: workspace.to_string(),
                root,
                id,
                profile,
                report,
                candidate: None,
                job: None,
                timer_cancel: None,
            });
            (true, startup)
        };

        if need_schedule {
            self.schedule(startup);
        }
        self.emit_status();
        Ok(self.state())
    }

    pub fn detach(&self) {
        let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        inner.stop_session();
        inner.session = None;
    }

    pub fn offer(
        &self,
        workspace: &str,
        dir_opt: Option<&Path>,
        detected: bool,
    ) -> VrcImportOfferReply {
        let root = {
            let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            if inner.closed {
                return VrcImportOfferReply {
                    error: Some("workspaceUnavailable".into()),
                    candidate: None,
                    path: None,
                };
            }
            let Some(session) = inner.session.as_mut() else {
                return VrcImportOfferReply {
                    error: Some("workspaceUnavailable".into()),
                    candidate: None,
                    path: None,
                };
            };
            if session.workspace != workspace {
                return VrcImportOfferReply {
                    error: Some("workspaceUnavailable".into()),
                    candidate: None,
                    path: None,
                };
            }
            session.candidate = None;
            session.root.clone()
        };

        let offered = dir_opt
            .map(Path::to_path_buf)
            .unwrap_or_else(|| (self.detect_source)());
        match validate_source(&root, &offered) {
            Ok(source) => {
                let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
                if inner.closed {
                    return VrcImportOfferReply {
                        error: Some("workspaceUnavailable".into()),
                        candidate: None,
                        path: Some(offered.to_string_lossy().into_owned()),
                    };
                }
                let Some(session) = inner.session.as_mut() else {
                    return VrcImportOfferReply {
                        error: Some("workspaceUnavailable".into()),
                        candidate: None,
                        path: Some(offered.to_string_lossy().into_owned()),
                    };
                };
                if session.workspace != workspace {
                    return VrcImportOfferReply {
                        error: Some("workspaceUnavailable".into()),
                        candidate: None,
                        path: Some(offered.to_string_lossy().into_owned()),
                    };
                }
                let candidate = VrcImportCandidate {
                    token: Uuid::new_v4().to_string(),
                    path: source.to_string_lossy().into_owned(),
                    detected,
                };
                session.candidate = Some(candidate.clone());
                VrcImportOfferReply {
                    error: None,
                    candidate: Some(candidate),
                    path: None,
                }
            }
            Err(err) => VrcImportOfferReply {
                error: Some(err.code.into()),
                candidate: None,
                path: Some(offered.to_string_lossy().into_owned()),
            },
        }
    }

    pub fn get_source(&self, workspace: &str, token: Option<&str>) -> Result<Option<String>, VrcImportError> {
        let inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        let Some(s) = &inner.session else {
            return Err(VrcImportError::new("workspaceUnavailable"));
        };
        if s.workspace != workspace || inner.closed {
            return Err(VrcImportError::new("workspaceUnavailable"));
        }
        Ok(match token {
            None => s.profile.as_ref().map(|p| p.source.clone()),
            Some(tok) => s
                .candidate
                .as_ref()
                .filter(|c| c.token == tok)
                .map(|c| c.path.clone()),
        })
    }

    pub fn configure(
        &self,
        workspace: &str,
        token: Option<&str>,
        frequency: &str,
        enabled: bool,
    ) -> Result<VrcImportState, VrcImportError> {
        if !is_valid_frequency(frequency) {
            return Err(VrcImportError::new("invalidSettings"));
        }

        let (root, candidate_path, candidate_detected, old_source, old_detected, old_report_err) = {
            let inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            let Some(s) = &inner.session else {
                return Err(VrcImportError::new("workspaceUnavailable"));
            };
            if s.workspace != workspace || inner.closed {
                return Err(VrcImportError::new("workspaceUnavailable"));
            }
            let cand = match token {
                Some(tok) => {
                    let c = s
                        .candidate
                        .as_ref()
                        .filter(|c| c.token == tok)
                        .ok_or_else(|| VrcImportError::new("sourceUnavailable"))?;
                    Some((c.path.clone(), c.detected))
                }
                None => None,
            };
            (
                s.root.clone(),
                cand.as_ref().map(|(p, _)| p.clone()),
                cand.map(|(_, d)| d),
                s.profile.as_ref().map(|p| p.source.clone()),
                s.profile.as_ref().map(|p| p.detected),
                s.report.as_ref().and_then(|r| r.error.clone()),
            )
        };

        let (source, detected) = if let Some(cand_path) = candidate_path {
            let validated = validate_source(&root, Path::new(&cand_path))?;
            if validated.to_string_lossy() != cand_path {
                return Err(VrcImportError::new("sourceChanged"));
            }
            (cand_path, i64::from(candidate_detected.unwrap_or(false)))
        } else {
            let Some(src) = old_source.clone() else {
                return Err(VrcImportError::new("workspaceUnavailable"));
            };
            (src, old_detected.unwrap_or(0))
        };

        let source_err = matches!(
            old_report_err.as_deref(),
            Some("sourceUnavailable") | Some("sourceChanged")
        );
        let reset_report = old_source.as_deref() != Some(source.as_str())
            || (token.is_some() && source_err);

        let should_schedule = {
            let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            let session_id = {
                let Some(s) = &inner.session else {
                    return Err(VrcImportError::new("workspaceUnavailable"));
                };
                if s.workspace != workspace || inner.closed {
                    return Err(VrcImportError::new("workspaceUnavailable"));
                }
                if let Some(tok) = token {
                    if s.candidate.as_ref().map(|c| c.token.as_str()) != Some(tok) {
                        return Err(VrcImportError::new("sourceChanged"));
                    }
                }
                s.id.clone()
            };

            let conn = inner
                .ensure_db(&self.db_path)
                .map_err(|_| VrcImportError::new("io"))?;
            conn.execute(
                "INSERT INTO profiles (workspace, source, detected, enabled, frequency)
                 VALUES (?1, ?2, ?3, ?4, ?5)
                 ON CONFLICT(workspace) DO UPDATE SET
                   source = excluded.source,
                   detected = excluded.detected,
                   enabled = excluded.enabled,
                   frequency = excluded.frequency,
                   report = CASE WHEN ?6 = 0 THEN profiles.report ELSE NULL END",
                params![
                    &session_id,
                    &source,
                    detected,
                    i64::from(enabled),
                    frequency,
                    i64::from(reset_report)
                ],
            )
            .map_err(|_| VrcImportError::new("io"))?;

            let new_profile = conn
                .query_row(
                    "SELECT source, detected, enabled, frequency, report FROM profiles WHERE workspace = ?1",
                    params![&session_id],
                    |r| {
                        Ok(ProfileRow {
                            source: r.get(0)?,
                            detected: r.get(1)?,
                            enabled: r.get(2)?,
                            frequency: r.get(3)?,
                            report: r.get(4)?,
                        })
                    },
                )
                .optional()
                .map_err(|_| VrcImportError::new("io"))?;

            let source_changed =
                old_source.as_deref() != Some(source.as_str()) || old_detected != Some(detected);
            if source_changed || !enabled {
                inner.stop_session();
            }
            if let Some(s) = &mut inner.session {
                s.profile = new_profile;
                if reset_report {
                    s.report = None;
                }
                if token.is_some() {
                    s.candidate = None;
                }
            }
            enabled
        };

        if should_schedule {
            self.schedule(false);
        }
        self.emit_status();
        Ok(self.state())
    }

    pub fn sync(&self, workspace: &str) -> Result<VrcImportState, VrcImportError> {
        {
            let inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            let Some(s) = &inner.session else {
                return Err(VrcImportError::new("workspaceUnavailable"));
            };
            if s.workspace != workspace || inner.closed {
                return Err(VrcImportError::new("workspaceUnavailable"));
            }
        }
        self.launch();
        Ok(self.state())
    }

    /// Wait until any active sync job for `workspace` completes (bounded to 20s).
    pub async fn when_idle(&self, workspace: &str) {
        let deadline = Instant::now() + Duration::from_secs(20);
        loop {
            let busy = {
                let inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
                inner
                    .session
                    .as_ref()
                    .is_some_and(|s| s.workspace == workspace && s.job.is_some())
            };
            if !busy || Instant::now() >= deadline {
                break;
            }
            tokio::time::sleep(Duration::from_millis(25)).await;
        }
    }

    /// Resolve a source file from the active VRChat album to its imported workspace relative path
    /// (`VRC_Photos/...`), matching `electron/vrc-import.cjs`'s `resolveImported`.
    pub fn resolve_imported(&self, workspace: &str, source_file: &Path) -> Option<String> {
        let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        let (ws_id, root, source_str) = {
            let s = inner.session.as_ref()?;
            if s.workspace != workspace || inner.closed {
                return None;
            }
            let prof = s.profile.as_ref()?;
            if prof.enabled != 1 {
                return None;
            }
            (s.id.clone(), s.root.clone(), prof.source.clone())
        };
        let source_root = PathBuf::from(&source_str);
        let real_src = canonical_clean(source_file).unwrap_or_else(|_| source_file.to_path_buf());
        let rel = rel_posix(&source_root, &real_src)?;
        let rel_key = if cfg!(windows) {
            rel.to_lowercase()
        } else {
            rel
        };
        let source_id = path_key(&source_root);
        let conn = inner.ensure_db(&self.db_path).ok()?;
        let dest_key: String = conn
            .query_row(
                "SELECT dest_key FROM transfers
                 WHERE workspace = ?1 AND source = ?2 AND rel = ?3 AND done = 1
                 ORDER BY rowid DESC LIMIT 1",
                params![&ws_id, &source_id, &rel_key],
                |r| r.get(0),
            )
            .optional()
            .ok()??;
        let candidate_rel = format!("{VRC_IMPORT_DIR}/{dest_key}");
        let abs = root.join(candidate_rel.replace('/', std::path::MAIN_SEPARATOR_STR));
        if fs::symlink_metadata(&abs).ok().is_some_and(|m| m.is_file()) {
            Some(candidate_rel)
        } else {
            None
        }
    }

    pub fn resume(&self) {
        let should = {
            let inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            inner.session.as_ref().is_some_and(|s| {
                s.profile
                    .as_ref()
                    .is_some_and(|p| p.enabled == 1 && interval_for(&p.frequency).is_some())
            })
        };
        if should {
            self.launch();
        }
    }

    pub fn close(&self) {
        let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        inner.closed = true;
        inner.stop_session();
        inner.session = None;
        inner.db = None;
    }

    fn schedule(&self, startup: bool) {
        let (interval_opt, run_now, timer_cancel) = {
            let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            let Some(s) = &mut inner.session else {
                return;
            };
            if let Some(old_timer) = s.timer_cancel.take() {
                old_timer.store(true, Ordering::Relaxed);
            }
            let Some(profile) = &s.profile else {
                return;
            };
            if profile.enabled != 1 {
                return;
            }
            if let Some(dur) = interval_for(&profile.frequency) {
                let flag = Arc::new(AtomicBool::new(false));
                s.timer_cancel = Some(Arc::clone(&flag));
                (Some(dur), true, Some(flag))
            } else if startup && profile.frequency == "startup" {
                (None, true, None)
            } else {
                (None, false, None)
            }
        };

        if run_now {
            self.launch();
        }

        if let (Some(dur), Some(cancel)) = (interval_opt, timer_cancel) {
            let svc = self.clone();
            tokio::spawn(async move {
                let check_step = dur.min(Duration::from_secs(10));
                let mut last_tick_wall = SystemTime::now();
                let mut last_launch = Instant::now();
                loop {
                    tokio::time::sleep(check_step).await;
                    if cancel.load(Ordering::Relaxed) {
                        break;
                    }
                    let now_wall = SystemTime::now();
                    let wall_elapsed = now_wall
                        .duration_since(last_tick_wall)
                        .unwrap_or(Duration::ZERO);
                    last_tick_wall = now_wall;
                    // Detect wake-from-sleep wall-clock jump (> check_step + 15s) or regular interval elapsed
                    let wake_jump = wall_elapsed > check_step + Duration::from_secs(15);
                    if wake_jump || last_launch.elapsed() >= dur {
                        last_launch = Instant::now();
                        svc.launch();
                    }
                }
            });
        }
    }

    fn launch(&self) {
        let job_params = {
            let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            if inner.closed {
                return;
            }
            let can_run = inner.session.as_ref().is_some_and(|s| {
                s.job.is_none() && s.profile.as_ref().is_some_and(|p| p.enabled == 1)
            });
            if !can_run {
                return;
            }
            inner.next_job_id += 1;
            let job_id = inner.next_job_id;
            let s = inner.session.as_mut().unwrap();
            let profile = s.profile.clone().unwrap();
            let cancel = Arc::new(AtomicBool::new(false));
            s.job = Some(ActiveJob {
                id: job_id,
                cancel: Arc::clone(&cancel),
                progress: VrcImportCounts::default(),
            });
            (job_id, s.workspace.clone(), s.root.clone(), s.id.clone(), profile, cancel)
        };

        self.emit_status();

        let svc = self.clone();
        let (job_id, workspace, root, ws_id, profile, cancel) = job_params;
        tokio::spawn(async move {
            let _serial = svc.run_lock.lock().await;
            if !cancel.load(Ordering::Relaxed) {
                let svc_for_block = svc.clone();
                let ws_c = workspace.clone();
                let root_c = root.clone();
                let id_c = ws_id.clone();
                let prof_c = profile.clone();
                let cancel_c = Arc::clone(&cancel);
                let _ = tokio::task::spawn_blocking(move || {
                    svc_for_block.run_sync_job(job_id, &ws_c, &root_c, &id_c, &prof_c, &cancel_c);
                })
                .await;
            }
            let finished_current = {
                let mut inner = svc.inner.lock().unwrap_or_else(|e| e.into_inner());
                if let Some(s) = &mut inner.session {
                    if s.job.as_ref().is_some_and(|j| j.id == job_id) {
                        s.job = None;
                        true
                    } else {
                        false
                    }
                } else {
                    false
                }
            };
            if finished_current {
                svc.emit_status();
            }
        });
    }

    fn run_sync_job(
        &self,
        job_id: u64,
        workspace: &str,
        root: &Path,
        ws_id: &str,
        profile: &ProfileRow,
        cancel: &AtomicBool,
    ) {
        let mut progress = VrcImportCounts::default();
        let mut entries: Vec<WorkspaceEntry> = Vec::new();
        let mut last_notify = Instant::now();
        let mut fatal: Option<&'static str> = None;

        let flush = |svc: &VrcImportService,
                     progress: &VrcImportCounts,
                     entries: &mut Vec<WorkspaceEntry>,
                     last_notify: &mut Instant,
                     force: bool| {
            if !force && entries.len() < 32 && last_notify.elapsed() < Duration::from_millis(200) {
                return;
            }
            let (st_opt, st_cb, ent_cb, batch) = {
                let mut inner = svc.inner.lock().unwrap_or_else(|e| e.into_inner());
                let is_active = inner.session.as_ref().is_some_and(|s| {
                    s.workspace == workspace && s.job.as_ref().is_some_and(|j| j.id == job_id)
                });
                if !is_active {
                    entries.clear();
                    return;
                }
                if let Some(s) = &mut inner.session {
                    if let Some(j) = &mut s.job {
                        j.progress = progress.clone();
                    }
                }
                let out_entries = std::mem::take(entries);
                (
                    Some(inner.current_state()),
                    inner.on_status.clone(),
                    inner.on_entries.clone(),
                    out_entries,
                )
            };
            *last_notify = Instant::now();
            if !batch.is_empty() {
                if let Some(f) = ent_cb {
                    f(VrcImportEntriesEvent {
                        workspace: workspace.to_string(),
                        entries: batch,
                    });
                }
            }
            if !cancel.load(Ordering::Relaxed) {
                if let (Some(st), Some(f)) = (st_opt, st_cb) {
                    f(st);
                }
            }
        };

        let describe = |dest: &Path, entries: &mut Vec<WorkspaceEntry>| {
            let mut names = HashSet::new();
            if let Some(fname) = dest.file_name().and_then(|n| n.to_str()) {
                let side_name = format!("{fname}{}", brand().sidecar_ext);
                if let Some(parent) = dest.parent() {
                    if fs::symlink_metadata(parent.join(&side_name)).is_ok() {
                        names.insert(side_name);
                    }
                }
            }
            if let Ok(ent) = discover_entry(dest, root, &names) {
                entries.push(ent);
            }
        };

        let source_path = PathBuf::from(&profile.source);
        let source_id = path_key(&source_path);

        let body = (|| -> Result<(), VrcImportError> {
            let actual_root = real_directory(Path::new(workspace))
                .map_err(|_| VrcImportError::new("targetUnavailable"))?;
            if !same_path(&actual_root, root) || (self.target_reserved)() {
                return Err(VrcImportError::new("targetUnavailable"));
            }
            let actual_source = validate_source(root, &source_path)?;
            if !same_path(&actual_source, &source_path) {
                return Err(VrcImportError::new("sourceChanged"));
            }
            if profile.detected != 0 {
                let guess = (self.detect_source)();
                let detected_real = real_directory(&guess).unwrap_or(guess);
                if !same_path(&detected_real, &source_path) {
                    return Err(VrcImportError::new("sourceChanged"));
                }
            }
            if cancel.load(Ordering::Relaxed) {
                return Ok(());
            }

            // 1. Recover pending (done = 0) transfers from a previous interrupted run
            let pending_rows: Vec<PendingTransfer> = {
                let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
                let conn = inner
                    .ensure_db(&self.db_path)
                    .map_err(|_| VrcImportError::new("io"))?;
                let mut stmt = conn
                    .prepare(
                        "SELECT rel, size, dest, dest_key, temp FROM transfers
                         WHERE workspace = ?1 AND source = ?2 AND done = 0",
                    )
                    .map_err(|_| VrcImportError::new("io"))?;
                let rows = stmt
                    .query_map(params![ws_id, &source_id], |r| {
                        Ok(PendingTransfer {
                            rel: r.get(0)?,
                            size: r.get(1)?,
                            dest: r.get(2)?,
                            dest_key: r.get(3)?,
                            temp: r.get(4)?,
                        })
                    })
                    .map_err(|_| VrcImportError::new("io"))?;
                rows.filter_map(Result::ok).collect()
            };

            for pending in pending_rows {
                if cancel.load(Ordering::Relaxed) {
                    return Ok(());
                }
                match target_directory(root, &pending.rel, false) {
                    Ok(Some(dir)) => {
                        if let Some(tmp_name) = &pending.temp {
                            let _ = fs::remove_file(dir.join(tmp_name));
                        }
                        let dest = dir.join(&pending.dest);
                        let matched = fs::symlink_metadata(&dest)
                            .ok()
                            .is_some_and(|m| m.is_file() && (m.len() as i64) == pending.size);
                        if matched {
                            let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
                            if let Ok(conn) = inner.ensure_db(&self.db_path) {
                                let _ = conn.execute(
                                    "INSERT OR REPLACE INTO transfers VALUES (?1, ?2, ?3, ?4, ?5, ?6, NULL, 1)",
                                    params![ws_id, &source_id, &pending.rel, pending.size, &pending.dest, &pending.dest_key],
                                );
                            }
                            drop(inner);
                            progress.added += 1;
                            describe(&dest, &mut entries);
                            flush(self, &progress, &mut entries, &mut last_notify, false);
                            continue;
                        }
                    }
                    Ok(None) => {}
                    Err(err) => {
                        progress.failed += 1;
                        progress.error = Some(err.code.into());
                        flush(self, &progress, &mut entries, &mut last_notify, false);
                        continue;
                    }
                }
                let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
                if let Ok(conn) = inner.ensure_db(&self.db_path) {
                    let _ = conn.execute(
                        "DELETE FROM transfers WHERE workspace = ?1 AND source = ?2 AND rel = ?3 AND size = ?4 AND done = 0",
                        params![ws_id, &source_id, &pending.rel, pending.size],
                    );
                }
            }

            // 2. Scan album files and classify skipped vs queued
            let mut found = Vec::new();
            collect_album_files(
                &source_path,
                cancel,
                &mut found,
                &mut progress.failed,
                &mut progress.error,
            );
            if cancel.load(Ordering::Relaxed) {
                return Ok(());
            }

            let mut source_names: HashSet<String> = HashSet::new();
            let mut queued: Vec<(PathBuf, String, String, u64, Instant)> = Vec::new();

            for file in found {
                if cancel.load(Ordering::Relaxed) {
                    return Ok(());
                }
                let Some(rel) = rel_posix(&source_path, &file) else {
                    continue;
                };
                let rel_key = if cfg!(windows) {
                    rel.to_lowercase()
                } else {
                    rel.clone()
                };
                source_names.insert(rel_key.clone());

                let observed = Instant::now();
                let Ok(meta) = fs::symlink_metadata(&file) else {
                    progress.failed += 1;
                    progress.error = Some("io".into());
                    continue;
                };
                if !meta.is_file() || meta.len() == 0 {
                    progress.deferred += 1;
                    continue;
                }
                let size = meta.len();
                let handled = {
                    let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
                    inner
                        .ensure_db(&self.db_path)
                        .ok()
                        .and_then(|conn| {
                            conn.query_row(
                                "SELECT 1 FROM transfers WHERE workspace = ?1 AND source = ?2 AND rel = ?3 AND size = ?4 AND done = 1",
                                params![ws_id, &source_id, &rel_key, size as i64],
                                |_| Ok(1i32),
                            )
                            .optional()
                            .ok()
                            .flatten()
                        })
                        .is_some()
                };
                if handled {
                    progress.skipped += 1;
                } else {
                    queued.push((file, rel, rel_key, size, observed));
                }
                flush(self, &progress, &mut entries, &mut last_notify, false);
            }

            // 3. Copy queued files after stability wait
            let vrc_target_root = root.join(VRC_IMPORT_DIR);
            let stable_dur = Duration::from_millis(self.stable_ms);

            for (file, rel, rel_key, size, observed) in queued {
                if cancel.load(Ordering::Relaxed) {
                    return Ok(());
                }
                if let Some(wait) = stable_dur.checked_sub(observed.elapsed()) {
                    let step = Duration::from_millis(25);
                    let deadline = Instant::now() + wait;
                    while Instant::now() < deadline {
                        if cancel.load(Ordering::Relaxed) {
                            return Ok(());
                        }
                        std::thread::sleep(step.min(deadline.saturating_duration_since(Instant::now())));
                    }
                }
                if cancel.load(Ordering::Relaxed) {
                    return Ok(());
                }

                let mut temp_file: Option<PathBuf> = None;
                let item_res = (|| -> Result<(), VrcImportError> {
                    let stat = fs::symlink_metadata(&file).map_err(|_| VrcImportError::new("io"))?;
                    let real = canonical_clean(&file).map_err(|_| VrcImportError::new("io"))?;
                    if !stat.is_file() || stat.len() != size || !same_path(&real, &file) {
                        progress.deferred += 1;
                        return Ok(());
                    }
                    let src_modified = stat.modified().ok();
                    let dir = target_directory(root, &rel, true)?
                        .ok_or_else(|| VrcImportError::new("targetUnavailable"))?;
                    let orig_name = file
                        .file_name()
                        .and_then(|n| n.to_str())
                        .ok_or_else(|| VrcImportError::new("io"))?;

                    let (dest, exists) = choose_destination(
                        &dir,
                        orig_name,
                        size,
                        |candidate| {
                            let cand_rel = rel_posix(&vrc_target_root, candidate)
                                .map(|s| if cfg!(windows) { s.to_lowercase() } else { s })
                                .unwrap_or_default();
                            if cand_rel != rel_key && source_names.contains(&cand_rel) {
                                return true;
                            }
                            let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
                            inner
                                .ensure_db(&self.db_path)
                                .ok()
                                .and_then(|conn| {
                                    conn.query_row(
                                        "SELECT 1 FROM transfers WHERE workspace = ?1 AND source = ?2 AND dest_key = ?3 AND rel != ?4 AND done = 1 LIMIT 1",
                                        params![ws_id, &source_id, &cand_rel, &rel_key],
                                        |_| Ok(1i32),
                                    )
                                    .optional()
                                    .ok()
                                    .flatten()
                                })
                                .is_some()
                        },
                        &file,
                        cancel,
                    )?;

                    let dest_name = dest
                        .file_name()
                        .map(|n| n.to_string_lossy().into_owned())
                        .unwrap_or_else(|| orig_name.to_string());
                    let dest_key = rel_posix(&vrc_target_root, &dest)
                        .map(|s| if cfg!(windows) { s.to_lowercase() } else { s })
                        .unwrap_or_else(|| dest_name.to_lowercase());

                    if cancel.load(Ordering::Relaxed) {
                        return Ok(());
                    }

                    if exists {
                        let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
                        let conn = inner
                            .ensure_db(&self.db_path)
                            .map_err(|_| VrcImportError::new("io"))?;
                        conn.execute(
                            "INSERT OR REPLACE INTO transfers VALUES (?1, ?2, ?3, ?4, ?5, ?6, NULL, 1)",
                            params![ws_id, &source_id, &rel_key, size as i64, &dest_name, &dest_key],
                        )
                        .map_err(|_| VrcImportError::new("io"))?;
                        progress.skipped += 1;
                        return Ok(());
                    }

                    let temp_name = format!(".vrcpa-vrc-{}.part", Uuid::new_v4());
                    let temp_path = dir.join(&temp_name);
                    temp_file = Some(temp_path.clone());

                    {
                        let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
                        let conn = inner
                            .ensure_db(&self.db_path)
                            .map_err(|_| VrcImportError::new("io"))?;
                        conn.execute(
                            "INSERT OR REPLACE INTO transfers VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 0)",
                            params![ws_id, &source_id, &rel_key, size as i64, &dest_name, &dest_key, &temp_name],
                        )
                        .map_err(|_| VrcImportError::new("io"))?;
                    }

                    // Stream copy to temp file with exclusive creation
                    {
                        let mut src_fh = File::open(&file).map_err(|_| VrcImportError::new("io"))?;
                        let mut dst_fh = OpenOptions::new()
                            .write(true)
                            .create_new(true)
                            .open(&temp_path)
                            .map_err(|_| VrcImportError::new("io"))?;
                        let mut buf = vec![0u8; 64 * 1024];
                        loop {
                            if cancel.load(Ordering::Relaxed) {
                                return Err(VrcImportError::new("aborted"));
                            }
                            let n = src_fh.read(&mut buf).map_err(|_| VrcImportError::new("io"))?;
                            if n == 0 {
                                break;
                            }
                            dst_fh
                                .write_all(&buf[..n])
                                .map_err(|_| VrcImportError::new("io"))?;
                        }
                        dst_fh.flush().map_err(|_| VrcImportError::new("io"))?;
                        if let Some(m) = src_modified {
                            let _ = dst_fh.set_modified(m);
                        }
                    }

                    let after_src = fs::symlink_metadata(&file).ok();
                    let staged = fs::symlink_metadata(&temp_path).ok();
                    if !after_src.as_ref().is_some_and(|m| m.is_file() && m.len() == size)
                        || !staged.as_ref().is_some_and(|m| m.len() == size)
                    {
                        progress.deferred += 1;
                        return Ok(());
                    }

                    target_directory(root, &rel, false)?;
                    if cancel.load(Ordering::Relaxed) {
                        return Ok(());
                    }

                    if let Err(err) = fs::hard_link(&temp_path, &dest) {
                        if matches!(
                            err.kind(),
                            std::io::ErrorKind::Unsupported | std::io::ErrorKind::CrossesDevices
                        ) {
                            return Err(VrcImportError::new("unsupportedTarget"));
                        }
                        return Err(VrcImportError::new("io"));
                    }
                    let _ = fs::remove_file(&temp_path);
                    temp_file = None;

                    {
                        let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
                        let conn = inner
                            .ensure_db(&self.db_path)
                            .map_err(|_| VrcImportError::new("io"))?;
                        conn.execute(
                            "INSERT OR REPLACE INTO transfers VALUES (?1, ?2, ?3, ?4, ?5, ?6, NULL, 1)",
                            params![ws_id, &source_id, &rel_key, size as i64, &dest_name, &dest_key],
                        )
                        .map_err(|_| VrcImportError::new("io"))?;
                    }

                    progress.added += 1;
                    describe(&dest, &mut entries);
                    Ok(())
                })();

                if let Some(tmp) = temp_file {
                    let _ = fs::remove_file(&tmp);
                }

                if let Err(err) = item_res {
                    if err.code == "aborted" || cancel.load(Ordering::Relaxed) {
                        return Ok(());
                    }
                    if err.code == "unsupportedTarget" {
                        return Err(err);
                    }
                    progress.failed += 1;
                    progress.error = Some(err.code.into());
                }
                flush(self, &progress, &mut entries, &mut last_notify, false);
            }

            Ok(())
        })();

        if let Err(err) = body {
            if !cancel.load(Ordering::Relaxed) {
                progress.failed += 1;
                fatal = Some(err.code);
            }
        }

        flush(self, &progress, &mut entries, &mut last_notify, true);

        if !cancel.load(Ordering::Relaxed) {
            let report = VrcImportReport {
                added: progress.added,
                skipped: progress.skipped,
                deferred: progress.deferred,
                failed: progress.failed,
                error: fatal.map(str::to_string).or(progress.error),
                at: now_ms(),
            };
            let report_json = serde_json::to_string(&report).unwrap_or_default();
            let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            if let Ok(conn) = inner.ensure_db(&self.db_path) {
                let _ = conn.execute(
                    "UPDATE profiles SET report = ?1 WHERE workspace = ?2 AND source = ?3",
                    params![&report_json, ws_id, &profile.source],
                );
            }
            if let Some(s) = &mut inner.session {
                if s.workspace == workspace {
                    s.report = Some(report);
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn imports_dedups_rejects_overlap_and_persists_sqlite_state() {
        let base = std::env::temp_dir().join(format!("vrcpa-vrcimport-test-{}", Uuid::new_v4()));
        let ws = base.join("workspace");
        let album = base.join("fake_vrchat_album");
        let db = base.join("vrc-import.sqlite");
        fs::create_dir_all(&ws).unwrap();
        fs::create_dir_all(album.join("2026-05")).unwrap();

        let p1 = album.join("2026-05").join("VRChat_2026-05-01_10-00-00.png");
        fs::write(&p1, b"\x89PNG\r\n\x1a\nfake-image-payload-1").unwrap();

        let album_clone = album.clone();
        let svc = VrcImportService::with_options(
            db.clone(),
            10,
            Arc::new(move || album_clone.clone()),
            Arc::new(|| false),
        );

        let received = Arc::new(Mutex::new(Vec::<WorkspaceEntry>::new()));
        let recv_c = Arc::clone(&received);
        svc.set_callbacks(
            |_| {},
            move |ev| {
                recv_c.lock().unwrap().extend(ev.entries);
            },
        );

        let ws_str = ws.to_string_lossy().into_owned();
        svc.activate(&ws_str).unwrap();

        // Overlapping source must be rejected
        let overlap = svc.offer(&ws_str, Some(&ws), false);
        assert_eq!(overlap.error.as_deref(), Some("overlap"));

        // Valid detected source offer + configure
        let offered = svc.offer(&ws_str, None, true);
        assert!(offered.error.is_none());
        let token = offered.candidate.unwrap().token;

        svc.configure(&ws_str, Some(&token), "manual", true).unwrap();
        svc.sync(&ws_str).unwrap();

        for _ in 0..100 {
            if svc.state().progress.is_none() && svc.state().last.is_some() {
                break;
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }

        let st1 = svc.state();
        assert_eq!(st1.last.as_ref().map(|r| r.added), Some(1));
        assert_eq!(st1.last.as_ref().map(|r| r.failed), Some(0));
        assert!(ws.join("VRC_Photos/2026-05/VRChat_2026-05-01_10-00-00.png").is_file());
        assert_eq!(received.lock().unwrap().len(), 1);

        // Second sync skips already-transferred file
        svc.sync(&ws_str).unwrap();
        for _ in 0..100 {
            let st = svc.state();
            if st.progress.is_none() && st.last.as_ref().is_some_and(|r| r.skipped == 1) {
                break;
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
        assert_eq!(svc.state().last.as_ref().map(|r| r.added), Some(0));
        assert_eq!(svc.state().last.as_ref().map(|r| r.skipped), Some(1));

        svc.close();
        let _ = fs::remove_dir_all(&base);
    }

    #[tokio::test]
    async fn recovers_pending_transfer_and_cleans_leftover_temp_file() {
        let base = std::env::temp_dir().join(format!("vrcpa-vrcrecover-test-{}", Uuid::new_v4()));
        let ws = base.join("ws");
        let album = base.join("album");
        let db = base.join("vrc-import.sqlite");
        fs::create_dir_all(ws.join(VRC_IMPORT_DIR)).unwrap();
        fs::create_dir_all(&album).unwrap();

        let src_photo = album.join("shot.png");
        let payload = b"\x89PNG\r\n\x1a\nrecovered-bytes";
        fs::write(&src_photo, payload).unwrap();
        // Simulate interrupted transfer where final file was linked before temp unlink & DB commit
        let dest_photo = ws.join(VRC_IMPORT_DIR).join("shot.png");
        let leftover_tmp = ws.join(VRC_IMPORT_DIR).join(".vrcpa-vrc-old.part");
        fs::write(&dest_photo, payload).unwrap();
        fs::write(&leftover_tmp, payload).unwrap();

        let album_c = album.clone();
        let svc = VrcImportService::with_options(
            db.clone(),
            5,
            Arc::new(move || album_c.clone()),
            Arc::new(|| false),
        );
        let ws_str = ws.to_string_lossy().into_owned();
        svc.activate(&ws_str).unwrap();
        let offered = svc.offer(&ws_str, None, true);
        let tok = offered.candidate.unwrap().token;
        svc.configure(&ws_str, Some(&tok), "manual", true).unwrap();

        // Inject a done=0 pending transfer row into SQLite
        {
            let ws_real = canonical_clean(&ws).unwrap();
            let alb_real = canonical_clean(&album).unwrap();
            let conn = Connection::open(&db).unwrap();
            conn.execute(
                "INSERT INTO transfers VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 0)",
                params![
                    path_key(&ws_real),
                    path_key(&alb_real),
                    "shot.png",
                    payload.len() as i64,
                    "shot.png",
                    "shot.png",
                    ".vrcpa-vrc-old.part"
                ],
            )
            .unwrap();
        }

        svc.sync(&ws_str).unwrap();
        for _ in 0..100 {
            if svc.state().progress.is_none() && svc.state().last.is_some() {
                break;
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }

        assert!(!leftover_tmp.exists(), "leftover .part file should be cleaned up");
        assert_eq!(svc.state().last.as_ref().map(|r| r.added), Some(1));
        assert_eq!(svc.state().last.as_ref().map(|r| r.skipped), Some(1));

        svc.close();
        let _ = fs::remove_dir_all(&base);
    }
}
