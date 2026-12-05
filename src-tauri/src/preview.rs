//! Video playback support for the preview player.
//!
//! The player first tries the original file. The webview can't play every
//! format cameras record (HEVC on many Windows/Linux machines, AVI, MTS...),
//! so for those it asks for a *preview copy*: a 720p H.264/AAC MP4 made with
//! FFmpeg, cached in the app data dir by content hash like thumbnails.
//!
//! Access is deliberately narrow: the webview may only read the exact video
//! files of the open project (granted on import/open), never arbitrary
//! paths, and previews can only be made of those same files.

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, Runtime};
use tauri_plugin_shell::process::CommandEvent;
use tauri_plugin_shell::ShellExt;

use crate::models::Project;

/// Event emitted while a preview copy is being made. Mirrored in
/// `src/lib/api.ts`.
pub const PREVIEW_PROGRESS_EVENT: &str = "preview-progress";

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PreviewProgress {
    pub hash: String,
    /// 0..=1, or None when the clip's duration is unknown.
    pub fraction: Option<f64>,
}

/// Video files the webview has been allowed to read (and make previews of).
#[derive(Default)]
pub struct MediaAccess(pub Mutex<HashSet<String>>);

/// One async lock per content hash, so two requests for the same preview
/// wait for a single FFmpeg run instead of both writing the same file.
#[derive(Default)]
pub struct PreviewLocks(Mutex<HashMap<String, Arc<tauri::async_runtime::Mutex<()>>>>);

/// Lets the webview play the project's video files: adds each to the
/// asset-protocol scope (exact files, not folders) and to `MediaAccess`.
pub fn grant_project_media<R: Runtime>(app: &AppHandle<R>, project: &Project) {
    let scope = app.asset_protocol_scope();
    let access = app.state::<MediaAccess>();
    let mut allowed = access.0.lock().unwrap();
    for source in &project.source_files {
        if allowed.insert(source.path.clone()) {
            let _ = scope.allow_file(&source.path);
        }
    }
}

pub fn preview_dir<R: Runtime>(app: &AppHandle<R>) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("failed to resolve app data directory: {e}"))?;
    Ok(dir.join("previews"))
}

/// Content hashes are 16 lowercase hex chars (see hashing.rs). Checked
/// because the hash becomes a file name: nothing else may reach the path.
pub fn is_valid_hash(hash: &str) -> bool {
    hash.len() == 16 && hash.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

/// FFmpeg arguments for a preview copy: first video and (if any) audio
/// stream only - drones add telemetry streams an MP4 can't hold - scaled
/// to at most 720 lines, 8-bit H.264 + AAC, with the index at the front so
/// playback can start before the whole file is read. `background` limits
/// decoding and encoding to two threads each, so copies made in the
/// background don't starve the app or a preview the user is waiting for.
pub fn ffmpeg_args(input: &Path, output: &Path, background: bool) -> Vec<String> {
    let threads: &[&str] = if background { &["-threads", "2"] } else { &[] };
    [
        &["-y", "-hide_banner", "-nostats", "-progress", "pipe:1"][..],
        threads,
        &["-i", &input.to_string_lossy()],
        threads,
    ]
    .concat()
    .into_iter()
    .chain([
        "-map", "0:v:0", "-map", "0:a:0?",
        "-vf", "scale=-2:'min(720,ih)'",
        "-c:v", "libx264", "-preset", "veryfast", "-crf", "26", "-pix_fmt", "yuv420p",
        "-c:a", "aac", "-b:a", "128k", "-ac", "2",
        "-movflags", "+faststart", "-f", "mp4",
        &output.to_string_lossy(),
    ])
    .map(|s| s.to_string())
    .collect()
}

/// Returns the cached preview copy of `video_path`, making it first if
/// needed. Emits `PREVIEW_PROGRESS_EVENT` while FFmpeg runs.
pub async fn prepare<R: Runtime>(
    app: &AppHandle<R>,
    locks: &PreviewLocks,
    video_path: &str,
    hash: &str,
    duration_seconds: Option<f64>,
    background: bool,
) -> Result<PathBuf, String> {
    if !is_valid_hash(hash) {
        return Err("invalid content hash".into());
    }
    if !app.state::<MediaAccess>().0.lock().unwrap().contains(video_path) {
        return Err("this file isn't part of the open project".into());
    }

    let lock = locks
        .0
        .lock()
        .unwrap()
        .entry(hash.to_string())
        .or_default()
        .clone();
    let _guard = lock.lock().await;

    let dir = preview_dir(app)?;
    let out = dir.join(format!("{hash}.mp4"));
    if out.exists() {
        return Ok(out);
    }
    std::fs::create_dir_all(&dir).map_err(|e| format!("failed to create {}: {e}", dir.display()))?;
    // Written under a temporary name and renamed when complete, so an
    // interrupted run never leaves a truncated file that looks finished.
    let partial = dir.join(format!("{hash}.partial.mp4"));

    let (mut rx, _child) = app
        .shell()
        .sidecar("ffmpeg")
        .map_err(|e| format!("failed to prepare ffmpeg sidecar: {e}"))?
        .args(ffmpeg_args(Path::new(video_path), &partial, background))
        .spawn()
        .map_err(|e| format!("failed to run ffmpeg: {e}"))?;

    let emit = |fraction: Option<f64>| {
        let _ = app.emit(PREVIEW_PROGRESS_EVENT, PreviewProgress { hash: hash.to_string(), fraction });
    };
    emit(duration_seconds.map(|_| 0.0));

    let mut stderr_tail: Vec<String> = Vec::new();
    let mut exit_code = None;
    while let Some(event) = rx.recv().await {
        match event {
            CommandEvent::Stdout(line) => {
                let line = String::from_utf8_lossy(&line);
                if let (Some(us), Some(total)) = (progress_micros(&line), duration_seconds) {
                    if total > 0.0 {
                        emit(Some((us as f64 / 1e6 / total).clamp(0.0, 1.0)));
                    }
                }
            }
            CommandEvent::Stderr(line) => {
                stderr_tail.push(String::from_utf8_lossy(&line).trim_end().to_string());
                if stderr_tail.len() > 8 {
                    stderr_tail.remove(0);
                }
            }
            CommandEvent::Terminated(status) => exit_code = status.code,
            _ => {}
        }
    }

    if exit_code == Some(0) && partial.exists() {
        std::fs::rename(&partial, &out).map_err(|e| format!("failed to save preview: {e}"))?;
        emit(Some(1.0));
        Ok(out)
    } else {
        let _ = std::fs::remove_file(&partial);
        Err(format!(
            "ffmpeg couldn't make a preview (exit code {exit_code:?}): {}",
            stderr_tail.join(" | ")
        ))
    }
}

/// Reads `out_time_us=` (or the misleadingly named `out_time_ms=`, which is
/// also microseconds) from an FFmpeg `-progress` line.
fn progress_micros(line: &str) -> Option<u64> {
    let line = line.trim();
    line.strip_prefix("out_time_us=")
        .or_else(|| line.strip_prefix("out_time_ms="))
        .and_then(|v| v.parse().ok())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hash_must_be_a_plain_16_char_hex_name() {
        assert!(is_valid_hash("3036c0451fd1881c"));
        for bad in ["", "3036c0451fd1881", "../../etc/passwd", "3036C0451FD1881C", "3036c0451fd1881z"] {
            assert!(!is_valid_hash(bad), "{bad}");
        }
    }

    #[test]
    fn progress_lines_are_parsed() {
        assert_eq!(progress_micros("out_time_us=2500000"), Some(2_500_000));
        assert_eq!(progress_micros("out_time_ms=2500000\n"), Some(2_500_000));
        assert_eq!(progress_micros("out_time_us=N/A"), None);
        assert_eq!(progress_micros("frame=10"), None);
    }

    #[test]
    fn ffmpeg_args_keep_paths_as_single_arguments() {
        let args = ffmpeg_args(Path::new("/v/My Trip/clip 1.mov"), Path::new("/c/abc.partial.mp4"), false);
        assert!(args.contains(&"/v/My Trip/clip 1.mov".to_string()));
        assert_eq!(args.last().map(String::as_str), Some("/c/abc.partial.mp4"));
        assert!(!args.contains(&"-threads".to_string()));
    }

    #[test]
    fn background_copies_limit_threads_for_decoding_and_encoding() {
        let args = ffmpeg_args(Path::new("/v/a.mov"), Path::new("/c/a.mp4"), true);
        let input = args.iter().position(|a| a == "-i").unwrap();
        assert_eq!(&args[input - 2..input], ["-threads", "2"], "decoder threads before -i");
        assert_eq!(&args[input + 2..input + 4], ["-threads", "2"], "encoder threads after the input"); 
    }
}
