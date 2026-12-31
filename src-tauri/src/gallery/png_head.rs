use crate::brand::brand;
use crate::gallery::sidecar::{read_sidecar_file, summarize_sidecar, SidecarStat};
use crate::gallery::vrc_summary::summarize_vrc;
use crate::gallery::{mtime_ms, PhotoMetaPatch, WorkspaceEntry};
use flate2::read::ZlibDecoder;
use std::collections::HashMap;
use std::fs::{self, File};
use std::io::Read;
use std::path::Path;

pub const TARGET_KEYS: [&str; 2] = ["XML:com.adobe.xmp", "Description"];
pub const MAX_TEXT_BLOCK_SIZE: usize = 2 * 1024 * 1024;
pub const MAX_HEAD: usize = 4 * 1024 * 1024;

const PNG_SIGNATURE: [u8; 8] = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NeedMore {
    pub offset: usize,
    pub length: usize,
}

#[derive(Debug, Clone, Default)]
pub struct PngHeadResult {
    pub ok: bool,
    pub width: Option<u32>,
    pub height: Option<u32>,
    pub text: HashMap<String, String>,
    pub reached_idat: bool,
    pub need_more: Option<NeedMore>,
}

fn inflate_limited(compressed: &[u8]) -> Option<Vec<u8>> {
    let mut decoder = ZlibDecoder::new(compressed);
    let mut out = Vec::new();
    let mut limited = decoder.by_ref().take((MAX_TEXT_BLOCK_SIZE as u64) + 1);
    limited.read_to_end(&mut out).ok()?;
    if out.len() > MAX_TEXT_BLOCK_SIZE {
        return None;
    }
    Some(out)
}

fn decode_latin1(bytes: &[u8]) -> String {
    bytes.iter().map(|&b| b as char).collect()
}

fn decode_text_chunk(chunk_type: &[u8; 4], data: &[u8]) -> Option<(String, String)> {
    let key_end = data.iter().position(|&b| b == 0)?;
    if key_end == 0 || key_end > 79 {
        return None;
    }
    let key = decode_latin1(&data[..key_end]);
    if !TARGET_KEYS.contains(&key.as_str()) {
        return None;
    }
    match chunk_type {
        b"tEXt" => Some((key, decode_latin1(&data[key_end + 1..]))),
        b"zTXt" => {
            if *data.get(key_end + 1)? != 0 {
                return None;
            }
            let raw = inflate_limited(&data[key_end + 2..])?;
            Some((key, decode_latin1(&raw)))
        }
        b"iTXt" => {
            let compressed = *data.get(key_end + 1)?;
            let method = *data.get(key_end + 2)?;
            if compressed != 0 && compressed != 1 {
                return None;
            }
            if compressed == 1 && method != 0 {
                return None;
            }
            let lang_end = data[key_end + 3..].iter().position(|&b| b == 0)? + key_end + 3;
            let trans_end = data[lang_end + 1..].iter().position(|&b| b == 0)? + lang_end + 1;
            let body = &data[trans_end + 1..];
            if compressed == 1 {
                let raw = inflate_limited(body)?;
                Some((key, String::from_utf8_lossy(&raw).into_owned()))
            } else {
                Some((key, String::from_utf8_lossy(body).into_owned()))
            }
        }
        _ => None,
    }
}

/// Incremental PNG header parser mirroring `electron/indexer/png-head.cjs`.
pub fn parse_png_head(buf: &[u8], file_size: usize) -> PngHeadResult {
    let limit = buf.len().min(file_size);
    let mut out = PngHeadResult::default();
    let set_need = |out: &mut PngHeadResult, length: usize| {
        out.need_more = Some(NeedMore {
            offset: limit,
            length: length.max(1),
        });
    };

    if limit < 8 {
        if file_size > limit {
            set_need(&mut out, file_size.min(8) - limit);
        }
        return out;
    }
    if buf[..8] != PNG_SIGNATURE {
        return out;
    }
    out.ok = true;

    let mut i = 8usize;
    while i < file_size {
        if i + 8 > limit {
            if i + 8 > file_size {
                return out;
            }
            set_need(&mut out, i + 8 - limit);
            return out;
        }
        let len = u32::from_be_bytes([buf[i], buf[i + 1], buf[i + 2], buf[i + 3]]) as usize;
        let chunk_type: [u8; 4] = [buf[i + 4], buf[i + 5], buf[i + 6], buf[i + 7]];
        if !chunk_type.iter().all(|b| b.is_ascii_alphabetic()) {
            return out;
        }

        let data_start = i + 8;
        let Some(data_end) = data_start.checked_add(len) else {
            return out;
        };
        let Some(next) = data_end.checked_add(4) else {
            return out;
        };
        if next > file_size {
            return out;
        }

        if &chunk_type == b"IDAT" || &chunk_type == b"IEND" {
            out.reached_idat = true;
            return out;
        }

        if &chunk_type == b"IHDR" {
            if len >= 8 {
                if data_start + 8 > limit {
                    set_need(&mut out, next - limit);
                    return out;
                }
                if out.width.is_none() {
                    out.width = Some(u32::from_be_bytes([
                        buf[data_start],
                        buf[data_start + 1],
                        buf[data_start + 2],
                        buf[data_start + 3],
                    ]));
                    out.height = Some(u32::from_be_bytes([
                        buf[data_start + 4],
                        buf[data_start + 5],
                        buf[data_start + 6],
                        buf[data_start + 7],
                    ]));
                }
            }
            i = next;
            continue;
        }

        if matches!(&chunk_type, b"tEXt" | b"zTXt" | b"iTXt") && len <= MAX_TEXT_BLOCK_SIZE {
            if next > limit {
                set_need(&mut out, next - limit);
                return out;
            }
            if let Some((k, v)) = decode_text_chunk(&chunk_type, &buf[data_start..data_end]) {
                out.text.insert(k, v);
            }
            i = next;
            continue;
        }

        i = next;
    }

    out
}

#[derive(Debug, Default)]
pub struct DimHead {
    pub width: Option<u32>,
    pub height: Option<u32>,
    pub need_bytes: Option<usize>,
}

/// Fast WebP & JPEG dimension header reader matching `electron/indexer/read-entry.cjs`.
pub fn image_dimensions(b: &[u8]) -> DimHead {
    if b.len() >= 20 && &b[0..4] == b"RIFF" && &b[8..12] == b"WEBP" {
        let kind = &b[12..16];
        if kind == b"VP8X" && b.len() >= 30 {
            let w = (b[24] as u32) | ((b[25] as u32) << 8) | ((b[26] as u32) << 16);
            let h = (b[27] as u32) | ((b[28] as u32) << 8) | ((b[29] as u32) << 16);
            return DimHead {
                width: Some(w + 1),
                height: Some(h + 1),
                need_bytes: None,
            };
        }
        if kind == b"VP8 " && b.len() >= 30 && b[23] == 0x9d && b[24] == 0x01 && b[25] == 0x2a {
            let w = u16::from_le_bytes([b[26], b[27]]) & 0x3fff;
            let h = u16::from_le_bytes([b[28], b[29]]) & 0x3fff;
            return DimHead {
                width: Some(w as u32),
                height: Some(h as u32),
                need_bytes: None,
            };
        }
        if kind == b"VP8L" && b.len() >= 25 && b[20] == 0x2f {
            let bits = u32::from_le_bytes([b[21], b[22], b[23], b[24]]);
            return DimHead {
                width: Some((bits & 0x3fff) + 1),
                height: Some(((bits >> 14) & 0x3fff) + 1),
                need_bytes: None,
            };
        }
    }
    if b.len() >= 2 && b[0] == 0xff && b[1] == 0xd8 {
        let mut i = 2usize;
        while i < b.len() {
            if b[i] != 0xff {
                i += 1;
                continue;
            }
            i += 1;
            while i < b.len() && b[i] == 0xff {
                i += 1;
            }
            if i >= b.len() {
                break;
            }
            let marker = b[i];
            i += 1;
            if marker == 0xda || marker == 0xd9 {
                break;
            }
            if marker == 0x01 || (0xd0..=0xd8).contains(&marker) {
                continue;
            }
            if i + 2 > b.len() {
                return DimHead {
                    need_bytes: Some(i + 2),
                    ..Default::default()
                };
            }
            let length = u16::from_be_bytes([b[i], b[i + 1]]) as usize;
            if length < 2 {
                break;
            }
            if (marker == 0xc0 || marker == 0xc2) && i + 7 <= b.len() {
                let h = u16::from_be_bytes([b[i + 3], b[i + 4]]) as u32;
                let w = u16::from_be_bytes([b[i + 5], b[i + 6]]) as u32;
                return DimHead {
                    width: Some(w),
                    height: Some(h),
                    need_bytes: None,
                };
            }
            if i + length > b.len() {
                return DimHead {
                    need_bytes: Some(i + length + 8),
                    ..Default::default()
                };
            }
            i += length;
        }
    }
    DimHead::default()
}

/// Read photo header metadata + optional sidecar summary matching `electron/indexer/read-entry.cjs`.
pub fn read_entry(root: &Path, entry: &WorkspaceEntry) -> (PhotoMetaPatch, Option<SidecarStat>) {
    let mut patch = PhotoMetaPatch {
        rel: entry.rel.clone(),
        size: entry.size,
        mtime: entry.mtime,
        status: "ready".into(),
        width: None,
        height: None,
        vrc: summarize_vrc(None, &entry.name),
        sidecar: None,
        error: None,
    };
    let mut side_stat = None;

    let mut run = || -> Result<(), String> {
        let root_real = fs::canonicalize(root).map_err(|_| "Invalid photo path".to_string())?;
        let Some(abs) = crate::path_boundary::resolve_workspace_path(root, &root_real, &entry.rel)
        else {
            return Err("Invalid photo path".into());
        };
        let mut fh = File::open(&abs).map_err(|e| e.to_string())?;
        let stat = fh.metadata().map_err(|e| e.to_string())?;
        let file_size = stat.len() as usize;
        patch.size = stat.len();
        patch.mtime = mtime_ms(&stat);

        let initial_len = file_size.min(65536);
        let mut buffer = vec![0u8; initial_len];
        let mut read_total = 0usize;
        while read_total < initial_len {
            let n = fh.read(&mut buffer[read_total..]).map_err(|e| e.to_string())?;
            if n == 0 {
                break;
            }
            read_total += n;
        }
        buffer.truncate(read_total);

        let is_png = abs
            .extension()
            .and_then(|e| e.to_str())
            .is_some_and(|e| e.eq_ignore_ascii_case("png"));

        if is_png {
            let mut head = parse_png_head(&buffer, file_size);
            for _ in 0..8 {
                let Some(nm) = &head.need_more else { break };
                let target = nm.offset.saturating_add(nm.length);
                if target <= buffer.len() || target > MAX_HEAD || target > file_size {
                    break;
                }
                let next_len = file_size
                    .min(MAX_HEAD)
                    .min(target.max(buffer.len() + 65536));
                let extra_needed = next_len.saturating_sub(buffer.len());
                if extra_needed == 0 {
                    break;
                }
                let old_len = buffer.len();
                buffer.resize(old_len + extra_needed, 0);
                let mut got = 0usize;
                while got < extra_needed {
                    let n = fh
                        .read(&mut buffer[old_len + got..])
                        .map_err(|e| e.to_string())?;
                    if n == 0 {
                        break;
                    }
                    got += n;
                }
                buffer.truncate(old_len + got);
                if got == 0 {
                    break;
                }
                head = parse_png_head(&buffer, file_size);
            }
            if !head.ok || !head.reached_idat || head.width.unwrap_or(0) == 0 || head.height.unwrap_or(0) == 0 {
                return Err("Incomplete PNG header".into());
            }
            patch.width = head.width;
            patch.height = head.height;
            patch.vrc = summarize_vrc(Some(&head.text), &entry.name);
        } else {
            let mut head = image_dimensions(&buffer);
            for _ in 0..8 {
                let Some(target) = head.need_bytes else { break };
                if target <= buffer.len() || target > MAX_HEAD || target > file_size {
                    break;
                }
                let next_len = file_size
                    .min(MAX_HEAD)
                    .min(target.max(buffer.len() + 65536));
                let extra_needed = next_len.saturating_sub(buffer.len());
                if extra_needed == 0 {
                    break;
                }
                let old_len = buffer.len();
                buffer.resize(old_len + extra_needed, 0);
                let mut got = 0usize;
                while got < extra_needed {
                    let n = fh
                        .read(&mut buffer[old_len + got..])
                        .map_err(|e| e.to_string())?;
                    if n == 0 {
                        break;
                    }
                    got += n;
                }
                buffer.truncate(old_len + got);
                if got == 0 {
                    break;
                }
                head = image_dimensions(&buffer);
            }
            patch.width = head.width;
            patch.height = head.height;
        }

        if entry.has_sidecar {
            let side_path = PathBuf::from(format!("{}{}", abs.display(), brand().sidecar_ext));
            let side = read_sidecar_file(&side_path)?;
            let summary = summarize_sidecar(&side.text)
                .ok_or_else(|| "Invalid sidecar JSON".to_string())?;
            let after = fs::metadata(&side_path).map_err(|e| e.to_string())?;
            if after.len() != side.stat.size || mtime_ms(&after) != side.stat.mtime {
                return Err("Sidecar changed during indexing".into());
            }
            side_stat = Some(side.stat);
            patch.sidecar = Some(summary);
        }

        Ok(())
    };

    if let Err(msg) = run() {
        patch.status = "error".into();
        patch.error = Some(msg);
    }

    (patch, side_stat)
}

use std::path::PathBuf;

#[cfg(test)]
mod tests {
    use super::*;
    use flate2::write::ZlibEncoder;
    use flate2::Compression;
    use std::io::Write;

    fn make_chunk(kind: &[u8; 4], data: &[u8]) -> Vec<u8> {
        let mut out = Vec::with_capacity(12 + data.len());
        out.extend_from_slice(&(data.len() as u32).to_be_bytes());
        out.extend_from_slice(kind);
        out.extend_from_slice(data);
        out.extend_from_slice(&[0u8; 4]); // CRC not verified by design
        out
    }

    #[test]
    fn parses_png_ihdr_text_ztxt_itxt_and_stops_at_idat() {
        let mut png = PNG_SIGNATURE.to_vec();
        let mut ihdr = vec![0u8; 13];
        ihdr[0..4].copy_from_slice(&1920u32.to_be_bytes());
        ihdr[4..8].copy_from_slice(&1080u32.to_be_bytes());
        png.extend_from_slice(&make_chunk(b"IHDR", &ihdr));

        // tEXt Description
        let mut desc = b"Description\0{\"application\":\"VRCX\"}".to_vec();
        png.extend_from_slice(&make_chunk(b"tEXt", &desc));
        desc.clear();

        // Compressed iTXt XML:com.adobe.xmp
        let mut enc = ZlibEncoder::new(Vec::new(), Compression::default());
        enc.write_all(b"<xmp>hello</xmp>").unwrap();
        let zipped = enc.finish().unwrap();
        let mut itxt = b"XML:com.adobe.xmp\0".to_vec();
        itxt.push(1); // compressed
        itxt.push(0); // deflate
        itxt.push(0); // empty lang
        itxt.push(0); // empty translated
        itxt.extend_from_slice(&zipped);
        png.extend_from_slice(&make_chunk(b"iTXt", &itxt));

        // Ignored key
        png.extend_from_slice(&make_chunk(b"tEXt", b"Software\0Ignored"));
        // IDAT
        png.extend_from_slice(&make_chunk(b"IDAT", b"pixels"));
        // Text AFTER IDAT must not be read
        png.extend_from_slice(&make_chunk(b"tEXt", b"Description\0SHOULD_NOT_READ"));

        // Partial slice triggers needMore
        let partial = parse_png_head(&png[..35], png.len());
        assert!(partial.ok);
        assert!(partial.need_more.is_some());

        // Full parse succeeds and stops at IDAT
        let full = parse_png_head(&png, png.len());
        assert!(full.ok);
        assert!(full.reached_idat);
        assert_eq!(full.width, Some(1920));
        assert_eq!(full.height, Some(1080));
        assert_eq!(
            full.text.get("Description").map(String::as_str),
            Some("{\"application\":\"VRCX\"}")
        );
        assert_eq!(
            full.text.get("XML:com.adobe.xmp").map(String::as_str),
            Some("<xmp>hello</xmp>")
        );
    }

    #[test]
    fn parses_jpeg_and_webp_dimensions() {
        // Minimal JPEG with SOF0 (640 x 480)
        let jpg = [
            0xff, 0xd8, 0xff, 0xc0, 0x00, 0x0b, 0x08, 0x01, 0xe0, 0x02, 0x80, 0x03, 0x01, 0x11,
            0x00, 0xff, 0xd9,
        ];
        let d = image_dimensions(&jpg);
        assert_eq!(d.width, Some(640));
        assert_eq!(d.height, Some(480));

        // Minimal WebP VP8X (1280 x 720 -> stored as w-1, h-1 in 24-bit LE)
        let mut webp = vec![0u8; 30];
        webp[0..4].copy_from_slice(b"RIFF");
        webp[8..12].copy_from_slice(b"WEBP");
        webp[12..16].copy_from_slice(b"VP8X");
        let w = 1279u32.to_le_bytes();
        let h = 719u32.to_le_bytes();
        webp[24..27].copy_from_slice(&w[..3]);
        webp[27..30].copy_from_slice(&h[..3]);
        let wd = image_dimensions(&webp);
        assert_eq!(wd.width, Some(1280));
        assert_eq!(wd.height, Some(720));
    }
}
