use crate::path_boundary::resolve_workspace_path;
use percent_encoding::percent_decode_str;
use std::path::Path;
use tauri::http::{header, Response, StatusCode};

fn mime_for(path: &Path) -> &'static str {
    match path
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .as_deref()
    {
        Some("png") => "image/png",
        Some("jpg") | Some("jpeg") => "image/jpeg",
        Some("webp") => "image/webp",
        Some("avif") => "image/avif",
        Some("bmp") => "image/bmp",
        Some("gif") => "image/gif",
        Some("svg") => "image/svg+xml",
        Some("json") => "application/json",
        _ => "application/octet-stream",
    }
}

/// Extract `(kind, rel)` from incoming Tauri custom-protocol URLs across platforms:
/// - Windows WebView2: `http://vrcpa.localhost/ws/<rel>` or `/thumb/<rel>`
/// - macOS WKWebView:  `vrcpa://localhost/ws/<rel>` or `vrcpa://ws/<rel>`
pub fn parse_vrcpa_uri(uri: &tauri::http::Uri) -> Option<(String, String)> {
    let host = uri.host().unwrap_or_default();
    let raw_path = uri.path().trim_start_matches('/');

    let (kind, encoded_rel) = if host.eq_ignore_ascii_case("ws") || host.eq_ignore_ascii_case("thumb") {
        (host.to_ascii_lowercase(), raw_path)
    } else {
        let mut parts = raw_path.splitn(2, '/');
        let first = parts.next()?.to_ascii_lowercase();
        let rest = parts.next()?;
        if first != "ws" && first != "thumb" {
            return None;
        }
        (first, rest)
    };

    if encoded_rel.is_empty() {
        return None;
    }

    let mut decoded_segments = Vec::new();
    for seg in encoded_rel.split('/') {
        let decoded = percent_decode_str(seg).decode_utf8().ok()?;
        if decoded.is_empty()
            || decoded == "."
            || decoded == ".."
            || decoded.contains('/')
            || decoded.contains('\\')
            || decoded.contains('\0')
        {
            return None;
        }
        decoded_segments.push(decoded.into_owned());
    }

    Some((kind, decoded_segments.join("/")))
}

fn build_response(status: StatusCode, content_type: &str, body: Vec<u8>) -> Response<Vec<u8>> {
    Response::builder()
        .status(status)
        .header(header::CONTENT_TYPE, content_type)
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
        .header("Cross-Origin-Resource-Policy", "cross-origin")
        .header(header::CACHE_CONTROL, "no-cache")
        .body(body)
        .unwrap_or_else(|_| Response::new(Vec::new()))
}

pub fn handle_vrcpa_request(
    uri: &tauri::http::Uri,
    workspace: Option<(&Path, &Path)>,
) -> Response<Vec<u8>> {
    let Some((root, root_real)) = workspace else {
        return build_response(StatusCode::NOT_FOUND, "text/plain", b"No workspace".to_vec());
    };
    let Some((_kind, rel)) = parse_vrcpa_uri(uri) else {
        return build_response(StatusCode::NOT_FOUND, "text/plain", b"Not Found".to_vec());
    };
    let Some(abs) = resolve_workspace_path(root, root_real, &rel) else {
        return build_response(StatusCode::NOT_FOUND, "text/plain", b"Not Found".to_vec());
    };

    match std::fs::read(&abs) {
        Ok(bytes) => build_response(StatusCode::OK, mime_for(&abs), bytes),
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => {
            build_response(StatusCode::NOT_FOUND, "text/plain", b"Not Found".to_vec())
        }
        Err(err) => build_response(
            StatusCode::INTERNAL_SERVER_ERROR,
            "text/plain",
            err.to_string().into_bytes(),
        ),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_windows_macos_and_classic_vrcpa_uris() {
        let win: tauri::http::Uri = "http://vrcpa.localhost/ws/sub/%E6%B5%8B%E8%AF%95%201.png?v=123".parse().unwrap();
        assert_eq!(parse_vrcpa_uri(&win), Some(("ws".into(), "sub/测试 1.png".into())));

        let mac: tauri::http::Uri = "vrcpa://localhost/thumb/a/b.jpg?s=360".parse().unwrap();
        assert_eq!(parse_vrcpa_uri(&mac), Some(("thumb".into(), "a/b.jpg".into())));

        let classic: tauri::http::Uri = "vrcpa://ws/photo.png?v=1".parse().unwrap();
        assert_eq!(parse_vrcpa_uri(&classic), Some(("ws".into(), "photo.png".into())));

        let traversal: tauri::http::Uri = "http://vrcpa.localhost/ws/%2e%2e/secret.png".parse().unwrap();
        assert_eq!(parse_vrcpa_uri(&traversal), None);

        let slash_bypass: tauri::http::Uri = "http://vrcpa.localhost/ws/a%2Fb.png".parse().unwrap();
        assert_eq!(parse_vrcpa_uri(&slash_bypass), None);
    }
}
