use std::path::{Component, Path, PathBuf};

/// Normalize a path for boundary comparison (strips Windows verbatim `\\?\` prefix
/// and compares case-insensitively on Windows, matching `electron/path-boundary.cjs`).
fn normalize_for_compare(path: &Path) -> String {
    let raw = path.to_string_lossy();
    let stripped = if cfg!(windows) {
        raw.strip_prefix(r"\\?\UNC\")
            .map(|rest| format!(r"\\{rest}"))
            .or_else(|| raw.strip_prefix(r"\\?\").map(str::to_string))
            .unwrap_or_else(|| raw.into_owned())
            .to_lowercase()
    } else {
        raw.into_owned()
    };
    stripped.trim_end_matches(['/', '\\']).to_string()
}

/// Returns `true` if `target` is inside `root` (including `root` itself).
pub fn is_inside_dir(root: &Path, target: &Path) -> bool {
    let root_norm = normalize_for_compare(root);
    let target_norm = normalize_for_compare(target);
    if root_norm.is_empty() || target_norm.is_empty() {
        return false;
    }
    if target_norm == root_norm {
        return true;
    }
    if let Some(rest) = target_norm.strip_prefix(&root_norm) {
        return rest.starts_with(std::path::MAIN_SEPARATOR) || rest.starts_with('/');
    }
    false
}

/// Resolve `rel` strictly inside `root` / `root_real`.
/// Rejects traversal (`..`), absolute paths, null bytes, root-itself, and symlink escapes
/// (including dangling symlinks via `symlink_metadata`).
pub fn resolve_workspace_path(root: &Path, root_real: &Path, rel: &str) -> Option<PathBuf> {
    if rel.is_empty() || rel.contains('\0') {
        return None;
    }
    let rel_path = Path::new(rel);
    if rel_path.is_absolute() {
        return None;
    }
    let mut joined = root.to_path_buf();
    let mut has_normal = false;
    for comp in rel_path.components() {
        match comp {
            Component::Normal(seg) => {
                has_normal = true;
                joined.push(seg);
            }
            Component::CurDir => {}
            Component::ParentDir | Component::RootDir | Component::Prefix(_) => return None,
        }
    }
    if !has_normal || !is_inside_dir(root, &joined) {
        return None;
    }

    let real = match std::fs::symlink_metadata(&joined) {
        Ok(_) => std::fs::canonicalize(&joined).ok()?,
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => {
            let parent = joined.parent()?;
            let file_name = joined.file_name()?;
            std::fs::canonicalize(parent).ok()?.join(file_name)
        }
        Err(_) => return None,
    };

    if is_inside_dir(root_real, &real) && normalize_for_compare(root_real) != normalize_for_compare(&real) {
        Some(joined)
    } else {
        None
    }
}

/// Resolve `rel` against an ordered list of static distribution root directories,
/// rejecting traversal, null bytes, symlink escapes, and non-files (mirrors `electron/path-boundary.cjs`).
pub fn resolve_dist_file(roots: &[&Path], rel: &str) -> Option<PathBuf> {
    if rel.is_empty() || rel.contains('\0') {
        return None;
    }
    let rel_path = Path::new(rel);
    if rel_path.is_absolute() {
        return None;
    }
    let mut clean = PathBuf::new();
    let mut has_normal = false;
    for comp in rel_path.components() {
        match comp {
            Component::Normal(seg) => {
                has_normal = true;
                clean.push(seg);
            }
            Component::CurDir => {}
            Component::ParentDir | Component::RootDir | Component::Prefix(_) => return None,
        }
    }
    if !has_normal {
        return None;
    }
    for root in roots {
        let candidate = root.join(&clean);
        if !is_inside_dir(root, &candidate) {
            continue;
        }
        let Ok(root_real) = std::fs::canonicalize(root) else {
            continue;
        };
        let Ok(file_real) = std::fs::canonicalize(&candidate) else {
            continue;
        };
        if is_inside_dir(&root_real, &file_real) && file_real.is_file() {
            return Some(candidate);
        }
    }
    None
}

/// Sanitize a single filename or subfolder name for Windows/macOS safety
/// (matches `electron/main.cjs`'s `safeName`, including Windows reserved device names).
pub fn safe_name(name: &str, fallback: &str) -> String {
    let replaced: String = name
        .chars()
        .map(|c| {
            if matches!(c, '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*') || (c as u32) <= 0x1f {
                '_'
            } else {
                c
            }
        })
        .collect();
    let mut s: String = replaced
        .trim_end_matches(['.', ' '])
        .trim()
        .chars()
        .take(180)
        .collect();
    if s.is_empty() || s.chars().all(|c| c == '.') {
        return fallback.to_string();
    }
    if is_windows_reserved_device_name(&s) {
        s = format!("_{s}").chars().take(180).collect();
    }
    s
}

fn is_windows_reserved_device_name(name: &str) -> bool {
    let stem = name.split('.').next().unwrap_or("");
    let lower = stem.to_ascii_lowercase();
    if matches!(lower.as_str(), "con" | "prn" | "aux" | "nul") {
        return true;
    }
    if let Some(rest) = lower.strip_prefix("com").or_else(|| lower.strip_prefix("lpt")) {
        return rest.len() == 1 && matches!(rest.as_bytes()[0], b'1'..=b'9');
    }
    false
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn resolves_valid_nested_and_rejects_escapes() {
        let base = std::env::temp_dir().join(format!("vrcpa-boundary-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&base);
        let sub = base.join("album");
        fs::create_dir_all(&sub).unwrap();
        let img = sub.join("shot.png");
        fs::write(&img, b"png").unwrap();

        let root_real = fs::canonicalize(&base).unwrap();

        assert!(resolve_workspace_path(&base, &root_real, "album/shot.png").is_some());
        assert!(resolve_workspace_path(&base, &root_real, "album/new-sidecar.vrcpa").is_some());
        assert!(resolve_workspace_path(&base, &root_real, "").is_none());
        assert!(resolve_workspace_path(&base, &root_real, ".").is_none());
        assert!(resolve_workspace_path(&base, &root_real, "../escape.png").is_none());
        assert!(resolve_workspace_path(&base, &root_real, "album/../../escape.png").is_none());
        assert!(resolve_workspace_path(&base, &root_real, "album/a\0b.png").is_none());
        assert!(resolve_workspace_path(&base, &root_real, "/etc/passwd").is_none());

        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn safe_name_guards_illegal_chars_and_windows_device_names() {
        assert_eq!(safe_name("photo:01/2*.png  ..", "export.png"), "photo_01_2_.png");
        assert_eq!(safe_name("...", "Export"), "Export");
        assert_eq!(safe_name("   ", "Export"), "Export");
        assert_eq!(safe_name("CON", "Export"), "_CON");
        assert_eq!(safe_name("nul.png", "export.png"), "_nul.png");
        assert_eq!(safe_name("COM9.jpg", "export.jpg"), "_COM9.jpg");
        assert_eq!(safe_name("LPT1", "Export"), "_LPT1");
        assert_eq!(safe_name("COM0", "Export"), "COM0");
        assert_eq!(safe_name(&"a".repeat(220), "Export").len(), 180);
    }

    #[test]
    fn resolve_dist_file_falls_back_across_roots_and_blocks_escapes() {
        let base = std::env::temp_dir().join(format!("vrcpa-dist-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&base);
        let r1 = base.join("dist-unpacked");
        let r2 = base.join("dist");
        fs::create_dir_all(r1.join("models")).unwrap();
        fs::create_dir_all(r2.join("assets")).unwrap();
        fs::write(r1.join("models/a.task"), b"bin").unwrap();
        fs::write(r2.join("assets/app.js"), b"js").unwrap();
        fs::write(base.join("secret.txt"), b"no").unwrap();

        let roots = [r1.as_path(), r2.as_path()];
        assert_eq!(
            resolve_dist_file(&roots, "models/a.task"),
            Some(r1.join("models/a.task"))
        );
        assert_eq!(
            resolve_dist_file(&roots, "assets/app.js"),
            Some(r2.join("assets/app.js"))
        );
        assert!(resolve_dist_file(&roots, "models").is_none());
        assert!(resolve_dist_file(&roots, "../secret.txt").is_none());
        assert!(resolve_dist_file(&roots, "assets/missing.js").is_none());
        assert!(resolve_dist_file(&roots, "assets/\0bad.js").is_none());

        let _ = fs::remove_dir_all(&base);
    }
}
