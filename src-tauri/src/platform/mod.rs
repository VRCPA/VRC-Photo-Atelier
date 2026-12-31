use serde::Serialize;
use std::collections::BTreeSet;
use sysinfo::System;

/// Node/Electron-compatible platform identifier expected by `src/` (e.g. `hardwareAdvisor.ts`).
pub fn node_platform() -> &'static str {
    match std::env::consts::OS {
        "windows" => "win32",
        "macos" => "darwin",
        other => other,
    }
}

/// Node/Electron-compatible architecture identifier expected by `src/`.
pub fn node_arch() -> &'static str {
    match std::env::consts::ARCH {
        "x86_64" => "x64",
        "aarch64" => "arm64",
        other => other,
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HardwareGpuInfo {
    pub name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub vendor_id: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub device_id: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub active: Option<bool>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HardwareInfo {
    pub gpus: Vec<HardwareGpuInfo>,
    pub cpu_model: String,
    pub cpu_cores: usize,
    #[serde(rename = "totalMemoryMB")]
    pub total_memory_mb: u64,
    pub platform: &'static str,
    pub arch: &'static str,
}

pub fn collect_hardware_info() -> HardwareInfo {
    let mut sys = System::new();
    sys.refresh_memory();
    sys.refresh_cpu_list(sysinfo::CpuRefreshKind::nothing());
    let cpus = sys.cpus();
    let cpu_model = cpus
        .first()
        .map(|c| c.brand().trim().to_string())
        .unwrap_or_default();
    let cpu_cores = cpus.len().max(1);
    let total_memory_mb = sys.total_memory() / (1024 * 1024);

    HardwareInfo {
        gpus: enumerate_gpus(),
        cpu_model,
        cpu_cores,
        total_memory_mb,
        platform: node_platform(),
        arch: node_arch(),
    }
}

#[cfg(target_os = "windows")]
fn enumerate_gpus() -> Vec<HardwareGpuInfo> {
    use windows::Win32::Graphics::Dxgi::{
        CreateDXGIFactory1, IDXGIFactory1, DXGI_ADAPTER_FLAG_SOFTWARE,
    };

    let Ok(factory) = (unsafe { CreateDXGIFactory1::<IDXGIFactory1>() }) else {
        return Vec::new();
    };
    let mut gpus = Vec::new();
    let mut index = 0u32;
    loop {
        let Ok(adapter) = (unsafe { factory.EnumAdapters1(index) }) else {
            break;
        };
        index += 1;
        let Ok(desc) = (unsafe { adapter.GetDesc1() }) else {
            continue;
        };
        if (desc.Flags & (DXGI_ADAPTER_FLAG_SOFTWARE.0 as u32)) != 0 {
            continue;
        }
        let end = desc
            .Description
            .iter()
            .position(|&c| c == 0)
            .unwrap_or(desc.Description.len());
        let name = String::from_utf16_lossy(&desc.Description[..end])
            .trim()
            .to_string();
        if name.is_empty() && desc.VendorId == 0 {
            continue;
        }
        gpus.push(HardwareGpuInfo {
            name,
            vendor_id: Some(desc.VendorId),
            device_id: Some(desc.DeviceId),
            active: Some(gpus.is_empty()),
        });
    }
    gpus
}

#[cfg(target_os = "macos")]
fn enumerate_gpus() -> Vec<HardwareGpuInfo> {
    let Ok(out) = std::process::Command::new("system_profiler")
        .args(["SPDisplaysDataType", "-json"])
        .output()
    else {
        return Vec::new();
    };
    let Ok(val) = serde_json::from_slice::<serde_json::Value>(&out.stdout) else {
        return Vec::new();
    };
    let Some(arr) = val.get("SPDisplaysDataType").and_then(|v| v.as_array()) else {
        return Vec::new();
    };
    arr.iter()
        .enumerate()
        .filter_map(|(i, item)| {
            let name = item
                .get("sppci_model")
                .or_else(|| item.get("_name"))
                .and_then(|v| v.as_str())?
                .trim()
                .to_string();
            if name.is_empty() {
                return None;
            }
            Some(HardwareGpuInfo {
                name,
                vendor_id: None,
                device_id: None,
                active: Some(i == 0),
            })
        })
        .collect()
}

#[cfg(all(not(target_os = "windows"), not(target_os = "macos")))]
fn enumerate_gpus() -> Vec<HardwareGpuInfo> {
    Vec::new()
}

/// Enumerate installed system font family names without spawning PowerShell on Windows.
pub fn list_system_fonts() -> Result<Vec<String>, String> {
    #[cfg(target_os = "windows")]
    {
        return list_windows_fonts();
    }
    #[cfg(target_os = "macos")]
    {
        return list_macos_fonts();
    }
    #[cfg(all(not(target_os = "windows"), not(target_os = "macos")))]
    {
        Ok(Vec::new())
    }
}

#[cfg(target_os = "windows")]
fn list_windows_fonts() -> Result<Vec<String>, String> {
    use windows::Win32::Foundation::LPARAM;
    use windows::Win32::Graphics::Gdi::{
        EnumFontFamiliesExW, GetDC, ReleaseDC, DEFAULT_CHARSET, LOGFONTW, TEXTMETRICW,
    };

    unsafe extern "system" fn callback(
        lpelfe: *const LOGFONTW,
        _lpntme: *const TEXTMETRICW,
        _font_type: u32,
        lparam: LPARAM,
    ) -> i32 {
        if lpelfe.is_null() || lparam.0 == 0 {
            return 1;
        }
        let set = &mut *(lparam.0 as *mut BTreeSet<String>);
        let face = &(*lpelfe).lfFaceName;
        let len = face.iter().position(|&c| c == 0).unwrap_or(face.len());
        let name = String::from_utf16_lossy(&face[..len]);
        let trimmed = name.trim();
        if !trimmed.is_empty() && !trimmed.starts_with('@') {
            set.insert(trimmed.to_string());
        }
        1
    }

    let mut set = BTreeSet::<String>::new();
    let mut lf = LOGFONTW::default();
    lf.lfCharSet = DEFAULT_CHARSET;
    unsafe {
        let hdc = GetDC(None);
        if hdc.is_invalid() {
            return Err("GetDC failed".into());
        }
        EnumFontFamiliesExW(
            hdc,
            &lf,
            Some(callback),
            LPARAM(&mut set as *mut BTreeSet<String> as isize),
            0,
        );
        ReleaseDC(None, hdc);
    }
    Ok(set.into_iter().collect())
}

#[cfg(target_os = "macos")]
fn list_macos_fonts() -> Result<Vec<String>, String> {
    let script = r#"ObjC.import('CoreText'); const arr = $.CTFontManagerCopyAvailableFontFamilyNames(); const out = []; for (let i = 0; i < arr.count; i++) out.push(ObjC.unwrap(arr.objectAtIndex(i))); JSON.stringify(out);"#;
    let out = std::process::Command::new("osascript")
        .args(["-l", "JavaScript", "-e", script])
        .output()
        .map_err(|e| format!("osascript CoreText font list failed: {e}"))?;
    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }
    let names: Vec<String> =
        serde_json::from_slice(&out.stdout).map_err(|e| format!("invalid font JSON: {e}"))?;
    let set: BTreeSet<String> = names
        .into_iter()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .collect();
    Ok(set.into_iter().collect())
}

const MAX_CLIPBOARD_IMAGE_BYTES: usize = 64 * 1024 * 1024;

/// Decode encoded PNG/JPEG/WebP image bytes and write RGBA pixels to system clipboard.
pub fn write_clipboard_image(bytes: &[u8]) -> Result<bool, String> {
    if bytes.is_empty() || bytes.len() > MAX_CLIPBOARD_IMAGE_BYTES {
        return Ok(false);
    }
    let Ok(img) = image::load_from_memory(bytes) else {
        return Ok(false);
    };
    let rgba = img.to_rgba8();
    let (width, height) = rgba.dimensions();
    if width == 0 || height == 0 {
        return Ok(false);
    }
    let mut clipboard = arboard::Clipboard::new().map_err(|e| format!("clipboard open failed: {e}"))?;
    clipboard
        .set_image(arboard::ImageData {
            width: width as usize,
            height: height as usize,
            bytes: std::borrow::Cow::Owned(rgba.into_raw()),
        })
        .map_err(|e| format!("clipboard write failed: {e}"))?;
    Ok(true)
}

/// Native modal 3-button dialog returning button index `0 | 1 | 2` (Escape/Close -> `2`).
pub fn ask_three_button_dialog(
    window: &tauri::WebviewWindow,
    title: &str,
    message: &str,
    detail: &str,
    buttons: [&str; 3],
) -> usize {
    #[cfg(target_os = "windows")]
    {
        return win32_task_dialog(window, title, message, detail, buttons);
    }
    #[cfg(target_os = "macos")]
    {
        let _ = window;
        return macos_three_button_dialog(title, message, detail, buttons);
    }
    #[cfg(all(not(target_os = "windows"), not(target_os = "macos")))]
    {
        let _ = (window, title, message, detail, buttons);
        2
    }
}

#[cfg(target_os = "windows")]
fn win32_task_dialog(
    window: &tauri::WebviewWindow,
    title: &str,
    message: &str,
    detail: &str,
    buttons: [&str; 3],
) -> usize {
    use windows::core::PCWSTR;
    use windows::Win32::Foundation::HWND;
    use windows::Win32::UI::Controls::{
        TaskDialogIndirect, TASKDIALOGCONFIG, TASKDIALOG_BUTTON, TDF_ALLOW_DIALOG_CANCELLATION,
    };

    let to_wide = |s: &str| -> Vec<u16> { s.encode_utf16().chain(std::iter::once(0)).collect() };
    let w_title = to_wide(title);
    let w_msg = to_wide(message);
    let w_detail = to_wide(detail);
    let w_b0 = to_wide(buttons[0]);
    let w_b1 = to_wide(buttons[1]);
    let w_b2 = to_wide(buttons[2]);

    let custom_buttons = [
        TASKDIALOG_BUTTON { nButtonID: 100, pszButtonText: PCWSTR(w_b0.as_ptr()) },
        TASKDIALOG_BUTTON { nButtonID: 101, pszButtonText: PCWSTR(w_b1.as_ptr()) },
        TASKDIALOG_BUTTON { nButtonID: 102, pszButtonText: PCWSTR(w_b2.as_ptr()) },
    ];

    let parent_hwnd = window
        .hwnd()
        .map(|h| HWND(h.0 as *mut core::ffi::c_void))
        .unwrap_or_default();

    let mut cfg = TASKDIALOGCONFIG::default();
    cfg.cbSize = std::mem::size_of::<TASKDIALOGCONFIG>() as u32;
    cfg.hwndParent = parent_hwnd;
    cfg.dwFlags = TDF_ALLOW_DIALOG_CANCELLATION;
    cfg.pszWindowTitle = PCWSTR(w_title.as_ptr());
    cfg.pszMainInstruction = PCWSTR(w_msg.as_ptr());
    cfg.pszContent = PCWSTR(w_detail.as_ptr());
    cfg.cButtons = custom_buttons.len() as u32;
    cfg.pButtons = custom_buttons.as_ptr();
    cfg.nDefaultButton = 100;

    let mut pressed = 102i32;
    let res = unsafe { TaskDialogIndirect(&cfg, Some(&mut pressed), None, None) };
    if res.is_err() {
        return 2;
    }
    match pressed {
        100 => 0,
        101 => 1,
        _ => 2,
    }
}

#[cfg(target_os = "macos")]
fn macos_three_button_dialog(
    title: &str,
    message: &str,
    detail: &str,
    buttons: [&str; 3],
) -> usize {
    let payload = serde_json::json!({
        "title": title,
        "message": message,
        "detail": detail,
        "buttons": buttons,
    });
    let script = r#"
      ObjC.import('Cocoa');
      const data = JSON.parse(ObjC.unwrap($.NSProcessInfo.processInfo.environment.objectForKey('VRCPA_DLG_JSON')));
      const alert = $.NSAlert.alloc.init;
      alert.messageText = data.message;
      alert.informativeText = data.detail;
      for (const b of data.buttons) alert.addButtonWithTitle(b);
      const r = alert.runModal;
      if (r === 1000) '0'; else if (r === 1001) '1'; else '2';
    "#;
    let Ok(out) = std::process::Command::new("osascript")
        .args(["-l", "JavaScript", "-e", script])
        .env("VRCPA_DLG_JSON", payload.to_string())
        .output()
    else {
        return 2;
    };
    match String::from_utf8_lossy(&out.stdout).trim() {
        "0" => 0,
        "1" => 1,
        _ => 2,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn collects_hardware_info_and_fonts_with_node_names() {
        let hw = collect_hardware_info();
        assert!(hw.cpu_cores >= 1);
        assert!(hw.total_memory_mb > 0);
        if cfg!(windows) {
            assert_eq!(hw.platform, "win32");
            assert_eq!(hw.arch, "x64");
            let fonts = list_system_fonts().unwrap();
            assert!(!fonts.is_empty(), "expected installed Windows fonts");
            assert!(fonts.iter().all(|f| !f.starts_with('@')));
        }
        assert_eq!(write_clipboard_image(b"").unwrap(), false);
        assert_eq!(write_clipboard_image(b"not-an-image").unwrap(), false);
    }
}
