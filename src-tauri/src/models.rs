//! Versioned data model for a project file.
//!
//! These structs are the Rust side of the schema; the TypeScript side lives
//! in `src/types/project.ts`. Keep the two in sync by hand - field names use
//! `camelCase` on the wire (via `serde(rename_all = "camelCase")`) so they
//! match the TS types exactly with no translation layer in the frontend.

use serde::{Deserialize, Serialize};

/// Bump this whenever `Project`'s shape changes in a way that isn't purely
/// additive-and-optional, and add the matching upgrade step to
/// `migrations.rs`. `load_project` upgrades older files and rejects files
/// written by a newer version instead of silently misreading them.
///
/// History: 1 = initial; 2 = added `Project.devices`;
/// 3 = added `Device.clock_offset_seconds`.
pub const SCHEMA_VERSION: u32 = 3;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GpsCoord {
    pub lat: f64,
    pub lon: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InOutRange {
    pub start_seconds: f64,
    pub end_seconds: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ManualOverrides {
    /// Capture time set by hand, as recorded-style wall-clock ISO 8601.
    /// Takes precedence over metadata and over the device's clock offset.
    pub captured_at: Option<String>,
    pub make: Option<String>,
    pub model: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SourceFile {
    pub id: String,
    pub path: String,
    pub hash: String,
    pub filename: String,
    pub duration_seconds: Option<f64>,
    pub make: Option<String>,
    pub model: Option<String>,
    /// ISO 8601, with a timezone offset when ExifTool provided one.
    pub captured_at: Option<String>,
    pub gps: Option<GpsCoord>,
    pub width: Option<u32>,
    pub height: Option<u32>,
    pub fps: Option<f64>,
    /// Absolute path into the thumbnail cache; `None` if extraction failed.
    pub thumbnail_path: Option<String>,
    /// The full `exiftool -json` object for this file, untouched, so tags
    /// we haven't mapped yet (DJI maker notes, XMP, etc.) aren't lost.
    pub raw_metadata: serde_json::Value,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Clip {
    pub id: String,
    pub source_file_id: String,
    pub in_out_ranges: Vec<InOutRange>,
    pub include: bool,
    /// `Device.id` of the device this clip was shot on; `None` = unknown.
    pub device_nickname_id: Option<String>,
    pub manual_overrides: Option<ManualOverrides>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Project {
    pub schema_version: u32,
    pub created_at: String,
    pub modified_at: String,
    pub source_files: Vec<SourceFile>,
    pub clips: Vec<Clip>,
    /// Cameras/phones/drones in the project, each with a user-editable name.
    /// Defaulted only so version-1 files (which lack it) can be read for
    /// migration.
    #[serde(default)]
    pub devices: Vec<Device>,
}

/// A camera, phone or drone that shot clips in this project.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Device {
    pub id: String,
    /// Display name, e.g. "Drone" or "Sam's phone". Editable.
    pub nickname: String,
    /// Make/model this device was detected from, used to put newly imported
    /// clips on it. Both `None` for devices the user added by hand, which
    /// are never matched automatically.
    pub make: Option<String>,
    pub model: Option<String>,
    /// Correction for this device's clock, added to the metadata capture
    /// time of each of its clips (e.g. +13h for a drone recording UTC in New
    /// Zealand). Not applied to clips whose time was set by hand. Defaulted
    /// only so older files can be read for migration.
    #[serde(default)]
    pub clock_offset_seconds: i64,
}

/// Diagnostic for a single file that failed (or partially failed) during an
/// import run. Intentionally *not* part of `Project` - it's a transient
/// report for this run, not something that belongs in the saved project file.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportFileError {
    pub path: String,
    pub message: String,
}

/// Return type of the `import_folder` command: the project plus whatever
/// went wrong along the way, so one bad file can't take down the whole import.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportOutcome {
    pub project: Project,
    pub errors: Vec<ImportFileError>,
}

/// Name of the event `import_folder` emits as it works through a folder.
/// Mirrored as `IMPORT_PROGRESS_EVENT` in `src/types/project.ts`.
pub const IMPORT_PROGRESS_EVENT: &str = "import-progress";

/// The import stage currently running, in the order they happen.
#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ImportPhase {
    Scanning,
    Hashing,
    Metadata,
    Thumbnails,
}

/// Payload of `IMPORT_PROGRESS_EVENT`. `current`/`total` count files within
/// the current phase (`total` is 0 while scanning, since it isn't known yet).
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportProgress {
    pub phase: ImportPhase,
    pub current: usize,
    pub total: usize,
}
