use crate::gallery::{discover_entry, is_photo, natural_cmp, WorkspaceEntry};
use serde::Serialize;
use std::collections::HashSet;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

pub const DEFAULT_SCAN_LIMIT: usize = 10_000;
pub const DEFAULT_BATCH_SIZE: usize = 500;
const PROGRESS_INTERVAL: Duration = Duration::from_millis(120);
const MAX_DEFAULT_DEPTH: usize = 6;

#[derive(Debug, Clone)]
pub struct ScanOptions {
    pub root: PathBuf,
    pub excluded_root_dirs: Vec<String>,
    pub deep_root_dirs: Vec<String>,
    pub limit: usize,
    pub batch_size: usize,
}

impl ScanOptions {
    pub fn for_workspace(root: PathBuf, excluded_root_dirs: Vec<String>, deep_root_dirs: Vec<String>) -> Self {
        Self {
            root,
            excluded_root_dirs,
            deep_root_dirs,
            limit: DEFAULT_SCAN_LIMIT,
            batch_size: DEFAULT_BATCH_SIZE,
        }
    }
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ScanResult {
    pub loaded: usize,
    pub discovered: usize,
    pub skipped: usize,
    pub limited: bool,
    pub discovery_done: bool,
    pub cancelled: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanProgressPayload {
    pub request_id: String,
    pub loaded: usize,
    pub discovered: usize,
    pub skipped: usize,
    pub limited: bool,
    pub discovery_done: bool,
    pub entries: Vec<WorkspaceEntry>,
}

struct WalkItem {
    abs: PathBuf,
    sibling_names: Arc<HashSet<String>>,
}

struct WalkState {
    discovered: usize,
    skipped: usize,
    limited: bool,
}

fn walk_dir(
    dir: &Path,
    depth: usize,
    deep: bool,
    opts: &ScanOptions,
    cancel: &AtomicBool,
    state: &mut WalkState,
    out: &mut Vec<WalkItem>,
) -> io::Result<()> {
    if cancel.load(Ordering::Relaxed) || (!deep && depth > MAX_DEFAULT_DEPTH) || state.limited {
        return Ok(());
    }
    let read_dir = match fs::read_dir(dir) {
        Ok(rd) => rd,
        Err(err) => {
            if depth == 0 {
                return Err(err);
            }
            state.skipped += 1;
            return Ok(());
        }
    };

    let mut items = Vec::new();
    let mut names = HashSet::new();
    for entry in read_dir.flatten() {
        let name = entry.file_name().to_string_lossy().into_owned();
        names.insert(name.clone());
        let Ok(ft) = entry.file_type() else {
            continue;
        };
        items.push((name, entry.path(), ft));
    }
    let sibling_names = Arc::new(names);
    items.sort_by(|a, b| natural_cmp(&a.0, &b.0));

    for (name, abs, ft) in items {
        if cancel.load(Ordering::Relaxed) || state.limited {
            return Ok(());
        }
        if name.starts_with('.') {
            continue;
        }
        if ft.is_dir() {
            if depth == 0 && opts.excluded_root_dirs.iter().any(|ex| ex == &name) {
                continue;
            }
            let next_deep = deep || (depth == 0 && opts.deep_root_dirs.iter().any(|d| d == &name));
            walk_dir(&abs, depth + 1, next_deep, opts, cancel, state, out)?;
        } else if ft.is_file() && is_photo(&name) {
            if state.discovered >= opts.limit {
                state.limited = true;
                return Ok(());
            }
            state.discovered += 1;
            out.push(WalkItem {
                abs,
                sibling_names: Arc::clone(&sibling_names),
            });
        }
    }
    Ok(())
}

/// Stream workspace discovery matching `electron/workspace-scan.cjs`.
/// Guaranteed not to invoke `on_progress` after cancellation or after returning.
pub fn scan_photos<F>(
    opts: &ScanOptions,
    cancel: &AtomicBool,
    mut on_progress: F,
) -> io::Result<ScanResult>
where
    F: FnMut(usize, usize, usize, bool, bool, Vec<WorkspaceEntry>),
{
    let mut walk_state = WalkState {
        discovered: 0,
        skipped: 0,
        limited: false,
    };
    let mut items = Vec::new();
    walk_dir(&opts.root, 0, false, opts, cancel, &mut walk_state, &mut items)?;

    let mut loaded = 0usize;
    let mut skipped = walk_state.skipped;
    let discovered = walk_state.discovered;
    let limited = walk_state.limited;
    let mut batch: Vec<WorkspaceEntry> = Vec::with_capacity(opts.batch_size.min(512));
    let mut sent_first = false;
    let mut last_publish = Instant::now();
    let mut last_snapshot: Option<(usize, usize, usize, bool, bool)> = None;

    let mut publish = |loaded: usize,
                       skipped: usize,
                       discovery_done: bool,
                       batch: &mut Vec<WorkspaceEntry>,
                       last_publish: &mut Instant| {
        if cancel.load(Ordering::Relaxed) {
            batch.clear();
            return;
        }
        let snap = (loaded, discovered, skipped, limited, discovery_done);
        if batch.is_empty() && last_snapshot == Some(snap) {
            return;
        }
        last_snapshot = Some(snap);
        *last_publish = Instant::now();
        let out_entries = std::mem::take(batch);
        on_progress(loaded, discovered, skipped, limited, discovery_done, out_entries);
    };

    for item in items {
        if cancel.load(Ordering::Relaxed) {
            break;
        }
        match discover_entry(&item.abs, &opts.root, &item.sibling_names) {
            Ok(entry) => {
                if cancel.load(Ordering::Relaxed) {
                    break;
                }
                batch.push(entry);
                loaded += 1;
                if !sent_first
                    || batch.len() >= opts.batch_size
                    || last_publish.elapsed() >= PROGRESS_INTERVAL
                {
                    sent_first = true;
                    publish(loaded, skipped, false, &mut batch, &mut last_publish);
                }
            }
            Err(_) => {
                if !cancel.load(Ordering::Relaxed) {
                    skipped += 1;
                }
            }
        }
    }

    let cancelled = cancel.load(Ordering::Relaxed);
    let discovery_done = true;
    if !cancelled {
        publish(loaded, skipped, discovery_done, &mut batch, &mut last_publish);
    }

    Ok(ScanResult {
        loaded,
        discovered,
        skipped,
        limited,
        discovery_done,
        cancelled,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::gallery::{LEGACY_EXPORT_DIR, VRC_IMPORT_DIR};
    use uuid::Uuid;

    #[test]
    fn scans_depth_excludes_deep_vrc_and_detects_sidecars() {
        let root = std::env::temp_dir().join(format!("vrcpa-scan-test-{}", Uuid::new_v4()));
        fs::create_dir_all(root.join(LEGACY_EXPORT_DIR)).unwrap();
        fs::create_dir_all(root.join("Export")).unwrap();
        fs::create_dir_all(root.join(".hidden")).unwrap();
        fs::write(root.join("photo_10.png"), b"p10").unwrap();
        fs::write(root.join("photo_2.png"), b"p2").unwrap();
        fs::write(root.join("photo_2.png.vrcpa"), b"{}").unwrap();
        fs::write(root.join(LEGACY_EXPORT_DIR).join("skip1.png"), b"x").unwrap();
        fs::write(root.join("Export").join("skip2.png"), b"x").unwrap();
        fs::write(root.join(".hidden").join("skip3.png"), b"x").unwrap();

        // Regular folder beyond depth 6 should be skipped; VRC_Photos deeper than 6 should be scanned.
        let deep_regular = root.join("d1/d2/d3/d4/d5/d6/d7");
        fs::create_dir_all(&deep_regular).unwrap();
        fs::write(deep_regular.join("too_deep.png"), b"x").unwrap();

        let deep_vrc = root.join(VRC_IMPORT_DIR).join("a/b/c/d/e/f/g");
        fs::create_dir_all(&deep_vrc).unwrap();
        fs::write(deep_vrc.join("vrc_deep.png"), b"ok").unwrap();

        let opts = ScanOptions::for_workspace(
            root.clone(),
            vec![LEGACY_EXPORT_DIR.into(), "Export".into()],
            vec![VRC_IMPORT_DIR.into()],
        );
        let cancel = AtomicBool::new(false);
        let mut all = Vec::new();
        let res = scan_photos(&opts, &cancel, |_, _, _, _, _, entries| {
            all.extend(entries);
        })
        .unwrap();

        assert_eq!(res.loaded, 3);
        assert!(!res.limited);
        assert!(!res.cancelled);
        let rels: Vec<&str> = all.iter().map(|e| e.rel.as_str()).collect();
        assert_eq!(
            rels,
            vec![
                "photo_2.png",
                "photo_10.png",
                "VRC_Photos/a/b/c/d/e/f/g/vrc_deep.png"
            ]
        );
        assert!(all[0].has_sidecar);
        assert!(!all[1].has_sidecar);

        let _ = fs::remove_dir_all(&root);
    }
}
