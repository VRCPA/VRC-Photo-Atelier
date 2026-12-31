use crate::brand::brand;
use crate::gallery::scan::{scan_photos, ScanOptions, ScanProgressPayload, ScanResult};
use crate::gallery::sidecar::{read_sidecar_file, MAX_SIDECAR_BYTES};
use crate::gallery::{
    canonical_clean, discover_entry, ext_lower, files_equal, is_photo, path_key, photo_extensions,
    rel_posix, same_path, strip_verbatim, vrc_photo_dir, GalleryVisibleRange, WorkspaceEntry,
    LEGACY_EXPORT_DIR, VRC_IMPORT_DIR,
};
use crate::l10n::tr;
use crate::path_boundary::resolve_workspace_path;
use crate::{ActiveScan, AppState, WorkspaceRoot};
use serde::Serialize;
use serde_json::Value;
use std::collections::{HashMap, HashSet};
use std::fs::{self, File, OpenOptions};
use std::io;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use tauri::{Emitter, State};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_opener::OpenerExt;
use tokio::sync::oneshot;
use uuid::Uuid;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceStateReply {
    pub workspace: Option<String>,
    pub last_workspace: Option<String>,
    pub recent: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspacePick {
    pub dir: String,
    pub vrc_dir: Option<String>,
    pub acknowledged: bool,
}

#[derive(Debug, Clone, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ImportPathsResult {
    pub entries: Vec<WorkspaceEntry>,
    pub added: usize,
    pub duplicate: usize,
    pub failed: usize,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeletePhotoResult {
    pub ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct CachedEntriesEvent {
    request_id: String,
    patches_json: String,
}

fn resolve_abs_dir(dir: &str) -> PathBuf {
    let p = PathBuf::from(dir);
    if p.is_absolute() {
        strip_verbatim(&p)
    } else {
        std::env::current_dir()
            .map(|cwd| strip_verbatim(&cwd.join(&p)))
            .unwrap_or(p)
    }
}

fn build_workspace_pick(
    dir: &str,
    vrc_warned: &[String],
    force_warn: bool,
) -> Option<WorkspacePick> {
    if dir.is_empty() {
        return None;
    }
    let abs = resolve_abs_dir(dir);
    let vrc = vrc_photo_dir(&abs);
    let key = path_key(&abs);
    let acked = vrc.is_some() && !force_warn && vrc_warned.iter().any(|k| k == &key);
    Some(WorkspacePick {
        dir: abs.to_string_lossy().into_owned(),
        vrc_dir: vrc.map(|p| p.to_string_lossy().into_owned()),
        acknowledged: acked,
    })
}

fn current_workspace_paths(state: &AppState) -> Option<(PathBuf, PathBuf)> {
    state
        .workspace
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .as_ref()
        .map(|w| (w.path.clone(), w.real.clone()))
}

fn resolve_in_workspace(state: &AppState, rel: &str) -> Option<PathBuf> {
    let (root, real) = current_workspace_paths(state)?;
    resolve_workspace_path(&root, &real, rel)
}

#[tauri::command]
pub async fn ws_get_state(state: State<'_, AppState>) -> Result<WorkspaceStateReply, String> {
    let (workspace, last_workspace, recent) = {
        let cfg = state.config.lock().unwrap_or_else(|e| e.into_inner());
        let ws = state
            .workspace
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .as_ref()
            .map(|w| w.path.to_string_lossy().into_owned());
        (ws, cfg.last_workspace.clone(), cfg.recent.clone())
    };

    tokio::task::spawn_blocking(move || {
        let last_ok = last_workspace.filter(|p| Path::new(p).is_dir());
        let recent_ok: Vec<String> = recent
            .into_iter()
            .filter(|p| Path::new(p).is_dir())
            .collect();
        WorkspaceStateReply {
            workspace,
            last_workspace: last_ok,
            recent: recent_ok,
        }
    })
    .await
    .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn ws_choose(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<Option<WorkspacePick>, String> {
    let (lang, default_dir, vrc_warned) = {
        let cfg = state.config.lock().unwrap_or_else(|e| e.into_inner());
        let ws = state
            .workspace
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .as_ref()
            .map(|w| w.path.clone());
        let start = ws
            .or_else(|| cfg.last_workspace.as_deref().map(PathBuf::from))
            .filter(|p| p.is_dir())
            .or_else(dirs::picture_dir);
        (
            cfg.language().map(str::to_string),
            start,
            cfg.vrc_warned.clone(),
        )
    };

    let mut picker = app
        .dialog()
        .file()
        .set_title(tr(lang.as_deref(), "chooseWs", &[]));
    if let Some(dir) = default_dir {
        picker = picker.set_directory(dir);
    }
    let (tx, rx) = oneshot::channel();
    picker.pick_folder(move |folder| {
        let _ = tx.send(folder);
    });
    let Some(chosen) = rx.await.ok().flatten().and_then(|fp| fp.into_path().ok()) else {
        return Ok(None);
    };
    let chosen_str = chosen.to_string_lossy().into_owned();
    tokio::task::spawn_blocking(move || {
        let _ = fs::create_dir_all(&chosen);
        build_workspace_pick(&chosen_str, &vrc_warned, true)
    })
    .await
    .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn ws_open(
    state: State<'_, AppState>,
    dir: String,
) -> Result<Option<WorkspacePick>, String> {
    let vrc_warned = {
        let cfg = state.config.lock().unwrap_or_else(|e| e.into_inner());
        cfg.vrc_warned.clone()
    };
    tokio::task::spawn_blocking(move || build_workspace_pick(&dir, &vrc_warned, false))
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn ws_commit(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
    dir: String,
    confirmed: bool,
) -> Result<String, String> {
    // Wait for any in-flight disk cache cleanup before switching workspace
    let _cleanup_wait = state.storage_cleanup_lock.lock().await;
    drop(_cleanup_wait);

    let (lang, vrc_warned) = {
        let cfg = state.config.lock().unwrap_or_else(|e| e.into_inner());
        (cfg.language().map(str::to_string), cfg.vrc_warned.clone())
    };
    let l = lang.as_deref();

    let abs = resolve_abs_dir(&dir);
    if !abs.is_dir() {
        let p_str = abs.to_string_lossy().into_owned();
        return Err(tr(l, "wsMissing", &[("p", &p_str)]));
    }

    if let Some(pick) = build_workspace_pick(&dir, &vrc_warned, false) {
        if pick.vrc_dir.is_some() {
            let key = path_key(Path::new(&pick.dir));
            let already = vrc_warned.iter().any(|k| k == &key);
            if !confirmed && !already {
                return Err(tr(l, "vrcConfirm", &[]));
            }
            if !already {
                let mut cfg = state.config.lock().unwrap_or_else(|e| e.into_inner());
                let mut next = vec![key];
                next.extend(cfg.vrc_warned.iter().cloned());
                next.truncate(20);
                cfg.vrc_warned = next;
                cfg.save(&state.user_data)?;
            }
        }
    }

    let real = canonical_clean(&abs).map_err(|e| e.to_string())?;
    let abs_str = abs.to_string_lossy().into_owned();

    let previous = {
        let mut ws_guard = state.workspace.lock().unwrap_or_else(|e| e.into_inner());
        let prev = ws_guard
            .as_ref()
            .map(|w| w.path.to_string_lossy().into_owned());
        *ws_guard = Some(WorkspaceRoot {
            path: abs.clone(),
            real,
        });
        prev
    };

    {
        let mut cfg = state.config.lock().unwrap_or_else(|e| e.into_inner());
        cfg.last_workspace = Some(abs_str.clone());
        let mut recent = vec![abs_str.clone()];
        for item in &cfg.recent {
            if !same_path(&resolve_abs_dir(item), &abs) {
                recent.push(item.clone());
            }
        }
        recent.truncate(8);
        cfg.recent = recent;
        cfg.save(&state.user_data)?;
    }

    let _ = window.set_title(&format!("{} — {}", brand().name, abs_str));

    if previous.as_deref() != Some(abs_str.as_str()) {
        state.vrc_import.detach();
    }
    state.indexer.cancel_current();
    state.thumbnails.reset_visible();
    {
        let mut gen = state
            .visibility_generation
            .lock()
            .unwrap_or_else(|e| e.into_inner());
        *gen = None;
    }
    if let Some(active) = state
        .active_scan
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .take()
    {
        active.cancel.store(true, Ordering::Relaxed);
    }

    state.livecam_bridge.notify_sync_async(serde_json::json!({
        "workspace": abs_str,
        "vrcImport": state.vrc_import.state(),
    }));

    Ok(abs_str)
}

#[tauri::command]
pub fn ws_forget(state: State<'_, AppState>, dir: String) -> Result<Vec<String>, String> {
    let mut cfg = state.config.lock().unwrap_or_else(|e| e.into_inner());
    cfg.recent.retain(|p| p != &dir);
    if cfg.last_workspace.as_deref() == Some(dir.as_str()) {
        cfg.last_workspace = None;
    }
    cfg.save(&state.user_data)?;
    Ok(cfg.recent.clone())
}

#[tauri::command]
pub async fn ws_scan(state: State<'_, AppState>) -> Result<Vec<WorkspaceEntry>, String> {
    let Some((root, _)) = current_workspace_paths(&state) else {
        return Ok(Vec::new());
    };
    let export_sub = {
        let cfg = state.config.lock().unwrap_or_else(|e| e.into_inner());
        cfg.export_subfolder()
    };
    tokio::task::spawn_blocking(move || {
        let opts = ScanOptions::for_workspace(
            root,
            vec![LEGACY_EXPORT_DIR.into(), export_sub],
            vec![VRC_IMPORT_DIR.into()],
        );
        let cancel = AtomicBool::new(false);
        let mut all = Vec::new();
        scan_photos(&opts, &cancel, |_, _, _, _, _, entries| {
            all.extend(entries);
        })
        .map_err(|e| e.to_string())?;
        Ok::<Vec<WorkspaceEntry>, String>(all)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn ws_scan_stream(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
    request_id: String,
) -> Result<ScanResult, String> {
    let (lang, export_sub) = {
        let cfg = state.config.lock().unwrap_or_else(|e| e.into_inner());
        (cfg.language().map(str::to_string), cfg.export_subfolder())
    };
    let Some((root, _)) = current_workspace_paths(&state) else {
        return Err(tr(lang.as_deref(), "noWs", &[]));
    };
    if request_id.is_empty() || request_id.len() > 100 {
        return Err("Invalid scan ID".into());
    }

    let cancel = Arc::new(AtomicBool::new(false));
    {
        let mut active = state.active_scan.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(prev) = active.take() {
            prev.cancel.store(true, Ordering::Relaxed);
        }
        *active = Some(ActiveScan {
            request_id: request_id.clone(),
            cancel: Arc::clone(&cancel),
        });
    }

    state.indexer.cancel_current();

    // Deliver cached predictions strictly BEFORE scan progress batches (prevents reconciliation races).
    let indexer_for_cache = state.indexer.clone();
    let req_for_cache = request_id.clone();
    let root_for_cache = root.clone();
    let patches_json = tokio::task::spawn_blocking(move || {
        indexer_for_cache.load_cache_packed(&req_for_cache, &root_for_cache, 10_000)
    })
    .await
    .unwrap_or_else(|_| "[]".into());

    if !cancel.load(Ordering::Relaxed) {
        let _ = window.emit(
            "ws:cachedEntries",
            CachedEntriesEvent {
                request_id: request_id.clone(),
                patches_json,
            },
        );
    }

    let opts = ScanOptions::for_workspace(
        root.clone(),
        vec![LEGACY_EXPORT_DIR.into(), export_sub],
        vec![VRC_IMPORT_DIR.into()],
    );
    let cancel_for_scan = Arc::clone(&cancel);
    let win_for_scan = window.clone();
    let indexer_for_scan = state.indexer.clone();
    let req_for_scan = request_id.clone();
    let root_for_scan = root.clone();

    let scan_res = tokio::task::spawn_blocking(move || {
        scan_photos(
            &opts,
            &cancel_for_scan,
            |loaded, discovered, skipped, limited, discovery_done, entries| {
                if cancel_for_scan.load(Ordering::Relaxed) {
                    return;
                }
                let payload = ScanProgressPayload {
                    request_id: req_for_scan.clone(),
                    loaded,
                    discovered,
                    skipped,
                    limited,
                    discovery_done,
                    entries: entries.clone(),
                };
                if win_for_scan.emit("ws:scanProgress", &payload).is_err() {
                    cancel_for_scan.store(true, Ordering::Relaxed);
                    return;
                }
                if !entries.is_empty() {
                    indexer_for_scan.start(&req_for_scan, &root_for_scan, entries);
                }
            },
        )
    })
    .await
    .map_err(|e| e.to_string())?
    .map_err(|e| e.to_string());

    {
        let mut active = state.active_scan.lock().unwrap_or_else(|e| e.into_inner());
        if active
            .as_ref()
            .is_some_and(|a| a.request_id == request_id)
        {
            *active = None;
        }
    }

    let result = scan_res?;
    let complete = !result.cancelled && !result.limited && result.skipped == 0;
    let idx_finish = state.indexer.clone();
    let req_finish = request_id.clone();
    let _ = tokio::task::spawn_blocking(move || idx_finish.finish(&req_finish, complete)).await;
    Ok(result)
}

#[tauri::command]
pub fn ws_cancel_scan(state: State<'_, AppState>, request_id: String) {
    let mut active = state.active_scan.lock().unwrap_or_else(|e| e.into_inner());
    if active
        .as_ref()
        .is_some_and(|a| a.request_id == request_id)
    {
        if let Some(job) = active.take() {
            job.cancel.store(true, Ordering::Relaxed);
        }
    }
    state.indexer.cancel(&request_id);
}

pub(crate) fn import_paths_sync(
    root: &Path,
    root_real: &Path,
    paths: &[String],
) -> (ImportPathsResult, Vec<WorkspaceEntry>) {
    let mut result = ImportPathsResult::default();
    let mut added_entries = Vec::new();
    let mut dir_names_cache: HashMap<PathBuf, HashSet<String>> = HashMap::new();
    let sidecar_ext = &brand().sidecar_ext;

    fn discover_imported(
        abs: &Path,
        root: &Path,
        cache: &mut HashMap<PathBuf, HashSet<String>>,
    ) -> io::Result<WorkspaceEntry> {
        let dir = abs.parent().unwrap_or(root).to_path_buf();
        let names = cache.entry(dir.clone()).or_insert_with(|| {
            fs::read_dir(&dir)
                .map(|rd| {
                    rd.flatten()
                        .map(|e| e.file_name().to_string_lossy().into_owned())
                        .collect()
                })
                .unwrap_or_default()
        });
        discover_entry(abs, root, names)
    }

    let mut worklist: Vec<PathBuf> = paths
        .iter()
        .filter(|s| !s.is_empty())
        .map(|s| resolve_abs_dir(s))
        .collect();

    let mut idx = 0usize;
    while idx < worklist.len() {
        let abs = worklist[idx].clone();
        idx += 1;
        let Ok(st) = fs::metadata(&abs) else {
            result.failed += 1;
            continue;
        };
        if st.is_dir() {
            if let Ok(rd) = fs::read_dir(&abs) {
                let mut children: Vec<PathBuf> = rd
                    .flatten()
                    .filter_map(|e| {
                        let name = e.file_name().to_string_lossy().into_owned();
                        if is_photo(&name) {
                            Some(e.path())
                        } else {
                            None
                        }
                    })
                    .collect();
                children.sort();
                // Insert immediate children preserving original ordering
                for (offset, child) in children.into_iter().enumerate() {
                    worklist.insert(idx + offset, child);
                }
            } else {
                result.failed += 1;
            }
            continue;
        }
        let fname = abs
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or_default();
        if !is_photo(fname) {
            continue;
        }
        if !st.is_file() {
            result.failed += 1;
            continue;
        }

        // Check if file already resides inside workspace
        if let Some(rel) = rel_posix(root, &abs) {
            if let Some(resolved) = resolve_workspace_path(root, root_real, &rel) {
                if same_path(&resolved, &abs) {
                    match discover_imported(&abs, root, &mut dir_names_cache) {
                        Ok(entry) => {
                            result.entries.push(entry);
                            result.duplicate += 1;
                        }
                        Err(_) => result.failed += 1,
                    }
                    continue;
                }
            }
        }

        let ext = ext_lower(fname);
        let dot_idx = fname.rfind('.').filter(|&i| i > 0);
        let (base, orig_ext) = match dot_idx {
            Some(i) if !ext.is_empty() => (&fname[..i], &fname[i..]),
            _ => (fname, ""),
        };

        let mut dest = root.join(format!("{base}{orig_ext}"));
        let mut matched_existing = false;
        let mut copy_ok = false;

        for i in 1u64.. {
            match fs::symlink_metadata(&dest) {
                Ok(ds) => {
                    if ds.is_file()
                        && ds.len() == st.len()
                        && files_equal(&abs, &dest, None).unwrap_or(false)
                    {
                        matched_existing = true;
                        copy_ok = true;
                        break;
                    }
                    dest = root.join(format!("{base} ({i}){orig_ext}"));
                    continue;
                }
                Err(err) if err.kind() == io::ErrorKind::NotFound => {}
                Err(_) => break,
            }
            let side_path = PathBuf::from(format!("{}{}", dest.display(), sidecar_ext));
            match fs::symlink_metadata(&side_path) {
                Ok(_) => {
                    dest = root.join(format!("{base} ({i}){orig_ext}"));
                    continue;
                }
                Err(err) if err.kind() == io::ErrorKind::NotFound => {}
                Err(_) => break,
            }
            // Exclusive create + stream copy (COPYFILE_EXCL equivalent)
            match OpenOptions::new().write(true).create_new(true).open(&dest) {
                Ok(mut dst_fh) => {
                    let copied = File::open(&abs).and_then(|mut src_fh| io::copy(&mut src_fh, &mut dst_fh));
                    if copied.is_ok() {
                        copy_ok = true;
                        break;
                    } else {
                        let _ = fs::remove_file(&dest);
                        break;
                    }
                }
                Err(err) if err.kind() == io::ErrorKind::AlreadyExists => {
                    dest = root.join(format!("{base} ({i}){orig_ext}"));
                    continue;
                }
                Err(_) => break,
            }
        }

        if !copy_ok {
            result.failed += 1;
            continue;
        }
        if let (Some(parent), Some(dest_name)) = (dest.parent(), dest.file_name()) {
            if let Some(set) = dir_names_cache.get_mut(parent) {
                set.insert(dest_name.to_string_lossy().into_owned());
            }
        }
        match discover_imported(&dest, root, &mut dir_names_cache) {
            Ok(entry) => {
                result.entries.push(entry.clone());
                if matched_existing {
                    result.duplicate += 1;
                } else {
                    result.added += 1;
                    added_entries.push(entry);
                }
            }
            Err(_) => result.failed += 1,
        }
    }

    (result, added_entries)
}

async fn run_import_paths(
    state: &AppState,
    paths: Vec<String>,
) -> Result<ImportPathsResult, String> {
    let lang = {
        let cfg = state.config.lock().unwrap_or_else(|e| e.into_inner());
        cfg.language().map(str::to_string)
    };
    let Some((root, root_real)) = current_workspace_paths(state) else {
        return Err(tr(lang.as_deref(), "noWs", &[]));
    };
    let root_for_task = root.clone();
    let (res, added) =
        tokio::task::spawn_blocking(move || import_paths_sync(&root_for_task, &root_real, &paths))
            .await
            .map_err(|e| e.to_string())?;

    if !added.is_empty() {
        state.index_imported(&root, added);
    }
    Ok(res)
}

#[tauri::command]
pub async fn ws_import_dialog(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<ImportPathsResult, String> {
    let lang = {
        let cfg = state.config.lock().unwrap_or_else(|e| e.into_inner());
        cfg.language().map(str::to_string)
    };
    if current_workspace_paths(&state).is_none() {
        return Err(tr(lang.as_deref(), "noWs", &[]));
    }
    let l = lang.as_deref();
    let exts: Vec<&str> = photo_extensions()
        .into_iter()
        .map(|e| e.trim_start_matches('.'))
        .collect();
    let (tx, rx) = oneshot::channel();
    app.dialog()
        .file()
        .set_title(tr(l, "importTitle", &[]))
        .add_filter(tr(l, "photos", &[]), &exts)
        .add_filter(tr(l, "allFiles", &[]), &["*"])
        .pick_files(move |files| {
            let _ = tx.send(files);
        });
    let Some(picked) = rx.await.ok().flatten() else {
        return Ok(ImportPathsResult::default());
    };
    let paths: Vec<String> = picked
        .into_iter()
        .filter_map(|fp| fp.into_path().ok())
        .map(|p| p.to_string_lossy().into_owned())
        .collect();
    run_import_paths(&state, paths).await
}

#[tauri::command]
pub async fn ws_import_paths(
    state: State<'_, AppState>,
    paths: Vec<String>,
) -> Result<ImportPathsResult, String> {
    run_import_paths(&state, paths).await
}

#[tauri::command]
pub async fn ws_read_sidecar(
    state: State<'_, AppState>,
    rel: String,
) -> Result<Option<Value>, String> {
    let lang = {
        let cfg = state.config.lock().unwrap_or_else(|e| e.into_inner());
        cfg.language().map(str::to_string)
    };
    let l = lang.as_deref();
    let Some(_abs) = resolve_in_workspace(&state, &rel) else {
        return Err(tr(l, "badPath", &[]));
    };
    if !is_photo(&rel) {
        return Err(tr(l, "badPath", &[]));
    }
    let side_rel = format!("{rel}{}", brand().sidecar_ext);
    let Some(side_abs) = resolve_in_workspace(&state, &side_rel) else {
        return Err(tr(l, "badPath", &[]));
    };

    let bad_data = tr(l, "badData", &[]);
    tokio::task::spawn_blocking(move || {
        if !side_abs.exists() {
            return Ok(None);
        }
        let read = read_sidecar_file(&side_abs)?;
        let parsed: Value = serde_json::from_str(&read.text).map_err(|_| bad_data.clone())?;
        if !parsed.is_object() {
            return Err(bad_data);
        }
        Ok(Some(parsed))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn ws_save_sidecar(
    state: State<'_, AppState>,
    rel: String,
    text: String,
) -> Result<String, String> {
    let lang = {
        let cfg = state.config.lock().unwrap_or_else(|e| e.into_inner());
        cfg.language().map(str::to_string)
    };
    let l = lang.as_deref();
    let Some((root, _)) = current_workspace_paths(&state) else {
        return Err(tr(l, "badPath", &[]));
    };
    let Some(abs) = resolve_in_workspace(&state, &rel) else {
        return Err(tr(l, "badPath", &[]));
    };
    if !is_photo(&rel) {
        return Err(tr(l, "badPath", &[]));
    }
    if (text.len() as u64) > MAX_SIDECAR_BYTES {
        return Err(tr(l, "badData", &[]));
    }
    let side_rel = format!("{rel}{}", brand().sidecar_ext);
    let Some(dest) = resolve_in_workspace(&state, &side_rel) else {
        return Err(tr(l, "badPath", &[]));
    };

    let photo_lock = state.photo_lock(&abs);
    let _guard = photo_lock.lock().await;

    // Re-verify workspace and destination under lock
    let still_valid = current_workspace_paths(&state)
        .is_some_and(|(cur_root, cur_real)| {
            same_path(&cur_root, &root)
                && resolve_workspace_path(&cur_root, &cur_real, &side_rel)
                    .is_some_and(|p| same_path(&p, &dest))
        });
    if !still_valid || !abs.exists() {
        return Err(tr(l, "badPath", &[]));
    }

    let dest_for_write = dest.clone();
    let indexer = state.indexer.clone();
    let root_for_idx = root.clone();
    let rel_for_idx = rel.clone();
    tokio::task::spawn_blocking(move || {
        let tmp = PathBuf::from(format!("{}.{}.tmp", dest_for_write.display(), Uuid::new_v4()));
        let write_res = fs::write(&tmp, text.as_bytes()).and_then(|_| fs::rename(&tmp, &dest_for_write));
        if let Err(err) = write_res {
            let _ = fs::remove_file(&tmp);
            return Err(err.to_string());
        }
        indexer.update_sidecar(&root_for_idx, &rel_for_idx);
        Ok::<(), String>(())
    })
    .await
    .map_err(|e| e.to_string())??;

    Ok(dest
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default())
}

#[tauri::command]
pub async fn ws_delete_photo(
    state: State<'_, AppState>,
    rel: String,
) -> Result<DeletePhotoResult, String> {
    let Some((root, _)) = current_workspace_paths(&state) else {
        return Ok(DeletePhotoResult {
            ok: false,
            error: Some("badPath".into()),
        });
    };
    let Some(abs) = resolve_in_workspace(&state, &rel) else {
        return Ok(DeletePhotoResult {
            ok: false,
            error: Some("badPath".into()),
        });
    };
    if !is_photo(&rel) {
        return Ok(DeletePhotoResult {
            ok: false,
            error: Some("badPath".into()),
        });
    }

    let photo_lock = state.photo_lock(&abs);
    let _guard = photo_lock.lock().await;

    let side_rel = format!("{rel}{}", brand().sidecar_ext);
    let still_root = current_workspace_paths(&state).is_some_and(|(r, _)| same_path(&r, &root));
    if !still_root {
        return Ok(DeletePhotoResult {
            ok: false,
            error: Some("badPath".into()),
        });
    }
    let side_abs = resolve_in_workspace(&state, &side_rel);
    let indexer = state.indexer.clone();
    let res = tokio::task::spawn_blocking(move || {
        trash::delete(&abs).map_err(|e| e.to_string())?;
        if let Some(side) = side_abs {
            if side.exists() {
                let _ = trash::delete(&side);
            }
        }
        indexer.remove(&root, &rel);
        Ok::<(), String>(())
    })
    .await
    .map_err(|e| e.to_string())
    .and_then(|r| r);

    match res {
        Ok(()) => Ok(DeletePhotoResult {
            ok: true,
            error: None,
        }),
        Err(msg) => Ok(DeletePhotoResult {
            ok: false,
            error: Some(msg.chars().take(200).collect()),
        }),
    }
}

#[tauri::command]
pub fn ws_reveal(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    rel: Option<String>,
) -> Result<(), String> {
    let Some((root, _)) = current_workspace_paths(&state) else {
        return Ok(());
    };
    if let Some(rel_str) = rel.filter(|s| !s.is_empty()) {
        if let Some(abs) = resolve_in_workspace(&state, &rel_str) {
            return app
                .opener()
                .reveal_item_in_dir(&abs)
                .map_err(|e| e.to_string());
        }
    }
    app.opener()
        .open_path(root.to_string_lossy().as_ref(), None::<&str>)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn gallery_visible(state: State<'_, AppState>, range: GalleryVisibleRange) {
    if range.generation < 0
        || range.visible.len() > 10_000
        || range.prefetch.len() > 10_000
    {
        return;
    }
    let Some((root, real)) = current_workspace_paths(&state) else {
        return;
    };
    if !range
        .visible
        .iter()
        .chain(range.prefetch.iter())
        .all(|rel| resolve_workspace_path(&root, &real, rel).is_some())
    {
        return;
    }
    {
        let mut gen_guard = state
            .visibility_generation
            .lock()
            .unwrap_or_else(|e| e.into_inner());
        if let Some(prev) = *gen_guard {
            if range.generation <= prev {
                return;
            }
        } else {
            state.thumbnails.reset_visible();
        }
        *gen_guard = Some(range.generation);
    }
    state.thumbnails.set_visible(&range);
    state.indexer.set_visible(range);
}

#[tauri::command]
pub fn meta_retry(state: State<'_, AppState>, rels: Vec<String>) {
    if rels.len() > 10_000 {
        return;
    }
    let Some((root, real)) = current_workspace_paths(&state) else {
        return;
    };
    let valid: Vec<String> = rels
        .into_iter()
        .filter(|rel| resolve_workspace_path(&root, &real, rel).is_some())
        .collect();
    if !valid.is_empty() {
        state.indexer.retry(&valid);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn imports_copies_dedups_and_avoids_dangling_sidecars() {
        let base = std::env::temp_dir().join(format!("vrcpa-wsimport-test-{}", Uuid::new_v4()));
        let ws = base.join("ws");
        let src_dir = base.join("src");
        fs::create_dir_all(&ws).unwrap();
        fs::create_dir_all(&src_dir).unwrap();

        let ws_real = canonical_clean(&ws).unwrap();
        // Pre-existing dangling sidecar reserves `dup.png`
        fs::write(ws.join("dup.png.vrcpa"), b"{}").unwrap();
        let src_dup = src_dir.join("dup.png");
        fs::write(&src_dup, b"photo-bytes-1").unwrap();

        let (r1, added1) = import_paths_sync(
            &ws,
            &ws_real,
            &[src_dir.to_string_lossy().into_owned()],
        );
        assert_eq!(r1.added, 1);
        assert_eq!(r1.duplicate, 0);
        assert_eq!(r1.failed, 0);
        assert_eq!(added1[0].name, "dup (1).png");
        assert!(ws.join("dup (1).png").is_file());

        // Re-importing same bytes into workspace is detected as duplicate
        let (r2, added2) = import_paths_sync(
            &ws,
            &ws_real,
            &[src_dup.to_string_lossy().into_owned()],
        );
        assert_eq!(r2.added, 0);
        assert_eq!(r2.duplicate, 1);
        assert!(added2.is_empty());

        let _ = fs::remove_dir_all(&base);
    }
}
