use crate::gallery::thumbnails::ThumbnailService;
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

    let (kind, encoded_rel) =
        if host.eq_ignore_ascii_case("ws") || host.eq_ignore_ascii_case("thumb") {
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

#[derive(Debug, Default, PartialEq)]
pub struct ThumbQuery {
    pub size: u32,
    pub version: Option<f64>,
    pub file_size: Option<u64>,
}

pub fn parse_thumb_query(query: Option<&str>) -> ThumbQuery {
    let mut size = 360u32;
    let mut version = None;
    let mut file_size = None;
    if let Some(q) = query {
        for pair in q.split('&') {
            let Some((k, v)) = pair.split_once('=') else {
                continue;
            };
            match k {
                "s" => {
                    if let Ok(parsed) = v.parse::<u32>() {
                        if parsed > 0 {
                            size = parsed;
                        }
                    }
                }
                "v" => {
                    if let Ok(parsed) = v.parse::<f64>() {
                        if parsed.is_finite() {
                            version = Some(parsed);
                        }
                    }
                }
                "fs" => {
                    if let Ok(parsed) = v.parse::<u64>() {
                        file_size = Some(parsed);
                    }
                }
                _ => {}
            }
        }
    }
    ThumbQuery {
        size: size.clamp(64, 1024),
        version,
        file_size,
    }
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

pub async fn handle_vrcpa_request(
    uri: &tauri::http::Uri,
    workspace: Option<(&Path, &Path)>,
    thumbnails: &ThumbnailService,
) -> Response<Vec<u8>> {
    let Some((root, root_real)) = workspace else {
        return build_response(StatusCode::NOT_FOUND, "text/plain", b"No workspace".to_vec());
    };
    let Some((kind, rel)) = parse_vrcpa_uri(uri) else {
        return build_response(StatusCode::NOT_FOUND, "text/plain", b"Not Found".to_vec());
    };
    let Some(abs) = resolve_workspace_path(root, root_real, &rel) else {
        return build_response(StatusCode::NOT_FOUND, "text/plain", b"Not Found".to_vec());
    };

    if kind == "thumb" {
        let q = parse_thumb_query(uri.query());
        return match thumbnails
            .get(abs, rel, q.size, q.version, q.file_size)
            .await
        {
            Ok(jpeg) => build_response(StatusCode::OK, "image/jpeg", jpeg),
            Err(err) => {
                let status = if err.contains("cancelled") {
                    StatusCode::from_u16(499).unwrap_or(StatusCode::REQUEST_TIMEOUT)
                } else if err.contains("not found") || err.contains("cannot find") {
                    StatusCode::NOT_FOUND
                } else {
                    StatusCode::INTERNAL_SERVER_ERROR
                };
                build_response(status, "text/plain", err.into_bytes())
            }
        };
    }

    let abs_for_read = abs.clone();
    match tokio::task::spawn_blocking(move || std::fs::read(&abs_for_read)).await {
        Ok(Ok(bytes)) => build_response(StatusCode::OK, mime_for(&abs), bytes),
        Ok(Err(err)) if err.kind() == std::io::ErrorKind::NotFound => {
            build_response(StatusCode::NOT_FOUND, "text/plain", b"Not Found".to_vec())
        }
        Ok(Err(err)) => build_response(
            StatusCode::INTERNAL_SERVER_ERROR,
            "text/plain",
            err.to_string().into_bytes(),
        ),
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
    fn parses_windows_macos_and_classic_vrcpa_uris_and_thumb_query() {
        let win: tauri::http::Uri =
            "http://vrcpa.localhost/ws/sub/%E6%B5%8B%E8%AF%95%201.png?v=123"
                .parse()
                .unwrap();
        assert_eq!(
            parse_vrcpa_uri(&win),
            Some(("ws".into(), "sub/测试 1.png".into()))
        );

        let mac: tauri::http::Uri = "vrcpa://localhost/thumb/a/b.jpg?s=480&v=1700000.5&fs=9876"
            .parse()
            .unwrap();
        assert_eq!(
            parse_vrcpa_uri(&mac),
            Some(("thumb".into(), "a/b.jpg".into()))
        );
        assert_eq!(
            parse_thumb_query(mac.query()),
            ThumbQuery {
                size: 480,
                version: Some(1700000.5),
                file_size: Some(9876),
            }
        );

        let classic: tauri::http::Uri = "vrcpa://ws/photo.png?v=1".parse().unwrap();
        assert_eq!(
            parse_vrcpa_uri(&classic),
            Some(("ws".into(), "photo.png".into()))
        );

        let traversal: tauri::http::Uri = "http://vrcpa.localhost/ws/%2e%2e/secret.png"
            .parse()
            .unwrap();
        assert_eq!(parse_vrcpa_uri(&traversal), None);

        let slash_bypass: tauri::http::Uri =
            "http://vrcpa.localhost/ws/a%2Fb.png".parse().unwrap();
        assert_eq!(parse_vrcpa_uri(&slash_bypass), None);

        // Clamp bounds on thumb size
        assert_eq!(parse_thumb_query(Some("s=10")).size, 64);
        assert_eq!(parse_thumb_query(Some("s=9999")).size, 1024);
    }

    #[tokio::test]
    async fn serves_real_resized_jpeg_from_thumb_protocol_with_cors_headers() {
        use crate::gallery::canonical_clean;
        use crate::gallery::thumb_disk_cache::ThumbDiskCache;
        use image::{ImageBuffer, Rgb};
        use std::sync::Arc;
        use uuid::Uuid;

        let dir = std::env::temp_dir().join(format!("vrcpa-proto-thumb-{}", Uuid::new_v4()));
        let ws = dir.join("ws");
        std::fs::create_dir_all(&ws).unwrap();
        let photo = ws.join("sample.png");
        let img: ImageBuffer<Rgb<u8>, Vec<u8>> = ImageBuffer::from_pixel(640, 320, Rgb([20, 80, 160]));
        img.save(&photo).unwrap();

        let real = canonical_clean(&ws).unwrap();
        let thumbs = ThumbnailService::with_disk(Arc::new(ThumbDiskCache::with_options(
            dir.join("thumb-cache").join("v1"),
            4 * 1024 * 1024,
        )));

        let uri: tauri::http::Uri = "http://vrcpa.localhost/thumb/sample.png?s=160".parse().unwrap();
        let resp = handle_vrcpa_request(&uri, Some((ws.as_path(), real.as_path())), &thumbs).await;
        assert_eq!(resp.status(), StatusCode::OK);
        assert_eq!(resp.headers().get(header::CONTENT_TYPE).unwrap(), "image/jpeg");
        assert_eq!(resp.headers().get(header::ACCESS_CONTROL_ALLOW_ORIGIN).unwrap(), "*");
        assert_eq!(resp.headers().get("Cross-Origin-Resource-Policy").unwrap(), "cross-origin");
        let body = resp.body();
        assert_eq!(&body[0..2], &[0xff, 0xd8]);
        let decoded = image::load_from_memory(body).unwrap();
        assert_eq!(decoded.width(), 160);
        assert_eq!(decoded.height(), 80);

        let _ = std::fs::remove_dir_all(&dir);
    }
}
