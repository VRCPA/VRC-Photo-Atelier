use base64::{engine::general_purpose::STANDARD, Engine as _};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{SystemTime, UNIX_EPOCH};
use tokio::sync::Mutex as AsyncMutex;
use uuid::Uuid;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct LutPayload {
    pub name: String,
    pub size: u32,
    pub encoding: String,
    pub data: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct StoredLut {
    pub name: String,
    pub size: u32,
    pub encoding: String,
    pub data: String,
    pub imported_at: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LutListItem {
    pub id: String,
    pub name: String,
    pub size: u32,
    pub imported_at: f64,
}

pub fn is_valid_lut_id(id: &str) -> bool {
    let Some(hex) = id.strip_prefix("lut-") else {
        return false;
    };
    hex.len() == 16 && hex.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
}

pub fn validate_payload(payload: &LutPayload) -> Result<(), String> {
    if payload.size < 2 || payload.size > 65 || payload.encoding != "u16le-base64" {
        return Err("Invalid LUT payload".into());
    }
    let size = payload.size as usize;
    let byte_length = size * size * size * 6;
    let expected_b64_len = byte_length.div_ceil(3) * 4;
    if payload.data.len() != expected_b64_len {
        return Err("Invalid LUT data length".into());
    }
    let bytes = STANDARD
        .decode(&payload.data)
        .map_err(|_| "Invalid LUT data".to_string())?;
    if bytes.len() != byte_length || STANDARD.encode(&bytes) != payload.data {
        return Err("Invalid LUT data".into());
    }
    Ok(())
}

pub struct LutStore {
    dir: PathBuf,
    locks: Mutex<HashMap<String, Arc<AsyncMutex<()>>>>,
}

impl LutStore {
    pub fn new(user_data: &Path) -> Self {
        Self {
            dir: user_data.join("luts"),
            locks: Mutex::new(HashMap::new()),
        }
    }

    fn file_for(&self, id: &str) -> Result<PathBuf, String> {
        if !is_valid_lut_id(id) {
            return Err("Invalid LUT ID".into());
        }
        Ok(self.dir.join(format!("{id}.json")))
    }

    fn lock_for(&self, id: &str) -> Arc<AsyncMutex<()>> {
        let mut map = self.locks.lock().unwrap_or_else(|e| e.into_inner());
        map.entry(id.to_string())
            .or_insert_with(|| Arc::new(AsyncMutex::new(())))
            .clone()
    }

    pub fn read(&self, id: &str) -> Result<Option<StoredLut>, String> {
        let path = self.file_for(id)?;
        let raw = match fs::read_to_string(&path) {
            Ok(text) => text,
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => return Ok(None),
            Err(err) => return Err(err.to_string()),
        };
        let stored: StoredLut =
            serde_json::from_str(&raw).map_err(|_| "Invalid LUT payload".to_string())?;
        if !stored.imported_at.is_finite() {
            return Err("Invalid LUT import time".into());
        }
        validate_payload(&LutPayload {
            name: stored.name.clone(),
            size: stored.size,
            encoding: stored.encoding.clone(),
            data: stored.data.clone(),
        })?;
        Ok(Some(stored))
    }

    pub fn list(&self) -> Result<Vec<LutListItem>, String> {
        let entries = match fs::read_dir(&self.dir) {
            Ok(rd) => rd,
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
            Err(err) => return Err(err.to_string()),
        };
        let mut out = Vec::new();
        for entry in entries.flatten() {
            let Ok(ft) = entry.file_type() else { continue };
            if !ft.is_file() {
                continue;
            }
            let name = entry.file_name();
            let Some(name_str) = name.to_str() else { continue };
            let Some(id) = name_str.strip_suffix(".json") else {
                continue;
            };
            if !is_valid_lut_id(id) {
                continue;
            }
            if let Ok(Some(stored)) = self.read(id) {
                out.push(LutListItem {
                    id: id.to_string(),
                    name: stored.name,
                    size: stored.size,
                    imported_at: stored.imported_at,
                });
            }
        }
        Ok(out)
    }

    pub async fn save(&self, id: &str, payload: LutPayload) -> Result<(), String> {
        let destination = self.file_for(id)?;
        validate_payload(&payload)?;
        let lock = self.lock_for(id);
        let _guard = lock.lock().await;

        fs::create_dir_all(&self.dir).map_err(|e| e.to_string())?;
        let now_ms = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_millis() as f64)
            .unwrap_or(0.0);
        let stored = StoredLut {
            name: payload.name,
            size: payload.size,
            encoding: payload.encoding,
            data: payload.data,
            imported_at: now_ms,
        };
        let serialized = serde_json::to_vec(&stored).map_err(|e| e.to_string())?;
        let temp = self.dir.join(format!("{id}.{}.tmp", Uuid::new_v4()));

        let write_res = (|| -> std::io::Result<()> {
            let mut f = OpenOptions::new().write(true).create_new(true).open(&temp)?;
            f.write_all(&serialized)?;
            f.flush()?;
            drop(f);
            fs::rename(&temp, &destination)?;
            Ok(())
        })();

        if let Err(err) = write_res {
            let _ = fs::remove_file(&temp);
            return Err(err.to_string());
        }
        Ok(())
    }

    pub async fn remove(&self, id: &str) -> Result<(), String> {
        let target = self.file_for(id)?;
        let lock = self.lock_for(id);
        let _guard = lock.lock().await;
        match fs::remove_file(&target) {
            Ok(()) => Ok(()),
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(()),
            Err(err) => Err(err.to_string()),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_payload(name: &str) -> LutPayload {
        LutPayload {
            name: name.into(),
            size: 2,
            encoding: "u16le-base64".into(),
            data: STANDARD.encode(vec![35u8; 2 * 2 * 2 * 6]),
        }
    }

    #[tokio::test]
    async fn validates_ids_payloads_concurrent_saves_and_removal() {
        let dir = std::env::temp_dir().join(format!("vrcpa-luts-test-{}", Uuid::new_v4()));
        let store = Arc::new(LutStore::new(&dir));
        let id = "lut-0123456789abcdef";

        assert!(store.list().unwrap().is_empty());
        assert!(store.read(id).unwrap().is_none());

        for bad_id in ["../../x", "lut-ABC", "", "lut-0123456789abcdef\n"] {
            assert!(store.read(bad_id).is_err());
            assert!(store.remove(bad_id).await.is_err());
            assert!(store.save(bad_id, sample_payload("Bad")).await.is_err());
        }

        let valid = sample_payload("Warm look");
        assert!(store.save(id, LutPayload { data: "AAAA".into(), ..valid.clone() }).await.is_err());
        assert!(store.save(id, LutPayload { data: format!("!{}", &valid.data[1..]), ..valid.clone() }).await.is_err());
        assert!(store.save(id, LutPayload { size: 66, ..valid.clone() }).await.is_err());

        store.save(id, valid.clone()).await.unwrap();
        let stored = store.read(id).unwrap().unwrap();
        assert_eq!(stored.name, "Warm look");
        assert_eq!(store.list().unwrap().len(), 1);

        let s1 = store.clone();
        let s2 = store.clone();
        let (r1, r2) = tokio::join!(
            s1.save(id, sample_payload("First writer")),
            s2.save(id, sample_payload("Second writer")),
        );
        r1.unwrap();
        r2.unwrap();
        let after = store.read(id).unwrap().unwrap();
        assert!(after.name == "First writer" || after.name == "Second writer");

        // No leftover tmp files
        let files: Vec<_> = fs::read_dir(dir.join("luts"))
            .unwrap()
            .flatten()
            .map(|e| e.file_name().to_string_lossy().into_owned())
            .collect();
        assert_eq!(files, vec![format!("{id}.json")]);

        store.remove(id).await.unwrap();
        store.remove(id).await.unwrap();
        assert!(store.read(id).unwrap().is_none());
        assert!(store.list().unwrap().is_empty());

        let _ = fs::remove_dir_all(&dir);
    }
}
