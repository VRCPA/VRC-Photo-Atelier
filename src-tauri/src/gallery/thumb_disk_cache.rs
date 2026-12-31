use crate::gallery::meta_cache::ClearResult;
use crate::gallery::{
    atime_ms, canonical_clean, mtime_ms, strip_verbatim, StorageAmount,
};
use crate::path_boundary::is_inside_dir;
use rusqlite::{params, Connection, OptionalExtension};
use serde::Serialize;
use sha1::{Digest, Sha1};
use std::fs::{self, File};
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use uuid::Uuid;

#[cfg(target_os = "macos")]
pub const CACHE_VERSION: &str = "v2";
#[cfg(not(target_os = "macos"))]
pub const CACHE_VERSION: &str = "v1";

pub const DISK_CACHE_LIMIT_BYTES: u64 = 1024 * 1024 * 1024;
const MIN_JPEG_BYTES: usize = 100;

#[derive(Debug, Clone, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ThumbStorageUsage {
    pub can_clear: bool,
    pub current: StorageAmount,
    pub outside: StorageAmount,
    pub unknown: StorageAmount,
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

/// Exact SHA-1 key formula matching `electron/thumb-disk-cache.cjs`:
/// `sha1("${abs.toLowerCase()}|${fileSize}|${mtimeMs}|${thumbSize}")`.
pub fn cache_key(abs: &Path, file_size: u64, mtime: f64, thumb_size: u32) -> String {
    let clean = strip_verbatim(abs);
    let key = format!(
        "{}|{}|{}|{}",
        clean.to_string_lossy().to_lowercase(),
        file_size,
        mtime,
        thumb_size
    );
    sha1_hex(&key)
}

pub fn cache_file_path(
    directory: &Path,
    abs: &Path,
    file_size: u64,
    mtime: f64,
    thumb_size: u32,
) -> PathBuf {
    let hash = cache_key(abs, file_size, mtime, thumb_size);
    directory.join(&hash[0..2]).join(format!("{hash}.jpg"))
}

pub fn is_valid_jpeg(data: &[u8]) -> bool {
    data.len() >= MIN_JPEG_BYTES && data[0] == 0xff && data[1] == 0xd8
}

/// 100% disk & `sources.sqlite` compatible Rust port of `electron/thumb-disk-cache.cjs`.
pub struct ThumbDiskCache {
    directory: PathBuf,
    limit_bytes: u64,
    db: Mutex<Option<Connection>>,
}

impl ThumbDiskCache {
    pub fn new(user_data: &Path) -> Self {
        let dir = user_data.join("thumb-cache").join(CACHE_VERSION);
        Self::with_options(dir, DISK_CACHE_LIMIT_BYTES)
    }

    pub fn with_options(directory: PathBuf, limit_bytes: u64) -> Self {
        purge_old_versions(&directory);
        Self {
            directory,
            limit_bytes,
            db: Mutex::new(None),
        }
    }

    pub fn directory(&self) -> &Path {
        &self.directory
    }

    fn with_db<T, F>(&self, f: F) -> Result<T, String>
    where
        F: FnOnce(&Connection) -> Result<T, rusqlite::Error>,
    {
        let mut guard = self.db.lock().unwrap_or_else(|e| e.into_inner());
        if guard.is_none() {
            fs::create_dir_all(&self.directory).map_err(|e| e.to_string())?;
            let conn = Connection::open(self.directory.join("sources.sqlite"))
                .map_err(|e| e.to_string())?;
            conn.execute_batch(
                "PRAGMA journal_mode = WAL;
                 PRAGMA synchronous = NORMAL;
                 CREATE TABLE IF NOT EXISTS sources (
                     key TEXT PRIMARY KEY,
                     source TEXT NOT NULL,
                     real TEXT NOT NULL
                 );",
            )
            .map_err(|e| e.to_string())?;
            *guard = Some(conn);
        }
        let conn = guard.as_ref().unwrap();
        f(conn).map_err(|e| e.to_string())
    }

    fn remember(&self, hash: &str, abs: &Path) {
        let Ok(real) = canonical_clean(abs) else {
            return;
        };
        let source = strip_verbatim(abs);
        let _ = self.with_db(|conn| {
            conn.execute(
                "INSERT OR IGNORE INTO sources (key, source, real) VALUES (?1, ?2, ?3)",
                params![
                    hash,
                    source.to_string_lossy().as_ref(),
                    real.to_string_lossy().as_ref()
                ],
            )?;
            Ok(())
        });
    }

    fn forget(&self, hash: &str) {
        let _ = self.with_db(|conn| {
            conn.execute("DELETE FROM sources WHERE key = ?1", params![hash])?;
            Ok(())
        });
    }

    pub fn read(
        &self,
        abs: &Path,
        file_size: u64,
        mtime: f64,
        thumb_size: u32,
    ) -> Option<Vec<u8>> {
        let hash = cache_key(abs, file_size, mtime, thumb_size);
        let file = self.directory.join(&hash[0..2]).join(format!("{hash}.jpg"));
        let data = fs::read(&file).ok()?;
        if !is_valid_jpeg(&data) {
            let _ = fs::remove_file(&file);
            return None;
        }
        self.remember(&hash, abs);
        Some(data)
    }

    pub fn put(
        &self,
        abs: &Path,
        file_size: u64,
        mtime: f64,
        thumb_size: u32,
        data: &[u8],
    ) -> Result<(), String> {
        if !is_valid_jpeg(data) {
            return Ok(());
        }
        let hash = cache_key(abs, file_size, mtime, thumb_size);
        let file = self.directory.join(&hash[0..2]).join(format!("{hash}.jpg"));

        // Skip rewrite if a valid JPEG already exists on disk.
        if let Ok(mut existing) = File::open(&file) {
            if let Ok(meta) = existing.metadata() {
                if (meta.len() as usize) >= MIN_JPEG_BYTES {
                    let mut head = [0u8; 2];
                    if existing.read_exact(&mut head).is_ok() && head == [0xff, 0xd8] {
                        self.remember(&hash, abs);
                        return Ok(());
                    }
                }
            }
        }

        if let Some(parent) = file.parent() {
            fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        let tmp = PathBuf::from(format!(
            "{}.{}.{}.tmp",
            file.display(),
            std::process::id(),
            Uuid::new_v4()
        ));
        let write_res = fs::write(&tmp, data).and_then(|_| match fs::rename(&tmp, &file) {
            Ok(()) => Ok(()),
            Err(_) => {
                let _ = fs::remove_file(&file);
                fs::rename(&tmp, &file)
            }
        });
        if let Err(err) = write_res {
            let _ = fs::remove_file(&tmp);
            return Err(err.to_string());
        }
        self.remember(&hash, abs);
        Ok(())
    }

    pub fn sweep(&self) -> (u64, usize) {
        let mut files = Vec::new();
        collect_jpegs(&self.directory, &mut files);
        let mut total: u64 = files.iter().map(|f| f.size).sum();
        if total <= self.limit_bytes {
            return (total, 0);
        }
        let target = (self.limit_bytes as f64 * 0.8) as u64;
        files.sort_by(|a, b| {
            a.time
                .partial_cmp(&b.time)
                .unwrap_or(std::cmp::Ordering::Equal)
                .then_with(|| a.path.cmp(&b.path))
        });
        let mut deleted = 0usize;
        for f in files {
            if total <= target {
                break;
            }
            match fs::remove_file(&f.path) {
                Ok(()) => {
                    if let Some(stem) = f.path.file_stem().and_then(|s| s.to_str()) {
                        self.forget(stem);
                    }
                    total = total.saturating_sub(f.size);
                    deleted += 1;
                }
                Err(err) if err.kind() == std::io::ErrorKind::NotFound => {
                    total = total.saturating_sub(f.size);
                }
                Err(_) => {}
            }
        }
        (total, deleted)
    }

    fn inspect(&self, workspace: Option<&Path>) -> (Vec<(DiskEntry, ThumbGroup)>, bool) {
        let real_root = workspace.and_then(|w| canonical_clean(w).ok());
        let mut files = Vec::new();
        collect_jpegs(&self.directory, &mut files);
        let mut out = Vec::with_capacity(files.len());
        if files.is_empty() {
            return (out, real_root.is_some());
        }
        let lookup_map = self
            .with_db(|conn| {
                let mut stmt = conn.prepare("SELECT source, real FROM sources WHERE key = ?1")?;
                let mut groups = Vec::with_capacity(files.len());
                for f in files {
                    let stem = f
                        .path
                        .file_stem()
                        .and_then(|s| s.to_str())
                        .unwrap_or("");
                    let row: Option<(String, String)> = stmt
                        .query_row(params![stem], |r| Ok((r.get(0)?, r.get(1)?)))
                        .optional()?;
                    let group = match row {
                        None => ThumbGroup::Unknown,
                        Some((src, real)) => {
                            let in_ws = workspace.is_some_and(|w| is_inside_dir(w, Path::new(&src)))
                                || real_root
                                    .as_deref()
                                    .is_some_and(|rr| is_inside_dir(rr, Path::new(&real)));
                            if in_ws {
                                ThumbGroup::Current
                            } else {
                                ThumbGroup::Outside
                            }
                        }
                    };
                    groups.push((f, group));
                }
                Ok(groups)
            })
            .unwrap_or_default();
        out.extend(lookup_map);
        (out, real_root.is_some())
    }

    pub fn storage_usage(&self, workspace: Option<&Path>) -> ThumbStorageUsage {
        let (entries, can_clear) = self.inspect(workspace);
        let mut usage = ThumbStorageUsage {
            can_clear,
            ..Default::default()
        };
        for (entry, group) in entries {
            let bucket = match group {
                ThumbGroup::Current => &mut usage.current,
                ThumbGroup::Outside => &mut usage.outside,
                ThumbGroup::Unknown => &mut usage.unknown,
            };
            bucket.count += 1;
            bucket.bytes += entry.size;
        }
        usage
    }

    pub fn clear_outside(&self, workspace: Option<&Path>) -> Result<ClearResult, String> {
        let (entries, can_clear) = self.inspect(workspace);
        if !can_clear {
            return Err("Workspace unavailable".into());
        }
        let mut res = ClearResult::default();
        for (entry, group) in entries {
            if group != ThumbGroup::Outside {
                continue;
            }
            match fs::remove_file(&entry.path) {
                Ok(()) => {
                    if let Some(stem) = entry.path.file_stem().and_then(|s| s.to_str()) {
                        self.forget(stem);
                    }
                    res.count += 1;
                    res.bytes += entry.size;
                }
                Err(err) if err.kind() == std::io::ErrorKind::NotFound => {}
                Err(_) => res.failed += 1,
            }
        }
        Ok(res)
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum ThumbGroup {
    Current,
    Outside,
    Unknown,
}

struct DiskEntry {
    path: PathBuf,
    size: u64,
    time: f64,
}

fn collect_jpegs(dir: &Path, out: &mut Vec<DiskEntry>) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let Ok(ft) = entry.file_type() else { continue };
        let full = entry.path();
        if ft.is_dir() {
            collect_jpegs(&full, out);
        } else if ft.is_file()
            && full
                .extension()
                .and_then(|e| e.to_str())
                .is_some_and(|e| e.eq_ignore_ascii_case("jpg"))
        {
            let Ok(meta) = fs::symlink_metadata(&full) else {
                continue;
            };
            if !meta.is_file() {
                continue;
            }
            let a = atime_ms(&meta);
            let time = if a.is_finite() && a > 0.0 {
                a
            } else {
                mtime_ms(&meta)
            };
            out.push(DiskEntry {
                path: full,
                size: meta.len(),
                time,
            });
        }
    }
}

fn purge_old_versions(directory: &Path) {
    let Some(current) = directory.file_name().and_then(|s| s.to_str()) else {
        return;
    };
    if !is_version_dir(current) {
        return;
    }
    let Some(parent) = directory.parent() else {
        return;
    };
    let Ok(entries) = fs::read_dir(parent) else {
        return;
    };
    for entry in entries.flatten() {
        let Ok(ft) = entry.file_type() else { continue };
        if !ft.is_dir() {
            continue;
        }
        let name = entry.file_name();
        let Some(name_str) = name.to_str() else {
            continue;
        };
        if name_str != current && is_version_dir(name_str) {
            let _ = fs::remove_dir_all(entry.path());
        }
    }
}

fn is_version_dir(name: &str) -> bool {
    name.strip_prefix('v')
        .is_some_and(|rest| !rest.is_empty() && rest.bytes().all(|b| b.is_ascii_digit()))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fake_jpeg(len: usize) -> Vec<u8> {
        let mut buf = vec![0x42u8; len.max(MIN_JPEG_BYTES)];
        buf[0] = 0xff;
        buf[1] = 0xd8;
        buf[len - 2] = 0xff;
        buf[len - 1] = 0xd9;
        buf
    }

    #[test]
    fn stores_reads_tracks_sources_and_clears_outside_workspace() {
        let root = std::env::temp_dir().join(format!("vrcpa-thumbdisk-test-{}", Uuid::new_v4()));
        let ws_a = root.join("ws_a");
        let ws_b = root.join("ws_b");
        let cache_dir = root.join("thumb-cache").join("v1");
        let old_dir = root.join("thumb-cache").join("v0");
        fs::create_dir_all(&ws_a).unwrap();
        fs::create_dir_all(&ws_b).unwrap();
        fs::create_dir_all(&old_dir).unwrap();

        let p_a = ws_a.join("a.png");
        let p_b = ws_b.join("b.png");
        fs::write(&p_a, b"aaa").unwrap();
        fs::write(&p_b, b"bbb").unwrap();

        let cache = ThumbDiskCache::with_options(cache_dir.clone(), 10 * 1024 * 1024);
        assert!(!old_dir.exists(), "old v0 cache dir should be purged");

        let jpg_a = fake_jpeg(256);
        let jpg_b = fake_jpeg(512);
        cache.put(&p_a, 3, 1000.0, 360, &jpg_a).unwrap();
        cache.put(&p_b, 3, 2000.0, 360, &jpg_b).unwrap();

        assert_eq!(cache.read(&p_a, 3, 1000.0, 360).as_deref(), Some(jpg_a.as_slice()));

        let usage = cache.storage_usage(Some(&ws_a));
        assert!(usage.can_clear);
        assert_eq!(usage.current.count, 1);
        assert_eq!(usage.outside.count, 1);
        assert_eq!(usage.unknown.count, 0);

        let cleared = cache.clear_outside(Some(&ws_a)).unwrap();
        assert_eq!(cleared.count, 1);
        assert_eq!(cleared.bytes, 512);
        assert_eq!(cleared.failed, 0);

        let after = cache.storage_usage(Some(&ws_a));
        assert_eq!(after.current.count, 1);
        assert_eq!(after.outside.count, 0);

        let _ = fs::remove_dir_all(&root);
    }
}
