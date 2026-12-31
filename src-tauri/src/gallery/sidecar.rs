use crate::gallery::{mtime_ms, SidecarSummary};
use serde_json::Value;
use std::fs::File;
use std::io::Read;
use std::path::Path;

pub const MAX_SIDECAR_BYTES: u64 = 200 * 1024 * 1024;

#[derive(Debug, Clone, Copy)]
pub struct SidecarStat {
    pub size: u64,
    pub mtime: f64,
}

pub struct SidecarReadResult {
    pub text: String,
    pub stat: SidecarStat,
}

pub fn check_sidecar_size(size: u64) -> Result<(), String> {
    if size > MAX_SIDECAR_BYTES {
        return Err(format!(
            "Sidecar exceeds the {} MiB size limit",
            MAX_SIDECAR_BYTES / (1024 * 1024)
        ));
    }
    Ok(())
}

/// Read sidecar from a single file handle with hard size cap and concurrent-write detection
/// (exact mirror of `electron/indexer/sidecar-file.cjs`).
pub fn read_sidecar_file(file: &Path) -> Result<SidecarReadResult, String> {
    let mut fh = File::open(file).map_err(|e| e.to_string())?;
    let stat = fh.metadata().map_err(|e| e.to_string())?;
    let size = stat.len();
    check_sidecar_size(size)?;
    if !stat.is_file() {
        return Err("Sidecar is not a regular file".into());
    }
    let mtime = mtime_ms(&stat);
    let mut buf = vec![0u8; size as usize];
    let mut offset = 0usize;
    while offset < buf.len() {
        let chunk = (buf.len() - offset).min(65536);
        let n = fh
            .read(&mut buf[offset..offset + chunk])
            .map_err(|e| e.to_string())?;
        if n == 0 {
            return Err("Sidecar changed during reading".into());
        }
        offset += n;
    }
    let mut extra = [0u8; 1];
    let extra_read = fh.read(&mut extra).map_err(|e| e.to_string())?;
    let after = fh.metadata().map_err(|e| e.to_string())?;
    if extra_read > 0 || after.len() != size || mtime_ms(&after) != mtime {
        return Err("Sidecar changed during reading".into());
    }
    let text = String::from_utf8(buf).map_err(|e| format!("Invalid UTF-8 sidecar: {e}"))?;
    Ok(SidecarReadResult {
        text,
        stat: SidecarStat { size, mtime },
    })
}

/// Mirror of `electron/indexer/sidecar-summary.cjs`.
pub fn summarize_sidecar(text: &str) -> Option<SidecarSummary> {
    let Value::Object(sc) = serde_json::from_str::<Value>(text).ok()? else {
        return None;
    };
    let rating = sc
        .get("rating")
        .and_then(Value::as_f64)
        .filter(|v| v.is_finite())
        .map(|v| v.round().clamp(0.0, 5.0) as u8)
        .unwrap_or(0);
    let flag = sc
        .get("flag")
        .and_then(Value::as_str)
        .unwrap_or("none")
        .to_string();
    let color_label = sc
        .get("colorLabel")
        .and_then(Value::as_str)
        .unwrap_or("none")
        .to_string();
    let tags = sc
        .get("tags")
        .and_then(Value::as_array)
        .map(|arr| {
            arr.iter()
                .filter_map(Value::as_str)
                .map(str::to_string)
                .collect()
        })
        .unwrap_or_default();
    let tag_defs = sc
        .get("tagDefs")
        .and_then(Value::as_array)
        .map(|arr| {
            arr.iter()
                .filter(|t| {
                    t.get("id").and_then(Value::as_str).is_some()
                        && t.get("name").and_then(Value::as_str).is_some()
                })
                .cloned()
                .collect()
        })
        .unwrap_or_default();

    let history_edits = sc
        .get("history")
        .and_then(Value::as_array)
        .map(|arr| {
            arr.iter()
                .filter(|h| {
                    h.is_object()
                        && h.get("params")
                            .is_some_and(|p| !p.is_null() && *p != Value::Bool(false))
                })
                .count()
                > 1
        })
        .unwrap_or(false);
    let snapshot_edits = sc
        .get("snapshots")
        .and_then(Value::as_array)
        .map(|arr| arr.iter().any(Value::is_object))
        .unwrap_or(false);

    let width = sc
        .get("width")
        .and_then(Value::as_f64)
        .filter(|v| v.is_finite());
    let height = sc
        .get("height")
        .and_then(Value::as_f64)
        .filter(|v| v.is_finite());

    Some(SidecarSummary {
        rating,
        flag,
        color_label,
        tags,
        tag_defs,
        has_edits: history_edits || snapshot_edits,
        width,
        height,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use uuid::Uuid;

    #[test]
    fn reads_and_summarizes_sidecar_matching_electron_contract() {
        let dir = std::env::temp_dir().join(format!("vrcpa-sidecar-test-{}", Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        let file = dir.join("shot.png.vrcpa");
        fs::write(
            &file,
            r#"{"rating":4.6,"flag":"pick","colorLabel":"red","tags":["t1",123],"tagDefs":[{"id":"t1","name":"Portrait"},{"id":"bad"}],"history":[{"params":{}},{"params":{"exposure":1}}],"width":1920,"height":1080}"#,
        )
        .unwrap();

        let read = read_sidecar_file(&file).unwrap();
        let summary = summarize_sidecar(&read.text).unwrap();
        assert_eq!(summary.rating, 5);
        assert_eq!(summary.flag, "pick");
        assert_eq!(summary.color_label, "red");
        assert_eq!(summary.tags, vec!["t1"]);
        assert_eq!(summary.tag_defs.len(), 1);
        assert!(summary.has_edits);
        assert_eq!(summary.width, Some(1920.0));
        assert_eq!(summary.height, Some(1080.0));

        assert!(summarize_sidecar("[]").is_none());
        assert!(summarize_sidecar("{bad").is_none());
        let _ = fs::remove_dir_all(&dir);
    }
}
