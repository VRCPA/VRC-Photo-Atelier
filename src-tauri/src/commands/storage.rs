use crate::gallery::thumb_disk_cache::ThumbStorageUsage;
use crate::gallery::StorageAmount;
use crate::l10n::tr;
use crate::AppState;
use serde::Serialize;
use std::collections::HashSet;
use tauri::State;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiskStorageUsage {
    pub workspace: Option<String>,
    pub thumbnails: Option<ThumbStorageUsage>,
    pub metadata: Option<StorageAmount>,
    pub metadata_busy: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(untagged)]
pub enum CacheClearItem {
    Done {
        target: String,
        status: &'static str,
        count: u64,
        bytes: u64,
        failed: u64,
    },
    Other {
        target: String,
        status: &'static str,
    },
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiskCacheCleanup {
    pub workspace_changed: bool,
    pub results: Vec<CacheClearItem>,
}

#[tauri::command]
pub async fn storage_usage(state: State<'_, AppState>) -> Result<DiskStorageUsage, String> {
    let ws = state
        .workspace
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .as_ref()
        .map(|w| w.path.clone());
    let ws_str = ws.as_ref().map(|p| p.to_string_lossy().into_owned());
    let thumbs_svc = state.thumbnails.clone();
    let idx_svc = state.indexer.clone();
    let has_active_scan = state
        .active_scan
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .is_some();

    let (thumbnails, metadata) = tokio::task::spawn_blocking(move || {
        let t = Some(thumbs_svc.storage_usage(ws.as_deref()));
        let m = idx_svc.storage_usage().ok();
        (t, m)
    })
    .await
    .map_err(|e| e.to_string())?;

    let metadata_busy = has_active_scan || state.indexer.is_busy();
    Ok(DiskStorageUsage {
        workspace: ws_str,
        thumbnails,
        metadata,
        metadata_busy,
    })
}

#[tauri::command]
pub async fn storage_clear(
    state: State<'_, AppState>,
    targets: Vec<String>,
    expected_workspace: Option<String>,
) -> Result<DiskCacheCleanup, String> {
    let lang = {
        let cfg = state.config.lock().unwrap_or_else(|e| e.into_inner());
        cfg.language().map(str::to_string)
    };
    let unique: HashSet<&str> = targets.iter().map(String::as_str).collect();
    if targets.is_empty()
        || targets.len() > 2
        || unique.len() != targets.len()
        || targets
            .iter()
            .any(|t| t != "thumbnails" && t != "metadata")
    {
        return Err(tr(lang.as_deref(), "badData", &[]));
    }

    let Ok(_guard) = state.storage_cleanup_lock.try_lock() else {
        return Err("Storage cleanup in progress".into());
    };

    let current_ws = state
        .workspace
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .as_ref()
        .map(|w| w.path.clone());
    let current_ws_str = current_ws
        .as_ref()
        .map(|p| p.to_string_lossy().into_owned());

    if targets.iter().any(|t| t == "thumbnails")
        && (current_ws_str.is_none() || current_ws_str != expected_workspace)
    {
        return Ok(DiskCacheCleanup {
            workspace_changed: true,
            results: Vec::new(),
        });
    }

    let has_active_scan = state
        .active_scan
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .is_some();
    let thumbs_svc = state.thumbnails.clone();
    let idx_svc = state.indexer.clone();

    let results = tokio::task::spawn_blocking(move || {
        let mut out = Vec::with_capacity(targets.len());
        for target in targets {
            if target == "thumbnails" {
                match thumbs_svc.clear_outside(current_ws.as_deref()) {
                    Ok(res) => out.push(CacheClearItem::Done {
                        target,
                        status: "done",
                        count: res.count,
                        bytes: res.bytes,
                        failed: res.failed,
                    }),
                    Err(_) => out.push(CacheClearItem::Other {
                        target,
                        status: "failed",
                    }),
                }
            } else if has_active_scan || idx_svc.is_busy() {
                out.push(CacheClearItem::Other {
                    target,
                    status: "busy",
                });
            } else {
                match idx_svc.clear_storage() {
                    Ok(Some(res)) => out.push(CacheClearItem::Done {
                        target,
                        status: "done",
                        count: res.count,
                        bytes: res.bytes,
                        failed: res.failed,
                    }),
                    Ok(None) => out.push(CacheClearItem::Other {
                        target,
                        status: "busy",
                    }),
                    Err(_) => out.push(CacheClearItem::Other {
                        target,
                        status: "failed",
                    }),
                }
            }
        }
        out
    })
    .await
    .map_err(|e| e.to_string())?;

    Ok(DiskCacheCleanup {
        workspace_changed: false,
        results,
    })
}
