pub mod indexer;
pub mod meta_cache;
pub mod png_head;
pub mod scan;
pub mod sidecar;
pub mod thumb_disk_cache;
pub mod thumbnails;
pub mod vrc_import;
pub mod vrc_summary;

use crate::brand::brand;
use serde::{Deserialize, Serialize};
use std::cmp::Ordering;
use std::collections::HashSet;
use std::fs::{self, File};
use std::io::{self, Read};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering as AtomicOrdering};
use std::time::UNIX_EPOCH;

pub const LEGACY_EXPORT_DIR: &str = "导出";
pub const VRC_IMPORT_DIR: &str = "VRC_Photos";

pub const IMAGE_EXTS: [&str; 7] = [".jpg", ".jpeg", ".png", ".webp", ".avif", ".bmp", ".gif"];
pub const RAW_EXTS: [&str; 10] = [
    ".arw", ".cr2", ".cr3", ".nef", ".dng", ".orf", ".rw2", ".pef", ".raf", ".srw",
];

pub fn photo_extensions() -> Vec<&'static str> {
    let mut out = Vec::with_capacity(IMAGE_EXTS.len() + RAW_EXTS.len());
    out.extend_from_slice(&IMAGE_EXTS);
    out.extend_from_slice(&RAW_EXTS);
    out
}

pub fn ext_lower(name: &str) -> String {
    let base = name.rsplit(['/', '\\']).next().unwrap_or(name);
    match base.rfind('.') {
        Some(idx) if idx > 0 => base[idx..].to_ascii_lowercase(),
        _ => String::new(),
    }
}

pub fn is_raw(name: &str) -> bool {
    let ext = ext_lower(name);
    RAW_EXTS.contains(&ext.as_str())
}

pub fn is_photo(name: &str) -> bool {
    let ext = ext_lower(name);
    IMAGE_EXTS.contains(&ext.as_str()) || RAW_EXTS.contains(&ext.as_str())
}

/// Strip Windows verbatim `\\?\` prefix so canonicalized paths match Node's `fs.realpathSync()`
/// (critical for SHA-1 cache keys and SQLite `workspace`/`source` parity with Electron).
pub fn strip_verbatim(path: &Path) -> PathBuf {
    #[cfg(windows)]
    {
        let raw = path.to_string_lossy();
        if let Some(rest) = raw.strip_prefix(r"\\?\UNC\") {
            return PathBuf::from(format!(r"\\{rest}"));
        }
        if let Some(rest) = raw.strip_prefix(r"\\?\") {
            return PathBuf::from(rest);
        }
    }
    path.to_path_buf()
}

pub fn canonical_clean(path: &Path) -> io::Result<PathBuf> {
    fs::canonicalize(path).map(|p| strip_verbatim(&p))
}

/// Platform-normalized comparison key matching Electron's `pathKey()` (lowercased on Windows).
pub fn path_key(path: &Path) -> String {
    let cleaned = strip_verbatim(path);
    let s = cleaned.to_string_lossy();
    if cfg!(windows) {
        s.to_lowercase()
    } else {
        s.into_owned()
    }
}

pub fn path_key_str(raw: &str) -> String {
    path_key(Path::new(raw))
}

pub fn same_path(a: &Path, b: &Path) -> bool {
    path_key(a) == path_key(b)
}

/// Compute POSIX-style relative path (`a/b/c.png`) matching Electron's `path.relative().split(sep).join('/')`.
pub fn rel_posix(root: &Path, abs: &Path) -> Option<String> {
    let rel = abs.strip_prefix(root).ok()?;
    let parts: Vec<String> = rel
        .components()
        .filter_map(|c| match c {
            std::path::Component::Normal(s) => Some(s.to_string_lossy().into_owned()),
            _ => None,
        })
        .collect();
    if parts.is_empty() {
        None
    } else {
        Some(parts.join("/"))
    }
}

/// Convert `Metadata::modified()` to JS-compatible millisecond epoch float (`stat.mtimeMs`).
pub fn mtime_ms(meta: &fs::Metadata) -> f64 {
    meta.modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| (d.as_secs() as f64) * 1000.0 + (d.subsec_nanos() as f64) / 1_000_000.0)
        .unwrap_or(0.0)
}

pub fn ctime_ms(meta: &fs::Metadata) -> f64 {
    meta.created()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| (d.as_secs() as f64) * 1000.0 + (d.subsec_nanos() as f64) / 1_000_000.0)
        .unwrap_or(0.0)
}

pub fn atime_ms(meta: &fs::Metadata) -> f64 {
    meta.accessed()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| (d.as_secs() as f64) * 1000.0 + (d.subsec_nanos() as f64) / 1_000_000.0)
        .unwrap_or(0.0)
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceEntry {
    pub rel: String,
    pub name: String,
    pub size: u64,
    pub mtime: f64,
    pub has_sidecar: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct TagDef {
    pub id: String,
    pub name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub color: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SidecarSummary {
    pub rating: u8,
    pub flag: String,
    pub color_label: String,
    pub tags: Vec<String>,
    pub tag_defs: Vec<serde_json::Value>,
    pub has_edits: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub width: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub height: Option<f64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub struct VrcMeta {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub author: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub author_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub world: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub world_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub taken_at: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub region: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub players: Option<Vec<String>>,
    pub sources: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PhotoMetaPatch {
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
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub struct StorageAmount {
    pub count: u64,
    pub bytes: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct GalleryVisibleRange {
    pub generation: i64,
    pub visible: Vec<String>,
    pub prefetch: Vec<String>,
}

/// Discovery reads only file attributes + sibling name set (never opens PNGs or sidecars).
pub fn discover_entry(
    abs: &Path,
    root: &Path,
    sibling_names: &HashSet<String>,
) -> io::Result<WorkspaceEntry> {
    let st = fs::metadata(abs)?;
    let name = abs
        .file_name()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_default();
    let rel = rel_posix(root, abs).ok_or_else(|| {
        io::Error::new(io::ErrorKind::InvalidInput, "entry path outside workspace root")
    })?;
    let sidecar_name = format!("{name}{}", brand().sidecar_ext);
    Ok(WorkspaceEntry {
        rel,
        name,
        size: st.len(),
        mtime: mtime_ms(&st),
        has_sidecar: sibling_names.contains(&sidecar_name),
    })
}

/// Byte-for-byte file equality check matching `electron/file-compare.cjs`.
pub fn files_equal(path_a: &Path, path_b: &Path, cancel: Option<&AtomicBool>) -> io::Result<bool> {
    let check_cancel = || -> io::Result<()> {
        if cancel.is_some_and(|c| c.load(AtomicOrdering::Relaxed)) {
            return Err(io::Error::new(io::ErrorKind::Interrupted, "Aborted"));
        }
        Ok(())
    };
    check_cancel()?;
    let meta_a = fs::metadata(path_a)?;
    let meta_b = fs::metadata(path_b)?;
    if !meta_a.is_file() || !meta_b.is_file() || meta_a.len() != meta_b.len() {
        return Ok(false);
    }
    if let (Ok(ca), Ok(cb)) = (canonical_clean(path_a), canonical_clean(path_b)) {
        if same_path(&ca, &cb) {
            return Ok(true);
        }
    }
    if meta_a.len() == 0 {
        return Ok(true);
    }
    let mut fa = File::open(path_a)?;
    let mut fb = File::open(path_b)?;
    let mut buf_a = vec![0u8; 64 * 1024];
    let mut buf_b = vec![0u8; 64 * 1024];
    let mut total = 0u64;
    loop {
        check_cancel()?;
        let na = fa.read(&mut buf_a)?;
        let nb = fb.read(&mut buf_b)?;
        if na != nb {
            return Ok(false);
        }
        if na == 0 {
            return Ok(total == meta_a.len());
        }
        if buf_a[..na] != buf_b[..nb] {
            return Ok(false);
        }
        total += na as u64;
    }
}

/// Detect whether `dir` is (or sits inside / directly contains) a `VRChat` photo folder,
/// matching `electron/ipc/workspace.cjs`'s `vrcPhotoDir()`.
pub fn vrc_photo_dir(dir: &Path) -> Option<PathBuf> {
    if !dir.is_dir() {
        return None;
    }
    let abs = if dir.is_absolute() {
        dir.to_path_buf()
    } else {
        std::env::current_dir().ok()?.join(dir)
    };
    let mut cur = abs.as_path();
    loop {
        if cur
            .file_name()
            .and_then(|n| n.to_str())
            .is_some_and(|n| n.eq_ignore_ascii_case("vrchat"))
        {
            return Some(cur.to_path_buf());
        }
        match cur.parent() {
            Some(p) if p != cur => cur = p,
            _ => break,
        }
    }
    if let Ok(entries) = fs::read_dir(&abs) {
        for entry in entries.flatten() {
            let name = entry.file_name();
            if name
                .to_str()
                .is_some_and(|n| n.eq_ignore_ascii_case("vrchat"))
            {
                let child = entry.path();
                if child.is_dir() {
                    return Some(child);
                }
            }
        }
    }
    None
}

/// Natural numeric filename comparator (`photo_2.png` < `photo_10.png`).
pub fn natural_cmp(a: &str, b: &str) -> Ordering {
    let mut ia = a.chars().peekable();
    let mut ib = b.chars().peekable();
    loop {
        match (ia.peek(), ib.peek()) {
            (None, None) => return a.cmp(b),
            (None, Some(_)) => return Ordering::Less,
            (Some(_), None) => return Ordering::Greater,
            (Some(&ca), Some(&cb)) if ca.is_ascii_digit() && cb.is_ascii_digit() => {
                let mut sa = String::new();
                while let Some(&c) = ia.peek() {
                    if c.is_ascii_digit() {
                        sa.push(c);
                        ia.next();
                    } else {
                        break;
                    }
                }
                let mut sb = String::new();
                while let Some(&c) = ib.peek() {
                    if c.is_ascii_digit() {
                        sb.push(c);
                        ib.next();
                    } else {
                        break;
                    }
                }
                let ta = sa.trim_start_matches('0');
                let tb = sb.trim_start_matches('0');
                let ord = ta.len().cmp(&tb.len()).then_with(|| ta.cmp(tb));
                if ord != Ordering::Equal {
                    return ord;
                }
                let len_ord = sa.len().cmp(&sb.len());
                if len_ord != Ordering::Equal {
                    return len_ord;
                }
            }
            (Some(&ca), Some(&cb)) => {
                ia.next();
                ib.next();
                let ord = ca
                    .to_ascii_lowercase()
                    .cmp(&cb.to_ascii_lowercase())
                    .then_with(|| ca.cmp(&cb));
                if ord != Ordering::Equal {
                    return ord;
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use uuid::Uuid;

    #[test]
    fn natural_sort_photo_exts_and_file_compare() {
        assert!(is_photo("VRChat_2026-01-01.PNG"));
        assert!(is_photo("shot.CR3"));
        assert!(is_raw("shot.dng"));
        assert!(!is_photo("notes.txt"));
        assert!(!is_photo(".png"));

        let mut names = vec!["img_10.png", "img_2.png", "img_1.png", "img_20.png"];
        names.sort_by(|a, b| natural_cmp(a, b));
        assert_eq!(names, vec!["img_1.png", "img_2.png", "img_10.png", "img_20.png"]);

        let dir = std::env::temp_dir().join(format!("vrcpa-gal-mod-{}", Uuid::new_v4()));
        fs::create_dir_all(dir.join("VRChat").join("2026-01")).unwrap();
        let f1 = dir.join("a.png");
        let f2 = dir.join("b.png");
        let f3 = dir.join("c.png");
        fs::write(&f1, b"hello world").unwrap();
        fs::write(&f2, b"hello world").unwrap();
        fs::write(&f3, b"hello worlD").unwrap();

        assert!(files_equal(&f1, &f2, None).unwrap());
        assert!(!files_equal(&f1, &f3, None).unwrap());
        assert_eq!(vrc_photo_dir(&dir), Some(dir.join("VRChat")));
        assert_eq!(
            vrc_photo_dir(&dir.join("VRChat").join("2026-01")),
            Some(dir.join("VRChat"))
        );
        let _ = fs::remove_dir_all(&dir);
    }
}
