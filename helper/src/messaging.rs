//! Native messaging: each message is a 4-byte little-endian length followed by JSON.
//!
//! Requests from the extension:
//!   {"id":1, "cmd":"ping"}
//!   {"id":2, "cmd":"listProfiles"}
//!   {"id":3, "cmd":"getBookmarks", "profile":"<folder or empty>", "ifHashNot":"<hash>"}
//!
//! getBookmarks replies in one or more chunks, because browsers reject messages
//! from the helper larger than 1 MB:
//!   {"id":3, "ok":true, "chunk":0, "chunks":N, "data":"<part of the JSON text>"}
//! or, when the bookmarks match "ifHashNot":
//!   {"id":3, "ok":true, "unchanged":true, "hash":"..."}
//! Errors: {"id":..., "ok":false, "error":"..."}

use crate::{bookmarks, profiles};
use serde_json::{json, Value};
use std::io::{self, Read, Write};
use std::path::PathBuf;

/// Kept well under 1 MB even if JSON escaping grows the text several times.
const CHUNK_BYTES: usize = 128 * 1024;
const MAX_REQUEST_BYTES: usize = 1024 * 1024;

pub fn run() -> i32 {
    let mut input = io::stdin().lock();
    let mut out = io::stdout().lock();
    loop {
        let msg = match read_message(&mut input) {
            Ok(Some(m)) => m,
            Ok(None) => return 0, // browser closed the connection
            Err(e) => {
                eprintln!("foxmirror-host: {e}");
                return 1;
            }
        };
        let id = msg.get("id").cloned().unwrap_or(Value::Null);
        if let Err(e) = handle(&msg, &id, &mut out) {
            if send(&mut out, &json!({ "id": id, "ok": false, "error": e })).is_err() {
                return 1;
            }
        }
    }
}

fn handle(msg: &Value, id: &Value, out: &mut impl Write) -> Result<(), String> {
    match msg.get("cmd").and_then(Value::as_str).unwrap_or("") {
        "ping" => send(out, &json!({ "id": id, "ok": true, "version": crate::VERSION })),
        "listProfiles" => {
            let list: Vec<Value> = profiles::find_all().iter().map(|p| p.to_json()).collect();
            send(out, &json!({ "id": id, "ok": true, "profiles": list }))
        }
        "getBookmarks" => {
            let dir = match msg.get("profile").and_then(Value::as_str) {
                Some(p) if !p.is_empty() => PathBuf::from(p),
                _ => profiles::default_profile()
                    .ok_or("No Firefox-family profile was found")?
                    .path,
            };
            let snap = bookmarks::read(&dir)?;
            if msg.get("ifHashNot").and_then(Value::as_str) == Some(snap.hash.as_str()) {
                return send(out, &json!({ "id": id, "ok": true, "unchanged": true, "hash": snap.hash }));
            }
            let text = serde_json::to_string(&snap.json).map_err(|e| e.to_string())?;
            let parts = split_chunks(&text, CHUNK_BYTES);
            let total = parts.len();
            for (i, part) in parts.into_iter().enumerate() {
                send(out, &json!({ "id": id, "ok": true, "chunk": i, "chunks": total, "data": part }))?;
            }
            Ok(())
        }
        other => Err(format!("Unknown command: {other}")),
    }
}

fn read_message(r: &mut impl Read) -> Result<Option<Value>, String> {
    let mut len = [0u8; 4];
    match r.read_exact(&mut len) {
        Ok(()) => {}
        Err(e) if e.kind() == io::ErrorKind::UnexpectedEof => return Ok(None),
        Err(e) => return Err(e.to_string()),
    }
    let n = u32::from_le_bytes(len) as usize;
    if n > MAX_REQUEST_BYTES {
        return Err(format!("Request too large ({n} bytes)"));
    }
    let mut buf = vec![0u8; n];
    r.read_exact(&mut buf).map_err(|e| e.to_string())?;
    serde_json::from_slice(&buf).map(Some).map_err(|e| e.to_string())
}

fn send(w: &mut impl Write, v: &Value) -> Result<(), String> {
    let bytes = serde_json::to_vec(v).map_err(|e| e.to_string())?;
    w.write_all(&(bytes.len() as u32).to_le_bytes())
        .and_then(|_| w.write_all(&bytes))
        .and_then(|_| w.flush())
        .map_err(|e| e.to_string())
}

fn split_chunks(s: &str, max: usize) -> Vec<&str> {
    let mut parts = Vec::new();
    let mut start = 0;
    while start < s.len() {
        let mut end = (start + max).min(s.len());
        while !s.is_char_boundary(end) {
            end -= 1;
        }
        parts.push(&s[start..end]);
        start = end;
    }
    if parts.is_empty() {
        parts.push("");
    }
    parts
}

#[cfg(test)]
mod tests {
    use super::split_chunks;

    #[test]
    fn chunks_respect_char_boundaries() {
        let s = "aé".repeat(1000);
        let parts = split_chunks(&s, 7);
        assert_eq!(parts.concat(), s);
        assert!(parts.iter().all(|p| p.len() <= 7));
    }
}
