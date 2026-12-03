//! ExifTool integration: batch invocation + the tag -> field mapping.
//!
//! This is the one place that knows which ExifTool tags feed which
//! `SourceFile` field. If you need to map an additional tag (or change a
//! fallback order), this is the only file that should need editing.

use std::collections::HashMap;
use std::path::{Path, PathBuf};

use serde_json::Value;
use tauri::AppHandle;
use tauri_plugin_shell::ShellExt;

use crate::models::{GpsCoord, Project};

/// Number of files per `exiftool` invocation. ExifTool is called in batch
/// mode (one process for many files) because spawning it per-file is slow -
/// but very large imports are chunked so we don't build an unreasonably
/// long argument list.
const BATCH_SIZE: usize = 200;

/// Tag fallback order, tried top-to-bottom.
///
/// We always invoke ExifTool with `-G0`, which prefixes *every* tag name
/// with its group (e.g. `QuickTime:ImageWidth`, not just `ImageWidth`) -
/// confirmed against real `exiftool -json -n -G0` output, not assumed. Each
/// list below tries the group(s) that actually produce that tag for common
/// video containers first, then falls back to the bare name in case a build
/// of ExifTool ever emits it unprefixed.
mod tags {
    pub const CAPTURED_AT: &[&str] = &[
        "QuickTime:CreationDate", // has a timezone offset when the device recorded one
        "QuickTime:CreateDate",
        "EXIF:DateTimeOriginal",
        "CreationDate",
        "CreateDate",
        "DateTimeOriginal",
    ];
    // QuickTime:Make/Model cover Apple (Keys) and older DJI drones (the
    // non-standard ©mdl atom). Android phones write com.android.* keys,
    // which ExifTool names AndroidManufacturer/AndroidModel. Some action
    // and 360 cameras use XMP tiff:Make/Model. (All verified against real
    // `exiftool -json -n -G0` output.)
    pub const MAKE: &[&str] = &[
        "QuickTime:Make",
        "QuickTime:AndroidManufacturer",
        "EXIF:Make",
        "XMP:Make",
        "Make",
    ];
    pub const MODEL: &[&str] = &[
        "QuickTime:Model",
        "QuickTime:AndroidModel",
        "EXIF:Model",
        "XMP:Model",
        "Model",
    ];
    /// Last resort when no make/model tag exists at all: current DJI drones
    /// and cameras write no Make/Model, but reportedly name the product in
    /// the Encoder tag. Only used when it starts with "DJI", so ordinary
    /// encoder strings (e.g. ffmpeg's "Lavf60.16.100") are never mistaken
    /// for a device. See `dji_encoder_device`.
    pub const ENCODER: &[&str] = &["QuickTime:Encoder"];
    pub const GPS_LAT: &[&str] = &["Composite:GPSLatitude", "GPSLatitude"];
    pub const GPS_LON: &[&str] = &["Composite:GPSLongitude", "GPSLongitude"];
    pub const DURATION: &[&str] = &[
        "QuickTime:Duration",
        "QuickTime:MediaDuration",
        "Duration",
        "MediaDuration",
    ];
    /// Numbered per-track fallback (e.g. `Track1:Duration`) tried only if
    /// none of the tags above were present.
    pub const DURATION_TRACK_SUFFIX: &str = "Duration";
    pub const WIDTH: &[&str] = &[
        "QuickTime:ImageWidth",
        "EXIF:ImageWidth",
        "QuickTime:SourceImageWidth",
        "ImageWidth",
    ];
    pub const HEIGHT: &[&str] = &[
        "QuickTime:ImageHeight",
        "EXIF:ImageHeight",
        "QuickTime:SourceImageHeight",
        "ImageHeight",
    ];
    pub const FPS: &[&str] = &["QuickTime:VideoFrameRate", "VideoFrameRate", "FrameRate"];
}

pub struct ExtractedFields {
    pub duration_seconds: Option<f64>,
    pub make: Option<String>,
    pub model: Option<String>,
    pub captured_at: Option<String>,
    pub gps: Option<GpsCoord>,
    pub width: Option<u32>,
    pub height: Option<u32>,
    pub fps: Option<f64>,
}

/// Runs `exiftool -json -n -G0` over all paths (chunked) and returns each
/// input path's raw JSON metadata object, keyed by that same input path.
/// Paths ExifTool couldn't read at all simply won't have an entry.
/// `on_progress` is called after each batch with the number of files done.
pub async fn run_exiftool_batch(
    app: &AppHandle,
    paths: &[PathBuf],
    mut on_progress: impl FnMut(usize),
) -> Result<HashMap<PathBuf, Value>, String> {
    let mut results = HashMap::new();
    let mut done = 0;

    for chunk in paths.chunks(BATCH_SIZE) {
        // ExifTool reports each file under its own spelling of the path
        // (`SourceFile`), so look the input path back up by that spelling.
        let by_source_key: HashMap<String, &PathBuf> = chunk
            .iter()
            .map(|p| (source_file_key(&p.to_string_lossy(), cfg!(windows)), p))
            .collect();

        // File names go in a UTF-8 argfile (`-@`) rather than on the command
        // line: on Windows, command-line file names are converted to the
        // system code page, which mangles non-ASCII names (e.g. "Māori"),
        // and the command line has a ~32K character limit. One argument per
        // line; ExifTool strips leading whitespace and skips lines starting
        // with '#', neither of which an absolute path can start with.
        let argfile = TempArgFile::write(chunk)?;
        let args: Vec<String> = vec![
            "-json".into(),
            "-n".into(),  // numeric output (decimal GPS, seconds, etc.)
            "-G0".into(), // group-prefix tag names, e.g. "QuickTime:CreateDate"
            "-charset".into(),
            "filename=utf8".into(), // the argfile is UTF-8
            "-@".into(),
            argfile.path.to_string_lossy().into_owned(),
        ];

        let output = app
            .shell()
            .sidecar("exiftool")
            .map_err(|e| format!("failed to prepare exiftool sidecar: {e}"))?
            .args(args)
            .output()
            .await
            .map_err(|e| format!("failed to run exiftool: {e}"))?;
        drop(argfile);

        let stdout = String::from_utf8_lossy(&output.stdout);
        if stdout.trim().is_empty() {
            // ExifTool always prints a JSON array for files it was given, so
            // empty output means the process itself failed to start - e.g.
            // the Windows launcher couldn't find its `exiftool_files` folder.
            return Err(format!(
                "exiftool failed to start (exit code {:?}). Check the sidecar \
                 setup in the README (on Windows, `exiftool_files` must sit next \
                 to `exiftool.exe`). stderr: {}",
                output.status.code(),
                String::from_utf8_lossy(&output.stderr).trim()
            ));
        }
        let parsed: Vec<Value> = serde_json::from_str(&stdout).map_err(|e| {
            format!(
                "exiftool produced unparseable output ({e}); stderr: {}",
                String::from_utf8_lossy(&output.stderr)
            )
        })?;

        for entry in parsed {
            let input_path = entry
                .get("SourceFile")
                .and_then(|v| v.as_str())
                .and_then(|sf| by_source_key.get(&source_file_key(sf, cfg!(windows))));
            if let Some(input_path) = input_path {
                results.insert((*input_path).clone(), entry);
            }
        }

        done += chunk.len();
        on_progress(done);
    }

    Ok(results)
}

/// Normalizes a path to the form ExifTool reports it in `SourceFile`.
/// On Windows, ExifTool rewrites every input path to use forward slashes
/// (`tr/\\/\//` on all file arguments in the `exiftool` script), so
/// `D:\Videos\a.mp4` comes back as `D:/Videos/a.mp4`. Elsewhere a backslash
/// is an ordinary filename character and is left alone. `windows` is a
/// parameter (not `cfg!`) only so both behaviors can be unit tested.
fn source_file_key(path: &str, windows: bool) -> String {
    if windows {
        path.replace('\\', "/")
    } else {
        path.to_string()
    }
}

/// A UTF-8 ExifTool argfile listing one path per line, deleted on drop.
struct TempArgFile {
    path: PathBuf,
}

impl TempArgFile {
    fn write(paths: &[PathBuf]) -> Result<Self, String> {
        let path = std::env::temp_dir().join(format!("exiftool-args-{}.txt", uuid::Uuid::new_v4()));
        let mut contents = String::new();
        for p in paths {
            contents.push_str(&p.to_string_lossy());
            contents.push('\n');
        }
        std::fs::write(&path, contents)
            .map_err(|e| format!("failed to write exiftool argfile '{}': {e}", path.display()))?;
        Ok(Self { path })
    }
}

impl Drop for TempArgFile {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.path);
    }
}

/// Maps a raw ExifTool JSON object to the subset of fields we track on
/// `SourceFile`. Missing tags simply yield `None` - a file with no metadata
/// at all still imports successfully, just with null fields.
pub fn extract_fields(raw: &Value) -> ExtractedFields {
    let make_model = match (find_string(raw, tags::MAKE), find_string(raw, tags::MODEL)) {
        (None, None) => dji_encoder_device(raw),
        found => found,
    };
    let lat = find_f64(raw, tags::GPS_LAT);
    let lon = find_f64(raw, tags::GPS_LON);

    ExtractedFields {
        duration_seconds: find_duration_seconds(raw),
        make: make_model.0,
        model: make_model.1,
        captured_at: find_string(raw, tags::CAPTURED_AT)
            .and_then(|raw_date| exiftool_date_to_iso8601(&raw_date)),
        gps: match (lat, lon) {
            (Some(lat), Some(lon)) => Some(GpsCoord { lat, lon }),
            _ => None,
        },
        width: find_f64(raw, tags::WIDTH).map(|v| v as u32),
        height: find_f64(raw, tags::HEIGHT).map(|v| v as u32),
        fps: find_f64(raw, tags::FPS),
    }
}

/// ("DJI", "Mini4 Pro") from an Encoder value like "DJI Mini4 Pro" or
/// "DJIMini4Pro"; (None, None) unless the value starts with "DJI".
fn dji_encoder_device(raw: &Value) -> (Option<String>, Option<String>) {
    let Some(encoder) = find_string(raw, tags::ENCODER) else {
        return (None, None);
    };
    let encoder = encoder.trim();
    // `get` rather than indexing: byte 3 may fall inside a multi-byte char.
    match encoder.get(..3) {
        Some(prefix) if prefix.eq_ignore_ascii_case("DJI") => {}
        _ => return (None, None),
    }
    let model = encoder[3..].trim_start_matches([' ', '_', '-', '.']).trim();
    let model = (!model.is_empty()).then(|| model.to_string());
    (Some("DJI".to_string()), model)
}

/// Re-reads make/model from the stored raw metadata for source files that
/// have neither, so improvements to the tag mapping above also reach
/// projects imported before them, without a re-import (which would lose
/// culling work). Returns the ids of the source files that gained one.
pub fn refresh_device_fields(project: &mut Project) -> Vec<String> {
    let mut refreshed = Vec::new();
    for source in &mut project.source_files {
        if source.make.is_some() || source.model.is_some() {
            continue;
        }
        let fields = extract_fields(&source.raw_metadata);
        if fields.make.is_some() || fields.model.is_some() {
            source.make = fields.make;
            source.model = fields.model;
            refreshed.push(source.id.clone());
        }
    }
    refreshed
}

fn find_duration_seconds(raw: &Value) -> Option<f64> {
    find_f64(raw, tags::DURATION).or_else(|| {
        // Fall back to any numbered track duration, e.g. "Track1:Duration".
        raw.as_object()?
            .iter()
            .find(|(k, _)| k.ends_with(&format!(":{}", tags::DURATION_TRACK_SUFFIX)))
            .and_then(|(_, v)| as_f64(v))
    })
}

fn find_value<'a>(raw: &'a Value, candidates: &[&str]) -> Option<&'a Value> {
    let obj = raw.as_object()?;
    candidates.iter().find_map(|key| obj.get(*key))
}

fn find_string(raw: &Value, candidates: &[&str]) -> Option<String> {
    find_value(raw, candidates).map(|v| match v {
        Value::String(s) => s.clone(),
        other => other.to_string(),
    })
}

fn find_f64(raw: &Value, candidates: &[&str]) -> Option<f64> {
    find_value(raw, candidates).and_then(as_f64)
}

fn as_f64(v: &Value) -> Option<f64> {
    match v {
        Value::Number(n) => n.as_f64(),
        Value::String(s) => s.parse().ok(),
        _ => None,
    }
}

/// Converts ExifTool's `YYYY:MM:DD HH:MM:SS[.ff][+-]HH:MM` date format to
/// proper ISO 8601 (`YYYY-MM-DDTHH:MM:SS[+-]HH:MM`). ExifTool doesn't emit
/// ISO 8601 directly, but the only difference is the date separator and the
/// space between date and time, so a straight reformat (no calendar math)
/// is all that's needed - and it avoids pulling in a full date-parsing
/// dependency just for this.
fn exiftool_date_to_iso8601(raw: &str) -> Option<String> {
    let raw = raw.trim();
    if raw.len() < 19 {
        return None;
    }
    let bytes = raw.as_bytes();
    if bytes[4] != b':' || bytes[7] != b':' {
        return None;
    }
    if &raw[0..4] == "0000" {
        return None; // placeholder date some cameras write when clock is unset
    }
    let date_part = format!("{}-{}-{}", &raw[0..4], &raw[5..7], &raw[8..10]);
    let time_and_zone = raw[10..].trim_start();
    Some(format!("{date_part}T{time_and_zone}"))
}

/// The path as stored in `SourceFile::path` and shown to the user.
pub fn path_string(path: &Path) -> String {
    path.to_string_lossy().into_owned()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    // Regression: on Windows every file was reported as "exiftool returned
    // no metadata" because ExifTool reports `D:\a\b.mp4` as `D:/a/b.mp4`.
    #[test]
    fn source_file_key_matches_exiftool_windows_spelling() {
        let ours = source_file_key(r"D:\Videos\2024-12-New-Zealand\DJI_0277.mp4", true);
        let exiftools = source_file_key("D:/Videos/2024-12-New-Zealand/DJI_0277.mp4", true);
        assert_eq!(ours, exiftools);
    }

    #[test]
    fn source_file_key_leaves_backslashes_alone_off_windows() {
        // On Unix a backslash is a legal filename character, and ExifTool
        // doesn't rewrite it there.
        assert_eq!(source_file_key(r"/v/odd\name.mp4", false), r"/v/odd\name.mp4");
    }

    #[test]
    fn argfile_lists_one_utf8_path_per_line_and_is_deleted_on_drop() {
        let paths = vec![
            PathBuf::from("/v/Ōtautahi trip/clip 1.mp4"),
            PathBuf::from("/v/b.mov"),
        ];
        let argfile = TempArgFile::write(&paths).unwrap();
        let written = std::fs::read_to_string(&argfile.path).unwrap();
        assert_eq!(written, "/v/Ōtautahi trip/clip 1.mp4\n/v/b.mov\n");
        let path = argfile.path.clone();
        drop(argfile);
        assert!(!path.exists());
    }

    #[test]
    fn date_reformat_adds_iso_separators() {
        assert_eq!(
            exiftool_date_to_iso8601("2023:08:15 14:23:01-07:00").as_deref(),
            Some("2023-08-15T14:23:01-07:00")
        );
        assert_eq!(
            exiftool_date_to_iso8601("2023:08:15 14:23:01").as_deref(),
            Some("2023-08-15T14:23:01")
        );
    }

    #[test]
    fn date_reformat_rejects_unset_placeholder() {
        assert_eq!(exiftool_date_to_iso8601("0000:00:00 00:00:00"), None);
    }

    #[test]
    fn date_reformat_rejects_garbage() {
        assert_eq!(exiftool_date_to_iso8601("not a date"), None);
    }

    // Real `exiftool -json -n -G0` output for an ffmpeg-generated test clip
    // (captured while building this feature) - exercises the exact key
    // shapes ExifTool actually produces, not a hand-guessed fixture.
    #[test]
    fn extract_fields_maps_real_exiftool_output() {
        let raw = json!({
            "SourceFile": "/tmp/clip_a.mp4",
            "QuickTime:CreateDate": "2023:08:15 21:23:01",
            "QuickTime:Duration": 5,
            "QuickTime:ImageWidth": 320,
            "QuickTime:ImageHeight": 240,
            "QuickTime:VideoFrameRate": 25,
            "Composite:GPSLatitude": 37.77489,
            "Composite:GPSLongitude": -122.41939,
        });

        let fields = extract_fields(&raw);
        assert_eq!(fields.captured_at.as_deref(), Some("2023-08-15T21:23:01"));
        assert_eq!(fields.duration_seconds, Some(5.0));
        assert_eq!(fields.width, Some(320));
        assert_eq!(fields.height, Some(240));
        assert_eq!(fields.fps, Some(25.0));
        let gps = fields.gps.expect("gps should be present");
        assert!((gps.lat - 37.77489).abs() < 1e-6);
        assert!((gps.lon - -122.41939).abs() < 1e-6);
    }

    #[test]
    fn extract_fields_maps_device_make_and_model() {
        // Shape ExifTool reports for an iPhone-recorded QuickTime video.
        let raw = json!({
            "QuickTime:Make": "Apple",
            "QuickTime:Model": "iPhone 13 Pro",
        });
        let fields = extract_fields(&raw);
        assert_eq!(fields.make.as_deref(), Some("Apple"));
        assert_eq!(fields.model.as_deref(), Some("iPhone 13 Pro"));
    }

    #[test]
    fn android_and_xmp_make_model_are_read() {
        // Tag names as real `exiftool -json -n -G0` reports them.
        let android = extract_fields(&json!({
            "QuickTime:AndroidManufacturer": "Google",
            "QuickTime:AndroidModel": "Pixel 8",
        }));
        assert_eq!((android.make.as_deref(), android.model.as_deref()), (Some("Google"), Some("Pixel 8")));
        let xmp = extract_fields(&json!({ "XMP:Make": "Insta360", "XMP:Model": "X3" }));
        assert_eq!((xmp.make.as_deref(), xmp.model.as_deref()), (Some("Insta360"), Some("X3")));
    }

    #[test]
    fn dji_encoder_is_a_last_resort_device_name() {
        let f = |enc: &str| {
            let x = extract_fields(&json!({ "QuickTime:Encoder": enc }));
            (x.make, x.model)
        };
        assert_eq!(f("DJI Mini4 Pro"), (Some("DJI".into()), Some("Mini4 Pro".into())));
        assert_eq!(f("DJIMini4Pro"), (Some("DJI".into()), Some("Mini4Pro".into())));
        assert_eq!(f("dji"), (Some("DJI".into()), None));
        assert_eq!(f("Lavf60.16.100"), (None, None), "ordinary encoders are not devices");
        assert_eq!(f("Ünicode"), (None, None), "multi-byte start must not panic");
        // A real Make/Model always wins over the encoder.
        let x = extract_fields(&json!({ "QuickTime:Model": "FC3582", "QuickTime:Encoder": "DJI X" }));
        assert_eq!((x.make, x.model.as_deref()), (None, Some("FC3582")));
    }

    #[test]
    fn extract_fields_handles_missing_tags_gracefully() {
        // A file exiftool couldn't identify as video at all (e.g. a
        // corrupted/truncated file) - only generic File: tags present.
        let raw = json!({
            "SourceFile": "/tmp/corrupt.mp4",
            "File:FileType": "TXT",
        });

        let fields = extract_fields(&raw);
        assert_eq!(fields.captured_at, None);
        assert_eq!(fields.duration_seconds, None);
        assert_eq!(fields.make, None);
        assert_eq!(fields.model, None);
        assert!(fields.gps.is_none());
        assert_eq!(fields.width, None);
    }

    #[test]
    fn capture_time_prefers_creation_date_over_create_date() {
        let raw = json!({
            "QuickTime:CreationDate": "2024:01:02 03:04:05-05:00",
            "QuickTime:CreateDate": "2024:01:02 08:04:05",
        });
        let fields = extract_fields(&raw);
        assert_eq!(
            fields.captured_at.as_deref(),
            Some("2024-01-02T03:04:05-05:00")
        );
    }

    #[test]
    fn duration_falls_back_to_numbered_track() {
        let raw = json!({
            "Track1:Duration": 12.5,
        });
        let fields = extract_fields(&raw);
        assert_eq!(fields.duration_seconds, Some(12.5));
    }
}
