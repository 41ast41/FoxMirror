//! Tells Chromium-based browsers where the helper is (per user, no admin rights).
//!
//! Writes a small manifest next to the .exe and points each browser's
//! NativeMessagingHosts registry key at it. The installer runs this too.

use crate::HOST_NAME;
use serde_json::json;
use winreg::enums::HKEY_CURRENT_USER;
use winreg::RegKey;

/// Registry roots for each browser, under HKEY_CURRENT_USER\Software.
const BROWSER_KEYS: &[&str] = &[
    r"BraveSoftware\Brave-Browser",
    r"Vivaldi",
    r"Google\Chrome",
    r"Chromium",
    r"Microsoft\Edge",
];

fn key_path(browser: &str) -> String {
    format!(r"Software\{browser}\NativeMessagingHosts\{HOST_NAME}")
}

fn manifest_path() -> Result<std::path::PathBuf, String> {
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    let dir = exe.parent().ok_or("Could not find the helper's folder")?;
    Ok(dir.join(format!("{HOST_NAME}.json")))
}

pub fn register(extension_id: &str) -> Result<String, String> {
    let id = extension_id.trim();
    if id.len() != 32 || !id.chars().all(|c| ('a'..='p').contains(&c)) {
        return Err(format!("\"{id}\" is not a valid extension ID"));
    }
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    let manifest = manifest_path()?;
    let body = json!({
        "name": HOST_NAME,
        "description": "FoxMirror helper",
        "path": exe.to_string_lossy(),
        "type": "stdio",
        "allowed_origins": [format!("chrome-extension://{id}/")],
    });
    std::fs::write(&manifest, serde_json::to_string_pretty(&body).unwrap())
        .map_err(|e| format!("Could not write {}: {e}", manifest.display()))?;

    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
    let value = manifest.to_string_lossy().to_string();
    for browser in BROWSER_KEYS {
        let (key, _) = hkcu
            .create_subkey(key_path(browser))
            .map_err(|e| format!("Could not register for {browser}: {e}"))?;
        key.set_value("", &value)
            .map_err(|e| format!("Could not register for {browser}: {e}"))?;
    }
    Ok(format!("Registered {HOST_NAME} for extension {id}"))
}

pub fn unregister() -> Result<String, String> {
    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
    for browser in BROWSER_KEYS {
        // Missing keys are fine: nothing to undo.
        let _ = hkcu.delete_subkey_all(key_path(browser));
    }
    if let Ok(m) = manifest_path() {
        let _ = std::fs::remove_file(m);
    }
    Ok(format!("Unregistered {HOST_NAME}"))
}
