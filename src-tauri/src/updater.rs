use crate::brand::RepositoryMeta;
use serde::{Deserialize, Serialize};
use std::cmp::Ordering;
use std::time::Duration;
use url::Url;

const REQUEST_TIMEOUT: Duration = Duration::from_secs(10);

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Semver {
    pub major: u64,
    pub minor: u64,
    pub patch: u64,
    pub prerelease: Vec<String>,
}

pub fn parse_semver(raw: &str) -> Option<Semver> {
    let trimmed = raw.trim();
    let stripped = trimmed.strip_prefix('v').or_else(|| trimmed.strip_prefix('V')).unwrap_or(trimmed);
    // Strip build metadata (+...)
    let main_and_pre = stripped.split('+').next()?;
    let (core, pre) = match main_and_pre.split_once('-') {
        Some((c, p)) => (c, Some(p)),
        None => (main_and_pre, None),
    };
    let mut nums = core.split('.');
    let major = nums.next()?.parse::<u64>().ok()?;
    let minor = nums.next()?.parse::<u64>().ok()?;
    let patch = nums.next()?.parse::<u64>().ok()?;
    if nums.next().is_some() {
        return None;
    }
    let prerelease = match pre {
        Some(p) => {
            if p.is_empty()
                || !p
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b == b'.' || b == b'-')
            {
                return None;
            }
            p.split('.').map(str::to_string).collect()
        }
        None => Vec::new(),
    };
    Some(Semver {
        major,
        minor,
        patch,
        prerelease,
    })
}

pub fn compare_semver(a: &str, b: &str) -> Option<Ordering> {
    let pa = parse_semver(a)?;
    let pb = parse_semver(b)?;
    let core = (pa.major, pa.minor, pa.patch).cmp(&(pb.major, pb.minor, pb.patch));
    if core != Ordering::Equal {
        return Some(core);
    }
    match (pa.prerelease.is_empty(), pb.prerelease.is_empty()) {
        (true, true) => return Some(Ordering::Equal),
        (true, false) => return Some(Ordering::Greater),
        (false, true) => return Some(Ordering::Less),
        (false, false) => {}
    }
    let max_len = pa.prerelease.len().max(pb.prerelease.len());
    for i in 0..max_len {
        let Some(sa) = pa.prerelease.get(i) else {
            return Some(Ordering::Less);
        };
        let Some(sb) = pb.prerelease.get(i) else {
            return Some(Ordering::Greater);
        };
        if sa == sb {
            continue;
        }
        let na = sa.parse::<u64>().ok();
        let nb = sb.parse::<u64>().ok();
        return Some(match (na, nb) {
            (Some(x), Some(y)) => x.cmp(&y),
            (Some(_), None) => Ordering::Less,
            (None, Some(_)) => Ordering::Greater,
            (None, None) => sa.cmp(sb),
        });
    }
    Some(Ordering::Equal)
}

pub fn safe_release_url(candidate: Option<&str>, repo_url: &str, fallback: &str) -> String {
    let Some(cand) = candidate else {
        return fallback.to_string();
    };
    let (Ok(parsed), Ok(repo)) = (Url::parse(cand), Url::parse(repo_url)) else {
        return fallback.to_string();
    };
    let prefix = format!("{}/", repo.path().trim_end_matches('/'));
    if parsed.scheme() == "https"
        && parsed.origin() == repo.origin()
        && parsed.path().starts_with(&prefix)
    {
        parsed.into()
    } else {
        fallback.to_string()
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(tag = "status")]
pub enum UpdateCheckResult {
    #[serde(rename = "private-repo", rename_all = "camelCase")]
    PrivateRepo {
        current_version: String,
        releases_url: String,
    },
    #[serde(rename = "no-release", rename_all = "camelCase")]
    NoRelease {
        current_version: String,
        releases_url: String,
    },
    #[serde(rename = "rate-limited", rename_all = "camelCase")]
    RateLimited {
        current_version: String,
        releases_url: String,
    },
    #[serde(rename = "up-to-date", rename_all = "camelCase")]
    UpToDate {
        current_version: String,
        latest_version: String,
        release_url: String,
        published_at: Option<String>,
    },
    #[serde(rename = "update-available", rename_all = "camelCase")]
    UpdateAvailable {
        current_version: String,
        latest_version: String,
        release_url: String,
        published_at: Option<String>,
        release_name: String,
    },
    #[serde(rename = "error", rename_all = "camelCase")]
    Error {
        current_version: String,
        releases_url: String,
        message: String,
    },
}

#[derive(Deserialize)]
struct GitHubRelease {
    tag_name: Option<String>,
    html_url: Option<String>,
    published_at: Option<String>,
    name: Option<String>,
}

pub async fn check_updates(
    client: &reqwest::Client,
    current_version: &str,
    repo: &RepositoryMeta,
    endpoint_override: Option<&str>,
) -> UpdateCheckResult {
    let releases_url = repo.releases_url.clone();
    if repo.visibility != "public" {
        return UpdateCheckResult::PrivateRepo {
            current_version: current_version.to_string(),
            releases_url,
        };
    }

    let endpoint = endpoint_override.map(str::to_string).unwrap_or_else(|| {
        format!(
            "https://api.github.com/repos/{}/{}/releases/latest",
            repo.owner, repo.name
        )
    });

    let response = match client
        .get(&endpoint)
        .timeout(REQUEST_TIMEOUT)
        .header("Accept", "application/vnd.github+json")
        .header("User-Agent", format!("{}/{current_version}", repo.name))
        .header("X-GitHub-Api-Version", "2022-11-28")
        .send()
        .await
    {
        Ok(res) => res,
        Err(err) => {
            return UpdateCheckResult::Error {
                current_version: current_version.to_string(),
                releases_url,
                message: err.to_string().chars().take(200).collect(),
            };
        }
    };

    let status = response.status().as_u16();
    if status == 404 {
        return UpdateCheckResult::NoRelease {
            current_version: current_version.to_string(),
            releases_url,
        };
    }
    if status == 403 || status == 429 {
        return UpdateCheckResult::RateLimited {
            current_version: current_version.to_string(),
            releases_url,
        };
    }
    if !(200..300).contains(&status) {
        return UpdateCheckResult::Error {
            current_version: current_version.to_string(),
            releases_url,
            message: format!("HTTP {status}"),
        };
    }

    let payload: GitHubRelease = match response.json().await {
        Ok(p) => p,
        Err(err) => {
            return UpdateCheckResult::Error {
                current_version: current_version.to_string(),
                releases_url,
                message: err.to_string().chars().take(200).collect(),
            };
        }
    };

    let raw_tag = payload.tag_name.as_deref().unwrap_or("").trim();
    let latest_version = raw_tag
        .strip_prefix('v')
        .or_else(|| raw_tag.strip_prefix('V'))
        .unwrap_or(raw_tag);

    let Some(cmp) = compare_semver(latest_version, current_version) else {
        return UpdateCheckResult::Error {
            current_version: current_version.to_string(),
            releases_url,
            message: "Invalid release version".into(),
        };
    };

    let release_url = safe_release_url(payload.html_url.as_deref(), &repo.url, &releases_url);
    let published_at = payload.published_at;
    let release_name = payload
        .name
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(raw_tag)
        .to_string();

    if cmp == Ordering::Greater {
        UpdateCheckResult::UpdateAvailable {
            current_version: current_version.to_string(),
            latest_version: latest_version.to_string(),
            release_url,
            published_at,
            release_name,
        }
    } else {
        UpdateCheckResult::UpToDate {
            current_version: current_version.to_string(),
            latest_version: latest_version.to_string(),
            release_url,
            published_at,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn semver_comparison_handles_prereleases_and_invalid_strings() {
        assert_eq!(compare_semver("1.0.5", "1.0.4"), Some(Ordering::Greater));
        assert_eq!(compare_semver("v1.0.4", "1.0.4"), Some(Ordering::Equal));
        assert_eq!(compare_semver("1.0.4", "1.0.4-rc.1"), Some(Ordering::Greater));
        assert_eq!(compare_semver("1.0.4-alpha.2", "1.0.4-alpha.10"), Some(Ordering::Less));
        assert_eq!(compare_semver("1.0.4-1", "1.0.4-alpha"), Some(Ordering::Less));
        assert_eq!(compare_semver("not-a-ver", "1.0.4"), None);
    }

    #[test]
    fn safe_release_url_blocks_open_redirects() {
        let repo = "https://github.com/VRCPA/VRC-Photo-Atelier";
        let fallback = "https://github.com/VRCPA/VRC-Photo-Atelier/releases";
        assert_eq!(
            safe_release_url(Some("https://github.com/VRCPA/VRC-Photo-Atelier/releases/tag/v1.1.0"), repo, fallback),
            "https://github.com/VRCPA/VRC-Photo-Atelier/releases/tag/v1.1.0"
        );
        assert_eq!(
            safe_release_url(Some("https://evil.example/VRCPA/VRC-Photo-Atelier/releases"), repo, fallback),
            fallback
        );
        assert_eq!(
            safe_release_url(Some("http://github.com/VRCPA/VRC-Photo-Atelier/releases/tag/v1.1.0"), repo, fallback),
            fallback
        );
        assert_eq!(
            safe_release_url(Some("https://github.com/Other/Repo/releases"), repo, fallback),
            fallback
        );
    }

    #[tokio::test]
    async fn private_repo_short_circuits_without_network() {
        let client = reqwest::Client::new();
        let repo = RepositoryMeta {
            owner: "VRCPA".into(),
            name: "VRC-Photo-Atelier".into(),
            url: "https://github.com/VRCPA/VRC-Photo-Atelier".into(),
            releases_url: "https://github.com/VRCPA/VRC-Photo-Atelier/releases".into(),
            visibility: "private".into(),
        };
        let res = check_updates(&client, "1.0.4", &repo, None).await;
        assert!(matches!(res, UpdateCheckResult::PrivateRepo { .. }));
    }

    #[tokio::test]
    async fn handles_public_release_responses_and_status_codes() {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        use tokio::net::TcpListener;

        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let server = tokio::spawn(async move {
            for (status, body) in [
                (
                    "200 OK",
                    r#"{"tag_name":"v1.1.0","name":"Release 1.1.0","html_url":"https://github.com/VRCPA/VRC-Photo-Atelier/releases/tag/v1.1.0","published_at":"2026-06-01T00:00:00Z"}"#,
                ),
                (
                    "200 OK",
                    r#"{"tag_name":"v1.0.4","html_url":"https://evil.example/hijack","published_at":null}"#,
                ),
                ("404 Not Found", r#"{"message":"Not Found"}"#),
                ("429 Too Many Requests", r#"{"message":"rate limit"}"#),
            ] {
                let (mut sock, _) = listener.accept().await.unwrap();
                let mut buf = vec![0u8; 4096];
                let _ = sock.read(&mut buf).await;
                let resp = format!(
                    "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                    body.len()
                );
                let _ = sock.write_all(resp.as_bytes()).await;
            }
        });

        let client = reqwest::Client::new();
        let repo = RepositoryMeta {
            owner: "VRCPA".into(),
            name: "VRC-Photo-Atelier".into(),
            url: "https://github.com/VRCPA/VRC-Photo-Atelier".into(),
            releases_url: "https://github.com/VRCPA/VRC-Photo-Atelier/releases".into(),
            visibility: "public".into(),
        };
        let ep = format!("http://{addr}/releases/latest");

        let avail = check_updates(&client, "1.0.4", &repo, Some(&ep)).await;
        assert_eq!(
            avail,
            UpdateCheckResult::UpdateAvailable {
                current_version: "1.0.4".into(),
                latest_version: "1.1.0".into(),
                release_url: "https://github.com/VRCPA/VRC-Photo-Atelier/releases/tag/v1.1.0".into(),
                published_at: Some("2026-06-01T00:00:00Z".into()),
                release_name: "Release 1.1.0".into(),
            }
        );

        let same = check_updates(&client, "1.0.4", &repo, Some(&ep)).await;
        assert_eq!(
            same,
            UpdateCheckResult::UpToDate {
                current_version: "1.0.4".into(),
                latest_version: "1.0.4".into(),
                release_url: repo.releases_url.clone(),
                published_at: None,
            }
        );

        assert!(matches!(
            check_updates(&client, "1.0.4", &repo, Some(&ep)).await,
            UpdateCheckResult::NoRelease { .. }
        ));
        assert!(matches!(
            check_updates(&client, "1.0.4", &repo, Some(&ep)).await,
            UpdateCheckResult::RateLimited { .. }
        ));

        server.await.unwrap();
    }
}
