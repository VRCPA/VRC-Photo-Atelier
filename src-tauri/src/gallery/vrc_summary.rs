use crate::gallery::VrcMeta;
use regex::Regex;
use serde_json::Value;
use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};

const NS_VRC: &str = "http://ns.vrchat.com/vrc/1.0/";
const NS_XMP: &str = "http://ns.adobe.com/xap/1.0/";

fn file_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r"^VRChat_(\d{4})-(\d{2})-(\d{2})_(\d{2})-(\d{2})-(\d{2})(?:\.(\d{1,3}))?")
            .unwrap()
    })
}

fn entity_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"&(#x[0-9a-fA-F]+|#[0-9]+|amp|lt|gt|quot|apos);").unwrap())
}

fn cdata_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"(?s)<!\[CDATA\[(.*?)\]\]>").unwrap())
}

fn tag_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"<[^>]*>").unwrap())
}

fn vrcx_app_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"(?i)^VRCX(?:$|[-_\s/])").unwrap())
}

fn region_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"~region\(([a-z]+)\)").unwrap())
}

fn decode_xml_entities(value: &str) -> String {
    entity_re()
        .replace_all(value, |caps: &regex::Captures<'_>| {
            let full = caps.get(0).map(|m| m.as_str()).unwrap_or("");
            let ent = caps.get(1).map(|m| m.as_str()).unwrap_or("");
            match ent {
                "amp" => "&".into(),
                "lt" => "<".into(),
                "gt" => ">".into(),
                "quot" => "\"".into(),
                "apos" => "'".into(),
                _ => {
                    let parsed = if let Some(hex) = ent.strip_prefix("#x") {
                        u32::from_str_radix(hex, 16).ok()
                    } else if let Some(dec) = ent.strip_prefix('#') {
                        dec.parse::<u32>().ok()
                    } else {
                        None
                    };
                    match parsed.and_then(char::from_u32) {
                        Some(ch) => ch.to_string(),
                        None => full.to_string(),
                    }
                }
            }
        })
        .into_owned()
}

fn find_prefix(xml: &str, namespace: &str) -> Option<String> {
    let pat = format!(
        r#"xmlns(?::([A-Za-z_][\w.-]*))?\s*=\s*(?:"{ns}"|'{ns}')"#,
        ns = regex::escape(namespace)
    );
    let re = Regex::new(&pat).ok()?;
    let caps = re.captures(xml)?;
    Some(caps.get(1).map(|m| m.as_str()).unwrap_or("").to_string())
}

fn text_content(s: &str) -> String {
    let no_cdata = cdata_re().replace_all(s, "$1");
    tag_re().replace_all(&no_cdata, "").into_owned()
}

fn read_value(xml: &str, prefix: &str, local: &str) -> Option<String> {
    static ELEMENT_CACHE: OnceLock<Mutex<HashMap<String, Regex>>> = OnceLock::new();
    static ATTR_CACHE: OnceLock<Mutex<HashMap<String, Regex>>> = OnceLock::new();

    let tag = if prefix.is_empty() {
        regex::escape(local)
    } else {
        format!("{}:{}", regex::escape(prefix), regex::escape(local))
    };

    let elem_re = {
        let mut map = ELEMENT_CACHE
            .get_or_init(|| Mutex::new(HashMap::new()))
            .lock()
            .unwrap_or_else(|e| e.into_inner());
        map.entry(tag.clone())
            .or_insert_with(|| {
                Regex::new(&format!(r"(?s)<{tag}(?:\s[^>]*)?>(.*?)</{tag}\s*>")).unwrap()
            })
            .clone()
    };

    if let Some(caps) = elem_re.captures(xml) {
        let raw = caps.get(1).map(|m| m.as_str()).unwrap_or("");
        let decoded = decode_xml_entities(&text_content(raw));
        let trimmed = decoded.trim();
        return if trimmed.is_empty() {
            None
        } else {
            Some(trimmed.to_string())
        };
    }

    if prefix.is_empty() {
        return None;
    }

    let attr_re = {
        let mut map = ATTR_CACHE
            .get_or_init(|| Mutex::new(HashMap::new()))
            .lock()
            .unwrap_or_else(|e| e.into_inner());
        map.entry(tag.clone())
            .or_insert_with(|| {
                Regex::new(&format!(r#"(?:\s|^){tag}\s*=\s*(?:"([^"]*)"|'([^']*)')"#)).unwrap()
            })
            .clone()
    };

    let caps = attr_re.captures(xml)?;
    let raw = caps.get(1).or_else(|| caps.get(2))?.as_str();
    let decoded = decode_xml_entities(raw);
    let trimmed = decoded.trim();
    if trimmed.is_empty() {
        None
    } else {
        Some(trimmed.to_string())
    }
}

fn parse_xmp(xml: &str, out: &mut VrcMeta) {
    let xmp_prefix = find_prefix(xml, NS_XMP);
    let vrc_prefix = find_prefix(xml, NS_VRC);
    let xmp = |local: &str| xmp_prefix.as_deref().and_then(|p| read_value(xml, p, local));
    let vrc = |local: &str| vrc_prefix.as_deref().and_then(|p| read_value(xml, p, local));

    let world_id = vrc("WorldID");
    let author_id = vrc("AuthorID");
    if xmp("CreatorTool").as_deref() != Some("VRChat") && world_id.is_none() && author_id.is_none() {
        return;
    }
    if out.author.is_none() {
        out.author = xmp("Author");
    }
    if out.taken_at.is_none() {
        out.taken_at = xmp("CreateDate");
    }
    if out.world.is_none() {
        out.world = vrc("WorldDisplayName");
    }
    if out.world_id.is_none() {
        out.world_id = world_id;
    }
    if out.author_id.is_none() {
        out.author_id = author_id;
    }
    out.sources.push("vrchat".into());
}

fn clean_str(v: Option<&Value>) -> Option<String> {
    let s = v?.as_str()?.trim();
    if s.is_empty() {
        return None;
    }
    Some(s.chars().take(200).collect())
}

fn parse_vrcx(json: &str, out: &mut VrcMeta) {
    let Ok(Value::Object(d)) = serde_json::from_str::<Value>(json) else {
        return;
    };
    let Some(app) = d.get("application").and_then(Value::as_str) else {
        return;
    };
    if !vrcx_app_re().is_match(app.trim()) {
        return;
    }
    if out.author.is_none() {
        out.author = clean_str(d.get("author").and_then(|a| a.get("displayName")));
    }
    if out.author_id.is_none() {
        out.author_id = clean_str(d.get("author").and_then(|a| a.get("id")));
    }
    if out.world.is_none() {
        out.world = clean_str(d.get("world").and_then(|w| w.get("name")));
    }
    if out.world_id.is_none() {
        out.world_id = clean_str(d.get("world").and_then(|w| w.get("id")));
    }
    if let Some(inst) = clean_str(d.get("world").and_then(|w| w.get("instanceId"))) {
        if let Some(region) = region_re()
            .captures(&inst)
            .and_then(|c| c.get(1))
            .map(|m| m.as_str().to_string())
        {
            out.region = Some(region);
        }
    }
    if let Some(players) = d.get("players").and_then(Value::as_array) {
        let list: Vec<String> = players
            .iter()
            .filter_map(|p| clean_str(p.get("displayName")))
            .take(100)
            .collect();
        out.players = Some(list);
    }
    out.sources.push("vrcx".into());
}

/// Mirror of `electron/indexer/vrc-summary.cjs`'s `summarizeVrc(text, fileName)`.
pub fn summarize_vrc(text: Option<&HashMap<String, String>>, file_name: &str) -> Option<VrcMeta> {
    let mut out = VrcMeta::default();
    if let Some(map) = text {
        if let Some(xmp) = map.get("XML:com.adobe.xmp") {
            parse_xmp(xmp, &mut out);
        }
        if let Some(desc) = map.get("Description") {
            parse_vrcx(desc, &mut out);
        }
    }
    if let Some(caps) = file_re().captures(file_name) {
        if out.taken_at.is_none() {
            let y = &caps[1];
            let mo = &caps[2];
            let d = &caps[3];
            let h = &caps[4];
            let mi = &caps[5];
            let s = &caps[6];
            out.taken_at = Some(format!("{y}-{mo}-{d}T{h}:{mi}:{s}"));
        }
        out.sources.push("filename".into());
    }
    if out.sources.is_empty() {
        None
    } else {
        Some(out)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_xmp_custom_prefix_vrcx_json_and_filename_timestamp() {
        let mut text = HashMap::new();
        text.insert(
            "XML:com.adobe.xmp".into(),
            r#"<rdf:Description xmlns:a="http://ns.adobe.com/xap/1.0/" xmlns:v="http://ns.vrchat.com/vrc/1.0/" a:CreatorTool="VRChat" a:Author="Rom &amp; Co">
                 <v:WorldDisplayName><![CDATA[Sunset Bar]]></v:WorldDisplayName>
                 <v:WorldID>wrld_123</v:WorldID>
               </rdf:Description>"#.into(),
        );
        text.insert(
            "Description".into(),
            r#"{"application":"VRCX 2026","author":{"displayName":"Ignored","id":"usr_1"},"world":{"name":"X","id":"wrld_123","instanceId":"123~region(jp)"},"players":[{"displayName":"Alice"},{"displayName":"Bob"}]}"#.into(),
        );
        let meta = summarize_vrc(Some(&text), "VRChat_2026-05-01_14-30-55.123_3840x2160.png").unwrap();
        assert_eq!(meta.author.as_deref(), Some("Rom & Co"));
        assert_eq!(meta.author_id.as_deref(), Some("usr_1"));
        assert_eq!(meta.world.as_deref(), Some("Sunset Bar"));
        assert_eq!(meta.world_id.as_deref(), Some("wrld_123"));
        assert_eq!(meta.region.as_deref(), Some("jp"));
        assert_eq!(meta.taken_at.as_deref(), Some("2026-05-01T14:30:55"));
        assert_eq!(meta.players, Some(vec!["Alice".into(), "Bob".into()]));
        assert_eq!(meta.sources, vec!["vrchat", "vrcx", "filename"]);

        assert!(summarize_vrc(None, "DSC0001.jpg").is_none());
    }
}
