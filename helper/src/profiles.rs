//! Finds Firefox-family profiles by reading each browser's profiles.ini.

use serde_json::{json, Value};
use std::path::{Path, PathBuf};

/// Browser name and its data folder under %APPDATA%.
const BROWSERS: &[(&str, &str)] = &[
    ("Firefox", r"Mozilla\Firefox"),
    ("LibreWolf", "librewolf"),
    ("Zen", "zen"),
    ("Waterfox", "Waterfox"),
    ("Floorp", "Floorp"),
];

pub struct Profile {
    pub browser: String,
    pub name: String,
    pub path: PathBuf,
    pub is_default: bool,
}

impl Profile {
    pub fn to_json(&self) -> Value {
        json!({
            "browser": self.browser,
            "name": self.name,
            "path": self.path.to_string_lossy(),
            "isDefault": self.is_default,
        })
    }
}

/// All profiles that have a bookmark database, default profiles first.
pub fn find_all() -> Vec<Profile> {
    let Some(appdata) = std::env::var_os("APPDATA").map(PathBuf::from) else {
        return Vec::new();
    };
    let mut out = Vec::new();
    for (browser, rel) in BROWSERS {
        let base = appdata.join(rel);
        if let Ok(text) = std::fs::read_to_string(base.join("profiles.ini")) {
            out.extend(parse_ini(browser, &base, &text));
        }
    }
    // Stable sort keeps browser order; within it, defaults come first.
    out.sort_by_key(|p| !p.is_default);
    out
}

/// Firefox's default profile if there is one, otherwise the first one found.
pub fn default_profile() -> Option<Profile> {
    let mut all = find_all();
    let idx = all
        .iter()
        .position(|p| p.is_default && p.browser == "Firefox")
        .unwrap_or(0);
    if all.is_empty() { None } else { Some(all.swap_remove(idx)) }
}

fn parse_ini(browser: &str, base: &Path, text: &str) -> Vec<Profile> {
    let mut sections: Vec<(String, Vec<(String, String)>)> = Vec::new();
    for line in text.lines() {
        let line = line.trim();
        if line.starts_with('[') && line.ends_with(']') {
            sections.push((line[1..line.len() - 1].to_string(), Vec::new()));
        } else if let Some((k, v)) = line.split_once('=') {
            if let Some(s) = sections.last_mut() {
                s.1.push((k.trim().to_string(), v.trim().to_string()));
            }
        }
    }
    let get = |kv: &[(String, String)], key: &str| {
        kv.iter()
            .find(|(k, _)| k.eq_ignore_ascii_case(key))
            .map(|(_, v)| v.clone())
    };

    // Newer Firefox records the profile each installation really uses in [Install...] sections.
    let install_defaults: Vec<String> = sections
        .iter()
        .filter(|(n, _)| n.starts_with("Install"))
        .filter_map(|(_, kv)| get(kv, "Default"))
        .collect();

    let mut out = Vec::new();
    for (name, kv) in &sections {
        if !name.starts_with("Profile") {
            continue;
        }
        let Some(rel) = get(kv, "Path") else { continue };
        let relative = get(kv, "IsRelative").map(|v| v == "1").unwrap_or(true);
        let native = rel.replace('/', "\\");
        let path = if relative { base.join(&native) } else { PathBuf::from(&native) };
        if !path.join("places.sqlite").is_file() {
            continue;
        }
        let is_default = if install_defaults.is_empty() {
            get(kv, "Default").as_deref() == Some("1")
        } else {
            install_defaults.iter().any(|d| d == &rel)
        };
        out.push(Profile {
            browser: browser.to_string(),
            name: get(kv, "Name").unwrap_or_else(|| rel.clone()),
            path,
            is_default,
        });
    }
    out
}
