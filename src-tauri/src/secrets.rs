use base64::{engine::general_purpose::STANDARD, Engine as _};

const PREFIX_TAURI_ENC: &str = "tauri-enc:";
const PREFIX_PLAIN: &str = "plain:";
const PREFIX_LEGACY_ELECTRON: &str = "enc:";

#[derive(Debug, PartialEq, Eq)]
pub enum SecretRead {
    Value(String),
    LegacyElectron,
    Missing,
    Unreadable,
}

pub fn is_encryption_available() -> bool {
    #[cfg(target_os = "windows")]
    {
        true
    }
    #[cfg(not(target_os = "windows"))]
    {
        false
    }
}

pub fn encode_secret(plain: &str) -> Result<String, String> {
    #[cfg(target_os = "windows")]
    {
        let encrypted = dpapi_protect(plain.as_bytes())?;
        return Ok(format!("{PREFIX_TAURI_ENC}{}", STANDARD.encode(encrypted)));
    }
    #[cfg(not(target_os = "windows"))]
    {
        Ok(format!("{PREFIX_PLAIN}{plain}"))
    }
}

pub fn decode_secret(stored: Option<&str>) -> SecretRead {
    let Some(raw) = stored.filter(|s| !s.is_empty()) else {
        return SecretRead::Missing;
    };
    if let Some(rest) = raw.strip_prefix(PREFIX_PLAIN) {
        return SecretRead::Value(rest.to_string());
    }
    if raw.starts_with(PREFIX_LEGACY_ELECTRON) {
        // DG-4: legacy Electron safeStorage ciphertext -> prompt user to re-enter cleanly.
        return SecretRead::LegacyElectron;
    }
    if let Some(b64) = raw.strip_prefix(PREFIX_TAURI_ENC) {
        let Ok(bytes) = STANDARD.decode(b64) else {
            return SecretRead::Unreadable;
        };
        #[cfg(target_os = "windows")]
        {
            return match dpapi_unprotect(&bytes) {
                Ok(plain) => match String::from_utf8(plain) {
                    Ok(s) => SecretRead::Value(s),
                    Err(_) => SecretRead::Unreadable,
                },
                Err(_) => SecretRead::Unreadable,
            };
        }
        #[cfg(not(target_os = "windows"))]
        {
            let _ = bytes;
            return SecretRead::Unreadable;
        }
    }
    SecretRead::Unreadable
}

#[cfg(target_os = "windows")]
fn dpapi_protect(plain: &[u8]) -> Result<Vec<u8>, String> {
    use windows::Win32::Foundation::{HLOCAL, LocalFree};
    use windows::Win32::Security::Cryptography::{CryptProtectData, CRYPT_INTEGER_BLOB, CRYPTPROTECT_UI_FORBIDDEN};

    let input = CRYPT_INTEGER_BLOB {
        cbData: u32::try_from(plain.len()).map_err(|_| "secret too large")?,
        pbData: plain.as_ptr() as *mut u8,
    };
    let mut output = CRYPT_INTEGER_BLOB::default();
    unsafe {
        CryptProtectData(
            &input,
            None,
            None,
            None,
            None,
            CRYPTPROTECT_UI_FORBIDDEN,
            &mut output,
        )
        .map_err(|e| format!("DPAPI CryptProtectData failed: {e}"))?;
        let slice = std::slice::from_raw_parts(output.pbData, output.cbData as usize);
        let vec = slice.to_vec();
        let _ = LocalFree(Some(HLOCAL(output.pbData as *mut core::ffi::c_void)));
        Ok(vec)
    }
}

#[cfg(target_os = "windows")]
fn dpapi_unprotect(cipher: &[u8]) -> Result<Vec<u8>, String> {
    use windows::Win32::Foundation::{HLOCAL, LocalFree};
    use windows::Win32::Security::Cryptography::{CryptUnprotectData, CRYPT_INTEGER_BLOB, CRYPTPROTECT_UI_FORBIDDEN};

    let input = CRYPT_INTEGER_BLOB {
        cbData: u32::try_from(cipher.len()).map_err(|_| "ciphertext too large")?,
        pbData: cipher.as_ptr() as *mut u8,
    };
    let mut output = CRYPT_INTEGER_BLOB::default();
    unsafe {
        CryptUnprotectData(
            &input,
            None,
            None,
            None,
            None,
            CRYPTPROTECT_UI_FORBIDDEN,
            &mut output,
        )
        .map_err(|e| format!("DPAPI CryptUnprotectData failed: {e}"))?;
        let slice = std::slice::from_raw_parts(output.pbData, output.cbData as usize);
        let vec = slice.to_vec();
        let _ = LocalFree(Some(HLOCAL(output.pbData as *mut core::ffi::c_void)));
        Ok(vec)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn encodes_decodes_and_flags_legacy_electron_keys() {
        let encoded = encode_secret("sk-ant-api03-测试-key").unwrap();
        if cfg!(windows) {
            assert!(encoded.starts_with(PREFIX_TAURI_ENC));
        }
        assert_eq!(
            decode_secret(Some(&encoded)),
            SecretRead::Value("sk-ant-api03-测试-key".into())
        );
        assert_eq!(decode_secret(Some("plain:abc123")), SecretRead::Value("abc123".into()));
        assert_eq!(decode_secret(Some("enc:QUJDREVGRw==")), SecretRead::LegacyElectron);
        assert_eq!(decode_secret(None), SecretRead::Missing);
        assert_eq!(decode_secret(Some("tauri-enc:!!!invalid!!!")), SecretRead::Unreadable);
    }
}
