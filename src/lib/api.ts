// Thin typed wrappers around the Tauri commands. The frontend never touches
// the filesystem, exiftool, or ffmpeg directly — everything goes through Rust.
import { invoke } from "@tauri-apps/api/core";
import type { ImportOutcome, Project } from "../types/project";

export function importFolder(folderPath: string): Promise<ImportOutcome> {
  return invoke("import_folder", { folderPath });
}

/** Saves the project and returns it with `modifiedAt` updated. */
export function saveProject(project: Project, path: string): Promise<Project> {
  return invoke("save_project", { project, path });
}

export function loadProject(path: string): Promise<Project> {
  return invoke("load_project", { path });
}

export function getSupportedExtensions(): Promise<string[]> {
  return invoke("get_supported_extensions");
}

/** Most-recently opened or saved project files, newest first. */
export function getRecentProjects(): Promise<string[]> {
  return invoke("get_recent_projects");
}

/** Records an opened/saved project; returns the updated list. */
export function addRecentProject(path: string): Promise<string[]> {
  return invoke("add_recent_project", { path });
}

export function removeRecentProject(path: string): Promise<string[]> {
  return invoke("remove_recent_project", { path });
}

export function clearRecentProjects(): Promise<string[]> {
  return invoke("clear_recent_projects");
}

/** Event emitted while a preview copy is made. Mirrors preview.rs. */
export const PREVIEW_PROGRESS_EVENT = "preview-progress";

export interface PreviewProgress {
  hash: string;
  /** 0..1, or null when the clip's duration is unknown. */
  fraction: number | null;
}

/**
 * Path of a 720p H.264 preview copy of one of the open project's videos,
 * made with FFmpeg on first request and cached by content hash.
 */
export function preparePreview(
  path: string,
  hash: string,
  durationSeconds: number | null,
  background = false,
): Promise<string> {
  return invoke("prepare_preview", { path, hash, durationSeconds, background });
}
