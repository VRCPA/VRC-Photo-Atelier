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
}
