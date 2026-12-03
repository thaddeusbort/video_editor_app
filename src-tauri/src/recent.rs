//! "Open Recent" list: the project files the user most recently opened or
//! saved, newest first, persisted as JSON in the app's config directory.

use std::path::PathBuf;
use std::sync::Mutex;

use tauri::{AppHandle, Manager, Runtime};

pub const MAX_RECENT: usize = 10;
const FILE_NAME: &str = "recent-projects.json";

/// The current list, shared with the menu so a click on "Open Recent > N"
/// can be turned back into a path.
#[derive(Default)]
pub struct RecentProjects(pub Mutex<Vec<String>>);

/// Moves (or inserts) `path` to the front, dropping duplicates and anything
/// past `MAX_RECENT`.
pub fn with_added(list: &[String], path: &str) -> Vec<String> {
    let mut out = vec![path.to_string()];
    out.extend(list.iter().filter(|p| !same_path(p, path)).cloned());
    out.truncate(MAX_RECENT);
    out
}

pub fn without(list: &[String], path: &str) -> Vec<String> {
    list.iter().filter(|p| !same_path(p, path)).cloned().collect()
}

/// Windows paths are case-insensitive and accept either slash; elsewhere
/// paths are compared exactly.
fn same_path(a: &str, b: &str) -> bool {
    if cfg!(windows) {
        let norm = |s: &str| s.replace('/', "\\").to_lowercase();
        norm(a) == norm(b)
    } else {
        a == b
    }
}

fn store_path<R: Runtime>(app: &AppHandle<R>) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_config_dir()
        .map_err(|e| format!("failed to resolve app config directory: {e}"))?;
    Ok(dir.join(FILE_NAME))
}

/// Reads the saved list. A missing or unreadable file is just an empty list:
/// losing the recent list must never stop the app from starting.
pub fn load<R: Runtime>(app: &AppHandle<R>) -> Vec<String> {
    let Ok(path) = store_path(app) else { return Vec::new() };
    std::fs::read_to_string(path)
        .ok()
        .and_then(|s| serde_json::from_str::<Vec<String>>(&s).ok())
        .map(|mut list| {
            list.truncate(MAX_RECENT);
            list
        })
        .unwrap_or_default()
}

pub fn save<R: Runtime>(app: &AppHandle<R>, list: &[String]) -> Result<(), String> {
    let path = store_path(app)?;
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| format!("failed to create {}: {e}", dir.display()))?;
    }
    let json = serde_json::to_string_pretty(list).map_err(|e| e.to_string())?;
    std::fs::write(&path, json).map_err(|e| format!("failed to write {}: {e}", path.display()))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn list(items: &[&str]) -> Vec<String> {
        items.iter().map(|s| s.to_string()).collect()
    }

    #[test]
    fn adding_moves_to_front_without_duplicates() {
        let l = list(&["/a.json", "/b.json", "/c.json"]);
        assert_eq!(with_added(&l, "/b.json"), list(&["/b.json", "/a.json", "/c.json"]));
        assert_eq!(with_added(&l, "/d.json"), list(&["/d.json", "/a.json", "/b.json", "/c.json"]));
    }

    #[test]
    fn list_is_capped() {
        let many: Vec<String> = (0..MAX_RECENT).map(|i| format!("/{i}.json")).collect();
        let l = with_added(&many, "/new.json");
        assert_eq!(l.len(), MAX_RECENT);
        assert_eq!(l[0], "/new.json");
        assert!(!l.contains(&format!("/{}.json", MAX_RECENT - 1)), "oldest dropped");
    }

    #[test]
    fn removing() {
        assert_eq!(without(&list(&["/a.json", "/b.json"]), "/a.json"), list(&["/b.json"]));
    }
}
