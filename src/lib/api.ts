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
