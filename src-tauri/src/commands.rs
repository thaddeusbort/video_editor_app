//! The Tauri commands exposed to the frontend. This is the only surface the
//! React side talks to - all filesystem access and sidecar process spawning
//! happens here (or in the modules this file calls into).

use std::collections::HashMap;
use std::path::PathBuf;

use tauri::{AppHandle, Emitter, Manager, State};
use uuid::Uuid;

use crate::devices;
use crate::extensions;
use crate::hashing;
use crate::metadata;
use crate::menu;
use crate::migrations;
use crate::preview;
use crate::recent::{self, RecentProjects};
use crate::models::{
    Clip, ImportFileError, ImportOutcome, ImportPhase, ImportProgress, InOutRange, Project,
    SourceFile, IMPORT_PROGRESS_EVENT, SCHEMA_VERSION,
};
use crate::scanner;
use crate::thumbnails;

#[tauri::command]
pub fn get_supported_extensions() -> Vec<String> {
    extensions::get_supported_extensions()
}

/// Writes the project to `path`, stamping `modifiedAt` with the current
/// time, and returns the project as saved so the frontend picks up the new
/// timestamp.
#[tauri::command]
pub fn save_project(mut project: Project, path: String) -> Result<Project, String> {
    project.modified_at = chrono::Utc::now().to_rfc3339();
    let json = serde_json::to_string_pretty(&project)
        .map_err(|e| format!("failed to serialize project: {e}"))?;

    // Write to a sibling temp file, then rename over the target, so a crash
    // or full disk mid-write can't leave a half-written project file behind.
    let tmp_path = format!("{path}.tmp");
    std::fs::write(&tmp_path, json).map_err(|e| format!("failed to write '{tmp_path}': {e}"))?;
    std::fs::rename(&tmp_path, &path).map_err(|e| {
        let _ = std::fs::remove_file(&tmp_path);
        format!("failed to replace '{path}': {e}")
    })?;
    Ok(project)
}

/// Opens a project file and lets the player read its videos.
#[tauri::command]
pub fn load_project(app: AppHandle, path: String) -> Result<Project, String> {
    let project = read_project_file(&path)?;
    preview::grant_project_media(&app, &project);
    Ok(project)
}

/// Reads, upgrades and refreshes a project file (no app state involved).
pub fn read_project_file(path: &str) -> Result<Project, String> {
    let contents =
        std::fs::read_to_string(path).map_err(|e| format!("failed to read '{path}': {e}"))?;
    let value: serde_json::Value = serde_json::from_str(&contents)
        .map_err(|e| format!("failed to parse '{path}' as a project file: {e}"))?;
    // Older files are upgraded in memory; saving writes the current version.
    let mut project =
        migrations::upgrade_project(value).map_err(|e| format!("can't open '{path}': {e}"))?;

    // Pick up devices the current tag mapping can find in metadata stored
    // by an older version of the app.
    let refreshed = metadata::refresh_device_fields(&mut project);
    if !refreshed.is_empty() {
        devices::assign_devices_where(&mut project, |id| refreshed.iter().any(|r| r == id));
    }
    Ok(project)
}

#[tauri::command]
pub async fn import_folder(app: AppHandle, folder_path: String) -> Result<ImportOutcome, String> {
    let root = PathBuf::from(&folder_path);
    if !root.is_dir() {
        return Err(format!("'{folder_path}' is not a directory"));
    }

    let report = |phase: ImportPhase, current: usize, total: usize| {
        // Progress is best-effort: a failed emit must never fail the import.
        let _ = app.emit(
            IMPORT_PROGRESS_EVENT,
            ImportProgress {
                phase,
                current,
                total,
            },
        );
    };

    report(ImportPhase::Scanning, 0, 0);
    let video_paths =
        scanner::find_video_files(&root).map_err(|e| format!("failed to scan '{folder_path}': {e}"))?;

    let mut errors: Vec<ImportFileError> = Vec::new();

    // Partial-hash every file up front (see hashing.rs). Anything that
    // can't even be opened is reported and dropped from the rest of the
    // pipeline rather than aborting the whole import.
    let mut hashes: HashMap<PathBuf, String> = HashMap::new();
    for (i, path) in video_paths.iter().enumerate() {
        report(ImportPhase::Hashing, i, video_paths.len());
        match hashing::partial_hash(path) {
            Ok(hash) => {
                hashes.insert(path.clone(), hash);
            }
            Err(e) => errors.push(ImportFileError {
                path: path.to_string_lossy().into_owned(),
                message: format!("failed to read file: {e}"),
            }),
        }
    }
    let readable_paths: Vec<PathBuf> = video_paths
        .iter()
        .filter(|p| hashes.contains_key(*p))
        .cloned()
        .collect();

    let total = readable_paths.len();
    report(ImportPhase::Metadata, 0, total);
    let raw_metadata_by_path = metadata::run_exiftool_batch(&app, &readable_paths, |done| {
        report(ImportPhase::Metadata, done, total)
    })
    .await?;

    let cache_dir = thumbnail_cache_dir(&app)?;

    let mut source_files = Vec::with_capacity(readable_paths.len());
    let mut clips = Vec::with_capacity(readable_paths.len());

    for (i, path) in readable_paths.iter().enumerate() {
        report(ImportPhase::Thumbnails, i, total);
        let hash = hashes.get(path).expect("hashed above").clone();
        let path_str = metadata::path_string(path);
        let filename = path
            .file_name()
            .map(|f| f.to_string_lossy().into_owned())
            .unwrap_or_default();

        let raw = match raw_metadata_by_path.get(path) {
            Some(raw) => {
                if let Some(err_msg) = raw.get("Error").and_then(|v| v.as_str()) {
                    errors.push(ImportFileError {
                        path: path_str.clone(),
                        message: format!("exiftool: {err_msg}"),
                    });
                }
                raw.clone()
            }
            None => {
                errors.push(ImportFileError {
                    path: path_str.clone(),
                    message: "exiftool returned no metadata for this file".into(),
                });
                serde_json::json!({})
            }
        };

        let fields = metadata::extract_fields(&raw);

        let thumbnail_path =
            match thumbnails::get_or_create_thumbnail(&app, path, &hash, &cache_dir).await {
                Ok(p) => Some(p.to_string_lossy().into_owned()),
                Err(e) => {
                    errors.push(ImportFileError {
                        path: path_str.clone(),
                        message: format!("thumbnail extraction failed: {e}"),
                    });
                    None
                }
            };

        let source_file_id = Uuid::new_v4().to_string();

        // Default clip spans the whole file. When duration is unknown we
        // can't express "the whole clip" yet, so it's left as a zero-length
        // placeholder - `manualOverrides` or a later re-import can fill it in.
        let full_range = InOutRange {
            start_seconds: 0.0,
            end_seconds: fields.duration_seconds.unwrap_or(0.0),
        };

        source_files.push(SourceFile {
            id: source_file_id.clone(),
            path: path_str,
            hash,
            filename,
            duration_seconds: fields.duration_seconds,
            make: fields.make,
            model: fields.model,
            captured_at: fields.captured_at,
            gps: fields.gps,
            width: fields.width,
            height: fields.height,
            fps: fields.fps,
            thumbnail_path,
            raw_metadata: raw,
        });

        clips.push(Clip {
            id: Uuid::new_v4().to_string(),
            source_file_id,
            in_out_ranges: vec![full_range],
            include: true,
            device_nickname_id: None,
            manual_overrides: None,
        });
    }

    let now = chrono::Utc::now().to_rfc3339();
    let mut project = Project {
        schema_version: SCHEMA_VERSION,
        created_at: now.clone(),
        modified_at: now,
        source_files,
        clips,
        devices: Vec::new(),
    };
    devices::assign_devices(&mut project);
    preview::grant_project_media(&app, &project);

    Ok(ImportOutcome { project, errors })
}

/// Path of a playable preview copy of one of the project's videos, made
/// with FFmpeg on first request (see preview.rs).
#[tauri::command]
pub async fn prepare_preview(
    app: AppHandle,
    locks: State<'_, preview::PreviewLocks>,
    path: String,
    hash: String,
    duration_seconds: Option<f64>,
    background: Option<bool>,
) -> Result<String, String> {
    let out = preview::prepare(&app, &locks, &path, &hash, duration_seconds, background.unwrap_or(false))
        .await?;
    Ok(out.to_string_lossy().into_owned())
}

fn thumbnail_cache_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("failed to resolve app data directory: {e}"))?;
    Ok(dir.join("thumbnails"))
}

// ---- Open Recent ------------------------------------------------------------

#[tauri::command]
pub fn get_recent_projects(state: State<RecentProjects>) -> Vec<String> {
    state.0.lock().map(|l| l.clone()).unwrap_or_default()
}

/// Records a project the user just opened or saved; returns the new list.
#[tauri::command]
pub fn add_recent_project(
    app: AppHandle,
    state: State<RecentProjects>,
    path: String,
) -> Result<Vec<String>, String> {
    update_recent(&app, &state, |l| recent::with_added(l, &path))
}

#[tauri::command]
pub fn remove_recent_project(
    app: AppHandle,
    state: State<RecentProjects>,
    path: String,
) -> Result<Vec<String>, String> {
    update_recent(&app, &state, |l| recent::without(l, &path))
}

#[tauri::command]
pub fn clear_recent_projects(
    app: AppHandle,
    state: State<RecentProjects>,
) -> Result<Vec<String>, String> {
    update_recent(&app, &state, |_| Vec::new())
}

/// Applies a change to the recent list, persists it and rebuilds the menu.
fn update_recent(
    app: &AppHandle,
    state: &State<RecentProjects>,
    change: impl FnOnce(&[String]) -> Vec<String>,
) -> Result<Vec<String>, String> {
    let list = {
        let mut guard = state.0.lock().map_err(|_| "recent list lock poisoned")?;
        *guard = change(&guard);
        guard.clone()
    };
    recent::save(app, &list)?;
    menu::install(app, &list).map_err(|e| format!("failed to update menu: {e}"))?;
    Ok(list)
}
