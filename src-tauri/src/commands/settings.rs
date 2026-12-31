use crate::brand::mcp_protocol;
use crate::secrets::{decode_secret, encode_secret, is_encryption_available, SecretRead};
use crate::shadowban::{
    default_models, detect, is_valid_provider, DetectOptions, ShadowbanResult, DEFAULT_COMPAT_URL,
    PROVIDERS,
};
use crate::AppState;
use serde::Serialize;
use serde_json::Value;
use std::collections::HashMap;
use tauri::State;

const MAX_SETTINGS_JSON_LEN: usize = 64 * 1024;
const MAX_API_KEY_LEN: usize = 512;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AiKeyStatusResponse {
    pub keys: HashMap<String, bool>,
    pub encrypted: bool,
    pub defaults: HashMap<String, String>,
    pub compat_url: &'static str,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub legacy_keys_need_reentry: Vec<String>,
}

#[derive(Debug, Serialize)]
#[serde(untagged)]
pub enum ShadowbanResponse {
    Ok {
        ok: bool,
        result: ShadowbanResult,
    },
    Err {
        ok: bool,
        error: String,
        #[serde(skip_serializing_if = "Option::is_none")]
        message: Option<String>,
    },
}

#[tauri::command]
pub fn settings_get(state: State<'_, AppState>) -> Option<Value> {
    let cfg = state.config.lock().unwrap_or_else(|e| e.into_inner());
    cfg.settings.clone()
}

#[tauri::command]
pub fn settings_set(state: State<'_, AppState>, settings: Value) -> Result<(), String> {
    if !settings.is_object() {
        return Ok(());
    }
    let serialized = serde_json::to_string(&settings).map_err(|e| e.to_string())?;
    if serialized.len() > MAX_SETTINGS_JSON_LEN {
        return Ok(());
    }
    let livecam_enabled = settings
        .get("livecam")
        .and_then(|l| l.get("enabled"))
        .and_then(Value::as_bool)
        .unwrap_or(false);
    let settings_for_sync = settings.clone();
    let mut cfg = state.config.lock().unwrap_or_else(|e| e.into_inner());
    cfg.settings = Some(settings);
    cfg.save(&state.user_data)?;
    drop(cfg);
    state.sync_memory_mode();
    state.sync_mcp();
    if !livecam_enabled {
        let bridge = state.livecam_bridge.clone();
        tauri::async_runtime::spawn(async move {
            let _ = bridge.close_helper().await;
        });
    } else {
        state
            .livecam_bridge
            .notify_sync_async(serde_json::json!({ "settings": settings_for_sync }));
    }
    Ok(())
}

#[tauri::command]
pub fn mcp_regen_token(state: State<'_, AppState>) -> Result<String, String> {
    let mut cfg = state.config.lock().unwrap_or_else(|e| e.into_inner());
    cfg.regen_mcp_token(&state.user_data)
}

#[tauri::command]
pub fn ai_key_status(state: State<'_, AppState>) -> AiKeyStatusResponse {
    let cfg = state.config.lock().unwrap_or_else(|e| e.into_inner());
    build_ai_key_status(&cfg.ai_keys)
}

pub(crate) fn build_ai_key_status(ai_keys: &HashMap<String, String>) -> AiKeyStatusResponse {
    let mut keys = HashMap::with_capacity(PROVIDERS.len());
    let mut legacy = Vec::new();
    for provider in PROVIDERS {
        match decode_secret(ai_keys.get(provider).map(String::as_str)) {
            SecretRead::Value(v) => {
                keys.insert(provider.to_string(), !v.is_empty());
            }
            SecretRead::LegacyElectron => {
                keys.insert(provider.to_string(), false);
                legacy.push(provider.to_string());
            }
            SecretRead::Missing | SecretRead::Unreadable => {
                keys.insert(provider.to_string(), false);
            }
        }
    }
    AiKeyStatusResponse {
        keys,
        encrypted: is_encryption_available(),
        defaults: default_models(),
        compat_url: DEFAULT_COMPAT_URL,
        legacy_keys_need_reentry: legacy,
    }
}

#[tauri::command]
pub fn ai_set_key(
    state: State<'_, AppState>,
    provider: String,
    key: Option<String>,
) -> Result<bool, String> {
    if !is_valid_provider(&provider) {
        return Ok(false);
    }
    let trimmed = key.as_deref().map(str::trim).unwrap_or("");
    let mut cfg = state.config.lock().unwrap_or_else(|e| e.into_inner());
    if trimmed.is_empty() {
        cfg.ai_keys.remove(&provider);
    } else if trimmed.encode_utf16().count() > MAX_API_KEY_LEN {
        return Ok(false);
    } else {
        let encoded = encode_secret(trimmed)?;
        cfg.ai_keys.insert(provider, encoded);
    }
    cfg.save(&state.user_data)?;
    Ok(true)
}

#[tauri::command]
pub async fn ai_shadowban(
    state: State<'_, AppState>,
    image: Option<String>,
    lang: Option<String>,
) -> Result<ShadowbanResponse, String> {
    let (consent_ok, enabled, provider, model, base_url, api_key) = {
        let cfg = state.config.lock().unwrap_or_else(|e| e.into_inner());
        let consent_ok = cfg.mcp_consent_version() >= mcp_protocol().terms_version as u64;
        let sb = cfg.settings.as_ref().and_then(|s| s.get("shadowban"));
        let enabled = sb
            .and_then(|v| v.get("enabled"))
            .and_then(Value::as_bool)
            .unwrap_or(false);
        let raw_provider = sb
            .and_then(|v| v.get("provider"))
            .and_then(Value::as_str)
            .unwrap_or("anthropic");
        let provider = if is_valid_provider(raw_provider) {
            raw_provider.to_string()
        } else {
            "anthropic".to_string()
        };
        let model = sb
            .and_then(|v| v.get("model"))
            .and_then(Value::as_str)
            .map(str::to_string);
        let base_url = sb
            .and_then(|v| v.get("baseUrl"))
            .and_then(Value::as_str)
            .map(str::to_string);
        let api_key = match decode_secret(cfg.ai_keys.get(&provider).map(String::as_str)) {
            SecretRead::Value(v) if !v.is_empty() => Some(v),
            _ => None,
        };
        (consent_ok, enabled, provider, model, base_url, api_key)
    };

    if !consent_ok {
        return Ok(ShadowbanResponse::Err {
            ok: false,
            error: "consent".into(),
            message: None,
        });
    }
    if !enabled {
        return Ok(ShadowbanResponse::Err {
            ok: false,
            error: "disabled".into(),
            message: None,
        });
    }

    let img = image.unwrap_or_default();
    let lng = lang.unwrap_or_else(|| "en".into());
    Ok(match detect(
        &state.http_client,
        DetectOptions {
            provider: &provider,
            model: model.as_deref(),
            base_url: base_url.as_deref(),
            api_key: api_key.as_deref(),
            image: &img,
            lang: &lng,
            endpoint_override: None,
        },
    )
    .await
    {
        Ok(result) => ShadowbanResponse::Ok { ok: true, result },
        Err(err) => ShadowbanResponse::Err {
            ok: false,
            error: err.code.to_string(),
            message: Some(err.message.chars().take(300).collect()),
        },
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn key_status_reports_legacy_electron_entries_for_reentry() {
        let mut map = HashMap::new();
        map.insert("anthropic".into(), "enc:QUJDREVGRw==".into());
        map.insert("openai".into(), encode_secret("sk-valid").unwrap());
        map.insert("gemini".into(), "plain:gem-key".into());

        let status = build_ai_key_status(&map);
        assert_eq!(status.keys.get("anthropic"), Some(&false));
        assert_eq!(status.keys.get("openai"), Some(&true));
        assert_eq!(status.keys.get("gemini"), Some(&true));
        assert_eq!(status.keys.get("compat"), Some(&false));
        assert_eq!(status.legacy_keys_need_reentry, vec!["anthropic"]);
        assert_eq!(status.compat_url, DEFAULT_COMPAT_URL);

        // Ensure legacyKeysNeedReentry is omitted when empty
        let empty = build_ai_key_status(&HashMap::new());
        let json = serde_json::to_value(&empty).unwrap();
        assert!(json.get("legacyKeysNeedReentry").is_none());
    }
}
