use crate::brand::{brand, mcp_protocol};
use crate::path_boundary::safe_name;
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine as _};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use uuid::Uuid;

/// Resolve the application userData directory aligned with Electron (`app.getPath('userData')`)
/// per DG-4 so existing `vrcpa-config.json`, `luts/`, `optional-models/`, `meta-cache/`, and
/// `vrc-import.sqlite` are inherited seamlessly across upgrade.
pub fn user_data_dir() -> PathBuf {
    if let Some(override_dir) = std::env::var_os("VRCPA_USER_DATA") {
        if !override_dir.is_empty() {
            return PathBuf::from(override_dir);
        }
    }
    dirs::config_dir()
        .or_else(dirs::data_dir)
        .unwrap_or_else(|| PathBuf::from("."))
        .join(&brand().name)
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppConfig {
    #[serde(default)]
    pub last_workspace: Option<String>,
    #[serde(default)]
    pub recent: Vec<String>,
    #[serde(default)]
    pub settings: Option<Value>,
    #[serde(default)]
    pub vrc_warned: Vec<String>,
    #[serde(default)]
    pub mcp_token: Option<String>,
    #[serde(default)]
    pub ai_keys: HashMap<String, String>,
    /// Preserve any unknown keys from Electron or future versions without stripping.
    #[serde(flatten)]
    pub extra: Map<String, Value>,
}

impl AppConfig {
    pub fn config_path(user_data: &Path) -> PathBuf {
        user_data.join("vrcpa-config.json")
    }

    pub fn load(user_data: &Path) -> Self {
        let file = Self::config_path(user_data);
        let Ok(raw) = fs::read_to_string(&file) else {
            return Self::default();
        };
        let Ok(mut cfg) = serde_json::from_str::<AppConfig>(&raw) else {
            return Self::default();
        };
        if !matches!(cfg.settings, Some(Value::Object(_))) {
            cfg.settings = None;
        }
        cfg
    }

    /// Atomic JSON write (`{file}.{uuid}.tmp` -> rename), matching `electron/main.cjs`.
    pub fn save(&self, user_data: &Path) -> Result<(), String> {
        let file = Self::config_path(user_data);
        if let Some(parent) = file.parent() {
            fs::create_dir_all(parent).map_err(|e| format!("create config dir failed: {e}"))?;
        }
        let tmp = user_data.join(format!("vrcpa-config.json.{}.tmp", Uuid::new_v4()));
        let text = serde_json::to_string_pretty(self)
            .map_err(|e| format!("serialize config failed: {e}"))?;
        if let Err(err) = fs::write(&tmp, text) {
            let _ = fs::remove_file(&tmp);
            return Err(format!("write temp config failed: {err}"));
        }
        if let Err(err) = fs::rename(&tmp, &file) {
            let _ = fs::remove_file(&tmp);
            return Err(format!("atomic rename config failed: {err}"));
        }
        Ok(())
    }

    pub fn language(&self) -> Option<&str> {
        self.settings
            .as_ref()
            .and_then(|s| s.get("language"))
            .and_then(Value::as_str)
    }

    pub fn theme(&self) -> &str {
        self.settings
            .as_ref()
            .and_then(|s| s.get("theme"))
            .and_then(Value::as_str)
            .unwrap_or("dark")
    }

    pub fn export_subfolder(&self) -> String {
        let sub = self
            .settings
            .as_ref()
            .and_then(|s| s.get("export"))
            .and_then(|e| e.get("subfolder"))
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty());
        match sub {
            Some(name) => safe_name(name, "Export"),
            None => "Export".to_string(),
        }
    }

    pub fn mcp_consent_version(&self) -> u64 {
        self.settings
            .as_ref()
            .and_then(|s| s.get("mcp"))
            .and_then(|m| m.get("consentVersion"))
            .and_then(Value::as_u64)
            .unwrap_or(0)
    }

    pub fn mcp_allowed(&self) -> bool {
        let enabled = self
            .settings
            .as_ref()
            .and_then(|s| s.get("mcp"))
            .and_then(|m| m.get("enabled"))
            .and_then(Value::as_bool)
            .unwrap_or(false);
        enabled && self.mcp_consent_version() >= mcp_protocol().terms_version as u64
    }

    pub fn mcp_port(&self) -> u16 {
        self.settings
            .as_ref()
            .and_then(|s| s.get("mcp"))
            .and_then(|m| m.get("port"))
            .and_then(Value::as_u64)
            .and_then(|p| u16::try_from(p).ok())
            .filter(|&p| p >= 1024)
            .unwrap_or_else(|| mcp_protocol().default_port)
    }

    pub fn ensure_mcp_token(&mut self, user_data: &Path) -> Result<String, String> {
        if let Some(tok) = &self.mcp_token {
            if tok.len() >= 32 {
                return Ok(tok.clone());
            }
        }
        let token = generate_mcp_token()?;
        self.mcp_token = Some(token.clone());
        self.save(user_data)?;
        Ok(token)
    }

    pub fn regen_mcp_token(&mut self, user_data: &Path) -> Result<String, String> {
        let token = generate_mcp_token()?;
        self.mcp_token = Some(token.clone());
        self.save(user_data)?;
        Ok(token)
    }
}

pub fn generate_mcp_token() -> Result<String, String> {
    let mut bytes = [0u8; 32];
    getrandom::fill(&mut bytes).map_err(|e| format!("random generation failed: {e}"))?;
    Ok(URL_SAFE_NO_PAD.encode(bytes))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn config_round_trips_atomically_and_preserves_unknown_keys() {
        let dir = std::env::temp_dir().join(format!("vrcpa-cfg-test-{}", Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        fs::write(
            AppConfig::config_path(&dir),
            r#"{"lastWorkspace":"C:/Photos","recent":["C:/Photos"],"settings":{"language":"zh","export":{"subfolder":"CON"}},"futureFlag":123}"#,
        )
        .unwrap();

        let mut cfg = AppConfig::load(&dir);
        assert_eq!(cfg.last_workspace.as_deref(), Some("C:/Photos"));
        assert_eq!(cfg.language(), Some("zh"));
        assert_eq!(cfg.export_subfolder(), "_CON");
        assert_eq!(cfg.extra.get("futureFlag"), Some(&Value::from(123)));

        let tok = cfg.ensure_mcp_token(&dir).unwrap();
        assert!(tok.len() >= 40);
        let reloaded = AppConfig::load(&dir);
        assert_eq!(reloaded.mcp_token.as_deref(), Some(tok.as_str()));
        assert_eq!(reloaded.extra.get("futureFlag"), Some(&Value::from(123)));

        // No leftover temp files
        let entries: Vec<_> = fs::read_dir(&dir)
            .unwrap()
            .filter_map(Result::ok)
            .map(|e| e.file_name().to_string_lossy().into_owned())
            .collect();
        assert_eq!(entries, vec!["vrcpa-config.json"]);
        let _ = fs::remove_dir_all(&dir);
    }
}
