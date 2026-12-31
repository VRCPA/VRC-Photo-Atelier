use serde::Deserialize;
use std::collections::HashMap;
use std::sync::OnceLock;

#[derive(Deserialize)]
struct LocaleFile {
    electron: HashMap<String, String>,
}

fn tables() -> &'static HashMap<&'static str, HashMap<String, String>> {
    static CELL: OnceLock<HashMap<&'static str, HashMap<String, String>>> = OnceLock::new();
    CELL.get_or_init(|| {
        let mut map = HashMap::new();
        for (code, raw) in [
            ("en", include_str!("../../locales/en.json")),
            ("zh", include_str!("../../locales/zh.json")),
            ("zh-Hant", include_str!("../../locales/zh-Hant.json")),
            ("ja", include_str!("../../locales/ja.json")),
        ] {
            let parsed: LocaleFile = serde_json::from_str(raw)
                .unwrap_or_else(|e| panic!("invalid locales/{code}.json: {e}"));
            map.insert(code, parsed.electron);
        }
        map
    })
}

/// Translate native dialog / main-process string matching `electron/main.cjs`'s `tr(key, vars)`.
pub fn tr(lang: Option<&str>, key: &str, vars: &[(&str, &str)]) -> String {
    let all = tables();
    let table = lang
        .and_then(|code| all.get(code))
        .or_else(|| all.get("en"))
        .expect("en locale missing");
    let mut text = table
        .get(key)
        .or_else(|| all.get("en").and_then(|en| en.get(key)))
        .cloned()
        .unwrap_or_else(|| key.to_string());
    for (k, v) in vars {
        let token = format!("{{{k}}}");
        text = text.replace(&token, v);
    }
    text
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn translates_with_fallback_and_interpolation() {
        let zh = tr(Some("zh"), "unsaved", &[("n", "3")]);
        assert!(zh.contains('3'));
        let en = tr(Some("unknown-lang"), "save", &[]);
        assert!(!en.is_empty() && en != "save");
        assert_eq!(tr(Some("en"), "__missing_key__", &[]), "__missing_key__");
    }
}
