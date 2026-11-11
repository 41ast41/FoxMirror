//! Reads the bookmark tree from a copy of a profile's places.sqlite.
//!
//! The browser's own database is only ever copied, never opened, so this works
//! while Firefox is running and can't damage its data.

use rusqlite::{Connection, OpenFlags};
use serde_json::{json, Map, Value};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

/// Output name and Firefox's built-in folder GUID for each top-level folder.
pub const ROOTS: [(&str, &str); 4] = [
    ("toolbar", "toolbar_____"),
    ("menu", "menu________"),
    ("unfiled", "unfiled_____"),
    ("mobile", "mobile______"),
];

const TYPE_BOOKMARK: i64 = 1;
const TYPE_FOLDER: i64 = 2;
const MAX_DEPTH: usize = 100;

pub struct Snapshot {
    pub json: Value,
    pub hash: String,
    pub bookmarks: usize,
    pub folders: usize,
    pub skipped: usize,
}

struct Row {
    parent: i64,
    kind: i64,
    position: i64,
    title: String,
    guid: String,
    added_us: i64,
    url: Option<String>,
}

pub fn read(profile_dir: &Path) -> Result<Snapshot, String> {
    let src = profile_dir.join("places.sqlite");
    if !src.is_file() {
        return Err(format!("No bookmark database in {}", profile_dir.display()));
    }

    let tmp = TempDir::new()?;
    let db = tmp.path.join("places.sqlite");
    std::fs::copy(&src, &db).map_err(|e| format!("Could not copy the bookmark database: {e}"))?;
    // Recent changes may still be in the write-ahead log. SQLite applies it when the copy is opened.
    let wal = profile_dir.join("places.sqlite-wal");
    if wal.is_file() {
        let _ = std::fs::copy(&wal, tmp.path.join("places.sqlite-wal"));
    }

    let rows = {
        let conn = Connection::open_with_flags(
            &db,
            OpenFlags::SQLITE_OPEN_READ_WRITE | OpenFlags::SQLITE_OPEN_NO_MUTEX,
        )
        .map_err(|e| format!("Could not open the bookmark database copy: {e}"))?;
        load_rows(&conn).map_err(|e| format!("Could not read bookmarks: {e}"))?
    };
    Ok(build(rows))
}

fn load_rows(conn: &Connection) -> rusqlite::Result<HashMap<i64, Row>> {
    let mut stmt = conn.prepare(
        "SELECT b.id, b.parent, b.type, b.position, IFNULL(b.title, ''), IFNULL(b.guid, ''),
                IFNULL(b.dateAdded, 0), p.url
         FROM moz_bookmarks b LEFT JOIN moz_places p ON p.id = b.fk",
    )?;
    let iter = stmt.query_map([], |r| {
        Ok((
            r.get::<_, i64>(0)?,
            Row {
                parent: r.get(1)?,
                kind: r.get(2)?,
                position: r.get(3)?,
                title: r.get(4)?,
                guid: r.get(5)?,
                added_us: r.get(6)?,
                url: r.get(7)?,
            },
        ))
    })?;
    iter.collect()
}

fn build(rows: HashMap<i64, Row>) -> Snapshot {
    let mut children: HashMap<i64, Vec<i64>> = HashMap::new();
    for (id, row) in &rows {
        children.entry(row.parent).or_default().push(*id);
    }
    for list in children.values_mut() {
        list.sort_by_key(|id| (rows[id].position, *id));
    }

    let mut b = Builder { rows: &rows, children: &children, bookmarks: 0, folders: 0, skipped: 0 };
    let mut roots = Map::new();
    for (name, guid) in ROOTS {
        let items = rows
            .iter()
            .find(|(_, r)| r.guid == guid)
            .map(|(id, _)| b.children_of(*id, 0))
            .unwrap_or_default();
        roots.insert(name.to_string(), Value::Array(items));
    }
    let roots = Value::Object(roots);
    let hash = fnv1a(serde_json::to_string(&roots).unwrap_or_default().as_bytes());

    Snapshot {
        json: json!({
            "roots": roots,
            "counts": { "bookmarks": b.bookmarks, "folders": b.folders, "skipped": b.skipped },
            "hash": hash,
        }),
        hash,
        bookmarks: b.bookmarks,
        folders: b.folders,
        skipped: b.skipped,
    }
}

struct Builder<'a> {
    rows: &'a HashMap<i64, Row>,
    children: &'a HashMap<i64, Vec<i64>>,
    bookmarks: usize,
    folders: usize,
    skipped: usize,
}

impl Builder<'_> {
    fn children_of(&mut self, parent: i64, depth: usize) -> Vec<Value> {
        let Some(ids) = self.children.get(&parent) else { return Vec::new() };
        ids.iter().filter_map(|id| self.node(*id, depth)).collect()
    }

    fn node(&mut self, id: i64, depth: usize) -> Option<Value> {
        let row = &self.rows[&id];
        let added_ms = row.added_us / 1000;
        match row.kind {
            TYPE_BOOKMARK => match row.url.as_deref() {
                // "place:" links are Firefox-only smart folders (e.g. Most Visited).
                Some(url) if !url.is_empty() && !url.starts_with("place:") => {
                    self.bookmarks += 1;
                    Some(json!({
                        "type": "bookmark",
                        "title": row.title,
                        "url": url,
                        "guid": row.guid,
                        "dateAdded": added_ms,
                    }))
                }
                _ => {
                    self.skipped += 1;
                    None
                }
            },
            TYPE_FOLDER if depth < MAX_DEPTH => {
                self.folders += 1;
                let kids = self.children_of(id, depth + 1);
                Some(json!({
                    "type": "folder",
                    "title": row.title,
                    "guid": row.guid,
                    "dateAdded": added_ms,
                    "children": kids,
                }))
            }
            // Separators (Chromium browsers have none) and anything unexpected.
            _ => {
                self.skipped += 1;
                None
            }
        }
    }
}

fn fnv1a(bytes: &[u8]) -> String {
    let mut h: u64 = 0xcbf29ce484222325;
    for b in bytes {
        h ^= *b as u64;
        h = h.wrapping_mul(0x100000001b3);
    }
    format!("{h:016x}")
}

/// A temporary folder that deletes itself when dropped.
struct TempDir {
    path: PathBuf,
}

impl TempDir {
    fn new() -> Result<Self, String> {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let path = std::env::temp_dir().join(format!("foxmirror-{}-{nanos}", std::process::id()));
        std::fs::create_dir_all(&path).map_err(|e| format!("Could not create a temp folder: {e}"))?;
        Ok(Self { path })
    }
}

impl Drop for TempDir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.path);
    }
}
