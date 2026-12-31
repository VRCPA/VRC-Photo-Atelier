use crate::gallery::meta_cache::ClearResult;
use crate::gallery::thumb_disk_cache::{ThumbDiskCache, ThumbStorageUsage};
use crate::gallery::{ctime_ms, is_raw, mtime_ms, strip_verbatim, GalleryVisibleRange};
use image::codecs::jpeg::JpegEncoder;
use image::imageops::FilterType;
use image::DynamicImage;
use std::collections::{HashMap, HashSet, VecDeque};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use tokio::sync::oneshot;

pub const NORMAL_CONCURRENCY: usize = 2;
pub const NORMAL_CACHE_LIMIT_BYTES: usize = 32 * 1024 * 1024;
pub const LOW_CONCURRENCY: usize = 1;
pub const LOW_CACHE_LIMIT_BYTES: usize = 8 * 1024 * 1024;
const MAX_RAM_CACHE_ENTRIES: usize = 600;
const JPEG_QUALITY: u8 = 85;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ThumbnailMemoryPolicy {
    pub concurrency: usize,
    pub cache_limit_bytes: usize,
}

impl ThumbnailMemoryPolicy {
    pub fn for_low_memory(low_memory: bool) -> Self {
        if low_memory {
            Self {
                concurrency: LOW_CONCURRENCY,
                cache_limit_bytes: LOW_CACHE_LIMIT_BYTES,
            }
        } else {
            Self {
                concurrency: NORMAL_CONCURRENCY,
                cache_limit_bytes: NORMAL_CACHE_LIMIT_BYTES,
            }
        }
    }
}

/// Extract the largest embedded JPEG preview from a camera RAW buffer
/// (exact mirror of `electron/thumbnail-preload.cjs`'s `extractLargestJpeg`).
pub fn extract_largest_jpeg(buf: &[u8]) -> Option<&[u8]> {
    let mut best: Option<(usize, usize)> = None;
    let mut i = 0usize;
    while i + 4 < buf.len() {
        if buf[i] != 0xff || buf[i + 1] != 0xd8 || buf[i + 2] != 0xff {
            i += 1;
            continue;
        }
        let m = buf[i + 3];
        if !matches!(m, 0xe0 | 0xe1 | 0xdb | 0xc0 | 0xfe) {
            i += 1;
            continue;
        }
        let mut end = None;
        let max = (buf.len() - 1).min(i + 30 * 1024 * 1024);
        let mut j = i + 4;
        while j < max {
            if buf[j] == 0xff && buf[j + 1] == 0xd9 {
                end = Some(j + 2);
                if (j + 2) - i > 150 * 1024 {
                    break;
                }
            }
            j += 1;
        }
        if let Some(e) = end {
            if best.is_none_or(|(bi, be)| (e - i) > (be - bi)) {
                best = Some((i, e));
            }
            i = e;
        } else {
            i += 4096;
        }
    }
    best.map(|(s, e)| &buf[s..e])
}

fn encode_resized_jpeg(img: DynamicImage, max_size: u32) -> Result<Vec<u8>, String> {
    let w = img.width();
    let h = img.height();
    if w == 0 || h == 0 {
        return Err("Empty image".into());
    }
    let scale = 1.0_f64.min((max_size as f64) / (w.max(h) as f64));
    let tw = ((w as f64) * scale).round().max(1.0) as u32;
    let th = ((h as f64) * scale).round().max(1.0) as u32;
    let resized = if tw < w || th < h {
        img.resize_exact(tw, th, FilterType::Triangle)
    } else {
        img
    };
    let rgb = resized.to_rgb8();
    let mut out = Vec::new();
    let mut encoder = JpegEncoder::new_with_quality(&mut out, JPEG_QUALITY);
    encoder
        .encode(
            rgb.as_raw(),
            rgb.width(),
            rgb.height(),
            image::ExtendedColorType::Rgb8,
        )
        .map_err(|e| format!("JPEG encode failed: {e}"))?;
    Ok(out)
}

#[cfg(target_os = "windows")]
fn decode_windows_shell_thumbnail(abs: &Path, size: u32) -> Option<Vec<u8>> {
    use windows::core::HSTRING;
    use windows::Win32::Foundation::{RPC_E_CHANGED_MODE, SIZE};
    use windows::Win32::Graphics::Gdi::{
        DeleteObject, GetDC, GetDIBits, GetObjectW, ReleaseDC, BITMAP, BITMAPINFO,
        BITMAPINFOHEADER, BI_RGB, DIB_RGB_COLORS, HGDIOBJ,
    };
    use windows::Win32::System::Com::{CoInitializeEx, CoUninitialize, COINIT_APARTMENTTHREADED};
    use windows::Win32::UI::Shell::{
        IShellItemImageFactory, SHCreateItemFromParsingName, SIIGBF_BIGGERSIZEOK,
        SIIGBF_RESIZETOFIT,
    };

    struct ComGuard(bool);
    impl Drop for ComGuard {
        fn drop(&mut self) {
            if self.0 {
                unsafe { CoUninitialize() };
            }
        }
    }

    let hr = unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED) };
    let need_uninit = if hr.is_ok() {
        true
    } else if hr == RPC_E_CHANGED_MODE {
        false
    } else {
        return None;
    };
    let _com = ComGuard(need_uninit);

    let clean = strip_verbatim(abs);
    let wide = HSTRING::from(clean.as_os_str());
    let factory: IShellItemImageFactory =
        unsafe { SHCreateItemFromParsingName(&wide, None) }.ok()?;
    let hbitmap = unsafe {
        factory.GetImage(
            SIZE {
                cx: size as i32,
                cy: size as i32,
            },
            SIIGBF_BIGGERSIZEOK | SIIGBF_RESIZETOFIT,
        )
    }
    .ok()?;

    struct BitmapGuard(windows::Win32::Graphics::Gdi::HBITMAP);
    impl Drop for BitmapGuard {
        fn drop(&mut self) {
            unsafe {
                let _ = DeleteObject(HGDIOBJ(self.0 .0));
            }
        }
    }
    let _bmp_guard = BitmapGuard(hbitmap);

    let mut bm = BITMAP::default();
    let got = unsafe {
        GetObjectW(
            HGDIOBJ(hbitmap.0),
            std::mem::size_of::<BITMAP>() as i32,
            Some(&mut bm as *mut BITMAP as *mut core::ffi::c_void),
        )
    };
    if got == 0 || bm.bmWidth <= 0 || bm.bmHeight <= 0 {
        return None;
    }
    let width = bm.bmWidth as u32;
    let height = bm.bmHeight as u32;

    let mut bmi = BITMAPINFO::default();
    bmi.bmiHeader.biSize = std::mem::size_of::<BITMAPINFOHEADER>() as u32;
    bmi.bmiHeader.biWidth = width as i32;
    bmi.bmiHeader.biHeight = -(height as i32); // top-down DIB
    bmi.bmiHeader.biPlanes = 1;
    bmi.bmiHeader.biBitCount = 32;
    bmi.bmiHeader.biCompression = BI_RGB.0;

    let mut bgra = vec![0u8; (width as usize) * (height as usize) * 4];
    let lines = unsafe {
        let hdc = GetDC(None);
        if hdc.is_invalid() {
            return None;
        }
        let scanlines = GetDIBits(
            hdc,
            hbitmap,
            0,
            height,
            Some(bgra.as_mut_ptr() as *mut core::ffi::c_void),
            &mut bmi,
            DIB_RGB_COLORS,
        );
        ReleaseDC(None, hdc);
        scanlines
    };
    if lines == 0 {
        return None;
    }

    // Convert BGRA -> RGB buffer
    let mut rgb = Vec::with_capacity((width as usize) * (height as usize) * 3);
    for px in bgra.chunks_exact(4) {
        rgb.push(px[2]);
        rgb.push(px[1]);
        rgb.push(px[0]);
    }
    let rgb_img = image::RgbImage::from_raw(width, height, rgb)?;
    encode_resized_jpeg(DynamicImage::ImageRgb8(rgb_img), size).ok()
}

fn decode_fallback(abs: &Path, size: u32) -> Result<Vec<u8>, String> {
    let name = abs
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or_default();
    if is_raw(name) {
        let raw_bytes = fs::read(abs).map_err(|e| e.to_string())?;
        let jpeg = extract_largest_jpeg(&raw_bytes)
            .ok_or_else(|| "Unsupported RAW thumbnail".to_string())?;
        let img = image::load_from_memory(jpeg).map_err(|e| e.to_string())?;
        return encode_resized_jpeg(img, size);
    }
    let img = image::open(abs).map_err(|e| format!("Thumbnail decode failed: {e}"))?;
    encode_resized_jpeg(img, size)
}

/// Scheme A native thumbnail decoder:
/// - Windows: Win32 Shell COM `IShellItemImageFactory` first, automatic RAW/Rust `image` fallback.
/// - macOS / others: aspect-preserving Rust `image` + RAW embedded JPEG extraction.
pub fn decode_thumbnail_bytes(abs: &Path, size: u32) -> Result<Vec<u8>, String> {
    let clamped = size.clamp(64, 1024);
    #[cfg(target_os = "windows")]
    {
        if let Some(jpeg) = decode_windows_shell_thumbnail(abs, clamped) {
            return Ok(jpeg);
        }
    }
    decode_fallback(abs, clamped)
}

struct PendingJob {
    abs: PathBuf,
    rel: String,
    size: u32,
    version: f64,
    sequence: u64,
    waiters: Vec<oneshot::Sender<Result<Vec<u8>, String>>>,
}

struct ThumbInner {
    policy: ThumbnailMemoryPolicy,
    ram_cache: HashMap<String, Vec<u8>>,
    ram_lru: VecDeque<String>,
    ram_bytes: usize,
    pending: HashMap<String, PendingJob>,
    queued_keys: HashSet<String>,
    active: usize,
    sequence: u64,
    generation: i64,
    visible: HashSet<String>,
    prefetch: HashSet<String>,
}

impl ThumbInner {
    fn peek_ram(&mut self, key: &str) -> Option<Vec<u8>> {
        let data = self.ram_cache.get(key)?.clone();
        self.ram_lru.retain(|k| k != key);
        self.ram_lru.push_back(key.to_string());
        Some(data)
    }

    fn put_ram(&mut self, key: String, data: Vec<u8>) {
        if let Some(old) = self.ram_cache.remove(&key) {
            self.ram_bytes = self.ram_bytes.saturating_sub(old.len());
            self.ram_lru.retain(|k| k != &key);
        }
        self.ram_bytes += data.len();
        self.ram_cache.insert(key.clone(), data);
        self.ram_lru.push_back(key);
        self.trim_ram();
    }

    fn trim_ram(&mut self) {
        while self.ram_bytes > self.policy.cache_limit_bytes
            || self.ram_cache.len() > MAX_RAM_CACHE_ENTRIES
        {
            let Some(oldest) = self.ram_lru.pop_front() else {
                break;
            };
            if let Some(removed) = self.ram_cache.remove(&oldest) {
                self.ram_bytes = self.ram_bytes.saturating_sub(removed.len());
            }
        }
    }

    fn priority(&self, rel: &str) -> u8 {
        if self.visible.contains(rel) {
            2
        } else if self.prefetch.contains(rel) {
            1
        } else {
            0
        }
    }

    fn pick_next_key(&mut self) -> Option<String> {
        let mut best_key: Option<String> = None;
        let mut best_prio = 0u8;
        let mut best_seq = 0u64;
        for key in &self.queued_keys {
            let Some(job) = self.pending.get(key) else {
                continue;
            };
            let p = self.priority(&job.rel);
            if best_key.is_none() || p > best_prio || (p == best_prio && job.sequence > best_seq) {
                best_key = Some(key.clone());
                best_prio = p;
                best_seq = job.sequence;
            }
        }
        if let Some(ref k) = best_key {
            self.queued_keys.remove(k);
        }
        best_key
    }
}

/// Native Rust thumbnail service replacing Electron's hidden `BrowserWindow` pool.
#[derive(Clone)]
pub struct ThumbnailService {
    disk: Arc<ThumbDiskCache>,
    inner: Arc<Mutex<ThumbInner>>,
}

impl ThumbnailService {
    pub fn new(user_data: &Path) -> Self {
        Self::with_disk(Arc::new(ThumbDiskCache::new(user_data)))
    }

    pub fn with_disk(disk: Arc<ThumbDiskCache>) -> Self {
        let sweep_disk = Arc::clone(&disk);
        std::thread::spawn(move || {
            std::thread::sleep(std::time::Duration::from_secs(30));
            let _ = sweep_disk.sweep();
        });
        Self {
            disk,
            inner: Arc::new(Mutex::new(ThumbInner {
                policy: ThumbnailMemoryPolicy::for_low_memory(false),
                ram_cache: HashMap::new(),
                ram_lru: VecDeque::new(),
                ram_bytes: 0,
                pending: HashMap::new(),
                queued_keys: HashSet::new(),
                active: 0,
                sequence: 0,
                generation: -1,
                visible: HashSet::new(),
                prefetch: HashSet::new(),
            })),
        }
    }

    pub fn set_memory_policy(&self, policy: ThumbnailMemoryPolicy) {
        {
            let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            inner.policy = policy;
            inner.trim_ram();
        }
        self.pump();
    }

    pub fn set_visible(&self, range: &GalleryVisibleRange) {
        {
            let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            if range.generation < inner.generation {
                return;
            }
            inner.generation = range.generation;
            inner.visible = range.visible.iter().cloned().collect();
            inner.prefetch = range.prefetch.iter().cloned().collect();
        }
        self.pump();
    }

    pub fn reset_visible(&self) {
        let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        inner.generation = -1;
        inner.visible.clear();
        inner.prefetch.clear();
    }

    pub fn storage_usage(&self, workspace: Option<&Path>) -> ThumbStorageUsage {
        self.disk.storage_usage(workspace)
    }

    pub fn clear_outside(&self, workspace: Option<&Path>) -> Result<ClearResult, String> {
        self.disk.clear_outside(workspace)
    }

    /// Fetch or decode a thumbnail JPEG for `abs` at target `size` (clamped 64..=1024),
    /// with RAM LRU -> disk cache -> leader/follower prioritized native decode.
    pub async fn get(
        &self,
        abs: PathBuf,
        rel: String,
        size: u32,
        version_opt: Option<f64>,
        file_size_opt: Option<u64>,
    ) -> Result<Vec<u8>, String> {
        let clamped_size = size.clamp(64, 1024);
        let (version, file_size) = match (version_opt, file_size_opt) {
            (Some(v), fs_opt) => (v, fs_opt),
            (None, _) => {
                let p = abs.clone();
                let meta = tokio::task::spawn_blocking(move || fs::metadata(&p))
                    .await
                    .map_err(|e| e.to_string())?
                    .map_err(|e| e.to_string())?;
                (mtime_ms(&meta), Some(meta.len()))
            }
        };

        let clean_abs = strip_verbatim(&abs);
        let size_part = file_size.map(|s| s.to_string()).unwrap_or_default();
        let key = format!(
            "{}|{}|{}|{}",
            clean_abs.to_string_lossy(),
            size_part,
            version,
            clamped_size
        );

        let (rx, is_leader) = {
            let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            if let Some(hit) = inner.peek_ram(&key) {
                return Ok(hit);
            }
            let (tx, rx) = oneshot::channel();
            inner.sequence += 1;
            let seq = inner.sequence;
            if let Some(existing) = inner.pending.get_mut(&key) {
                existing.sequence = seq;
                existing.waiters.push(tx);
                (rx, false)
            } else {
                inner.pending.insert(
                    key.clone(),
                    PendingJob {
                        abs: clean_abs.clone(),
                        rel,
                        size: clamped_size,
                        version,
                        sequence: seq,
                        waiters: vec![tx],
                    },
                );
                (rx, true)
            }
        };

        if is_leader {
            let svc = self.clone();
            let disk = Arc::clone(&self.disk);
            let key_for_task = key.clone();
            let abs_for_disk = clean_abs.clone();
            tokio::spawn(async move {
                // Probe disk cache off the async executor
                let disk_hit = tokio::task::spawn_blocking(move || {
                    let actual_size = match file_size {
                        Some(s) => Some(s),
                        None => fs::metadata(&abs_for_disk).ok().and_then(|m| {
                            if mtime_ms(&m) == version {
                                Some(m.len())
                            } else {
                                None
                            }
                        }),
                    };
                    actual_size.and_then(|sz| disk.read(&abs_for_disk, sz, version, clamped_size))
                })
                .await
                .ok()
                .flatten();

                if let Some(bytes) = disk_hit {
                    svc.complete_job(&key_for_task, Ok(bytes), true);
                    return;
                }

                {
                    let mut inner = svc.inner.lock().unwrap_or_else(|e| e.into_inner());
                    if inner.pending.contains_key(&key_for_task) {
                        inner.queued_keys.insert(key_for_task);
                    }
                }
                svc.pump();
            });
        }

        rx.await
            .map_err(|_| "Thumbnail request cancelled".to_string())?
    }

    fn complete_job(&self, key: &str, result: Result<Vec<u8>, String>, cache_in_ram: bool) {
        let waiters = {
            let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            inner.queued_keys.remove(key);
            if cache_in_ram {
                if let Ok(ref bytes) = result {
                    inner.put_ram(key.to_string(), bytes.clone());
                }
            }
            inner
                .pending
                .remove(key)
                .map(|j| j.waiters)
                .unwrap_or_default()
        };
        for tx in waiters {
            let _ = tx.send(result.clone());
        }
    }

    fn pump(&self) {
        let work: Vec<(String, PathBuf, u32, f64)> = {
            let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            let mut out = Vec::new();
            while inner.active < inner.policy.concurrency {
                let Some(key) = inner.pick_next_key() else {
                    break;
                };
                let Some((abs, size, version)) = inner
                    .pending
                    .get(&key)
                    .map(|job| (job.abs.clone(), job.size, job.version))
                else {
                    continue;
                };
                inner.active += 1;
                out.push((key, abs, size, version));
            }
            out
        };

        for (key, abs, size, expected_version) in work {
            let svc = self.clone();
            let disk = Arc::clone(&self.disk);
            tokio::spawn(async move {
                let outcome = tokio::task::spawn_blocking(move || {
                    let before = fs::metadata(&abs).map_err(|e| e.to_string())?;
                    let data = decode_thumbnail_bytes(&abs, size)?;
                    let after = fs::metadata(&abs).map_err(|e| e.to_string())?;
                    let stable = mtime_ms(&before) == mtime_ms(&after)
                        && before.len() == after.len()
                        && ctime_ms(&before) == ctime_ms(&after)
                        && mtime_ms(&after) == expected_version;
                    if stable {
                        let _ = disk.put(&abs, after.len(), mtime_ms(&after), size, &data);
                    }
                    Ok::<(Vec<u8>, bool), String>((data, stable))
                })
                .await
                .map_err(|e| e.to_string())
                .and_then(|r| r);

                {
                    let mut inner = svc.inner.lock().unwrap_or_else(|e| e.into_inner());
                    inner.active = inner.active.saturating_sub(1);
                }

                match outcome {
                    Ok((bytes, cacheable)) => svc.complete_job(&key, Ok(bytes), cacheable),
                    Err(err) => svc.complete_job(&key, Err(err), false),
                }
                svc.pump();
            });
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::{ImageBuffer, Rgb};
    use uuid::Uuid;

    #[tokio::test]
    async fn decodes_png_raw_embedded_jpeg_caches_on_disk_and_respects_memory_policy() {
        let dir = std::env::temp_dir().join(format!("vrcpa-thumb-svc-{}", Uuid::new_v4()));
        let ws = dir.join("ws");
        fs::create_dir_all(&ws).unwrap();

        // Real 800x400 PNG -> resized to 320x160 preserving 2:1 aspect ratio
        let png_path = ws.join("wide.png");
        let img: ImageBuffer<Rgb<u8>, Vec<u8>> = ImageBuffer::from_pixel(800, 400, Rgb([40, 120, 200]));
        img.save(&png_path).unwrap();

        let disk = Arc::new(ThumbDiskCache::with_options(dir.join("cache").join("v1"), 10 * 1024 * 1024));
        let svc = ThumbnailService::with_disk(Arc::clone(&disk));

        let bytes = svc
            .get(png_path.clone(), "wide.png".into(), 320, None, None)
            .await
            .unwrap();
        assert_eq!(&bytes[0..2], &[0xff, 0xd8]);
        let decoded = image::load_from_memory(&bytes).unwrap();
        assert_eq!(decoded.width(), 320);
        assert_eq!(decoded.height(), 160);

        // Synthetic RAW file wrapping an embedded JPEG
        let raw_path = ws.join("camera.cr3");
        let mut fake_raw = vec![0x00u8; 256];
        fake_raw.extend_from_slice(&bytes);
        fake_raw.extend_from_slice(&[0x00u8; 128]);
        fs::write(&raw_path, &fake_raw).unwrap();

        let extracted = extract_largest_jpeg(&fake_raw).unwrap();
        assert_eq!(extracted, bytes.as_slice());

        let raw_thumb = decode_fallback(&raw_path, 160).unwrap();
        let raw_img = image::load_from_memory(&raw_thumb).unwrap();
        assert_eq!(raw_img.width(), 160);
        assert_eq!(raw_img.height(), 80);

        // Policy switch shrinks RAM cache cleanly
        svc.set_memory_policy(ThumbnailMemoryPolicy::for_low_memory(true));
        let usage = svc.storage_usage(Some(&ws));
        assert_eq!(usage.current.count, 1);

        let _ = fs::remove_dir_all(&dir);
    }
}
