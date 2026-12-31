use serde::Deserialize;
use std::sync::OnceLock;

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BrandMeta {
    pub name: String,
    pub short_name: String,
    pub slug: String,
    pub sidecar_ext: String,
    pub comic_ext: String,
    pub comic_format: String,
    pub scheme: String,
    pub mcp_server_id: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RepositoryMeta {
    pub owner: String,
    pub name: String,
    pub url: String,
    pub releases_url: String,
    pub visibility: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AboutMeta {
    pub repository: RepositoryMeta,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct McpProtocolMeta {
    pub terms_version: u32,
    pub default_port: u16,
    #[serde(default)]
    pub livecam_default_off: Vec<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LocaleEntry {
    pub code: String,
    pub native: String,
    pub english: String,
    pub tag: String,
    pub shadowban_language: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LocaleMeta {
    pub default_locale: String,
    pub locales: Vec<LocaleEntry>,
}

pub fn brand() -> &'static BrandMeta {
    static CELL: OnceLock<BrandMeta> = OnceLock::new();
    CELL.get_or_init(|| {
        serde_json::from_str(include_str!("../../electron/brand.json"))
            .expect("invalid electron/brand.json")
    })
}

pub fn about_meta() -> &'static AboutMeta {
    static CELL: OnceLock<AboutMeta> = OnceLock::new();
    CELL.get_or_init(|| {
        serde_json::from_str(include_str!("../../electron/about-meta.json"))
            .expect("invalid electron/about-meta.json")
    })
}

pub fn mcp_protocol() -> &'static McpProtocolMeta {
    static CELL: OnceLock<McpProtocolMeta> = OnceLock::new();
    CELL.get_or_init(|| {
        serde_json::from_str(include_str!("../../electron/mcp-protocol.json"))
            .expect("invalid electron/mcp-protocol.json")
    })
}

pub fn locale_meta() -> &'static LocaleMeta {
    static CELL: OnceLock<LocaleMeta> = OnceLock::new();
    CELL.get_or_init(|| {
        serde_json::from_str(include_str!("../../locales/meta.json"))
            .expect("invalid locales/meta.json")
    })
}

pub fn app_version() -> &'static str {
    env!("CARGO_PKG_VERSION")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn loads_shared_json_single_sources_of_truth() {
        assert_eq!(brand().short_name, "VRCPA");
        assert_eq!(brand().sidecar_ext, ".vrcpa");
        assert_eq!(brand().comic_ext, ".vrcpacomic");
        assert_eq!(mcp_protocol().default_port, 39517);
        assert!(mcp_protocol().terms_version >= 2);
        assert_eq!(about_meta().repository.owner, "VRCPA");
        assert!(locale_meta().locales.iter().any(|l| l.code == "zh"));
    }
}
