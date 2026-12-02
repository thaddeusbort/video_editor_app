// Data model for the project file. Kept in sync by hand with the Rust structs
// in `src-tauri/src/models.rs` — field names/shapes must match exactly since
// they cross the IPC boundary as plain JSON (serde uses camelCase on the wire).

/**
 * Bump this whenever the shape of `Project` (or anything nested in it)
 * changes in a way that isn't purely additive-and-optional. Mirrors
 * `SCHEMA_VERSION` in models.rs; `load_project` (Rust) upgrades older files
 * via migrations.rs, so the frontend only ever sees the current version.
 *
 * History: 1 = initial; 2 = added `Project.devices`;
 * 3 = added `Device.clockOffsetSeconds`.
 */
export const SCHEMA_VERSION = 3;

export interface GpsCoord {
  lat: number;
  lon: number;
}

export interface InOutRange {
  startSeconds: number;
  endSeconds: number;
}

export interface ManualOverrides {
  /**
   * Capture time set by hand (wall-clock ISO 8601, like `capturedAt`).
   * Takes precedence over metadata and the device's clock offset.
   */
  capturedAt: string | null;
  make: string | null;
  model: string | null;
}

export interface SourceFile {
  id: string;
  path: string;
  /** Partial content hash — see hashing.rs for why this isn't a full SHA. */
  hash: string;
  filename: string;
  durationSeconds: number | null;
  make: string | null;
  model: string | null;
  /** ISO 8601, with timezone offset when ExifTool provided one. */
  capturedAt: string | null;
  gps: GpsCoord | null;
  width: number | null;
  height: number | null;
  fps: number | null;
  /** Absolute path into the thumbnail cache; null if extraction failed. */
  thumbnailPath: string | null;
  /** Full ExifTool JSON blob for this file, untouched, for tags we haven't mapped yet. */
  rawMetadata: unknown;
}

export interface Clip {
  id: string;
  sourceFileId: string;
  inOutRanges: InOutRange[];
  include: boolean;
  /** `Device.id` this clip was shot on; null = unknown. */
  deviceNicknameId: string | null;
  manualOverrides: ManualOverrides | null;
}

export interface Project {
  schemaVersion: number;
  createdAt: string;
  modifiedAt: string;
  sourceFiles: SourceFile[];
  clips: Clip[];
  devices: Device[];
}

/** A camera, phone or drone that shot clips in this project. */
export interface Device {
  id: string;
  /** Display name, e.g. "Drone" or "Sam's phone". Editable. */
  nickname: string;
  /**
   * Make/model the device was detected from, used to put newly imported
   * clips on it. Both null for devices added by hand.
   */
  make: string | null;
  model: string | null;
  /**
   * Correction for this device's clock, added to the metadata capture time
   * of each of its clips (e.g. +13h for a drone recording UTC in New
   * Zealand). Not applied to clips whose time was set by hand.
   */
  clockOffsetSeconds: number;
}

/** Per-file diagnostic from an import run. Not persisted in the project file. */
export interface ImportFileError {
  path: string;
  message: string;
}

/** Return type of the `import_folder` command. */
export interface ImportOutcome {
  project: Project;
  errors: ImportFileError[];
}

/** Event `import_folder` emits while it works. Mirrors `IMPORT_PROGRESS_EVENT` in models.rs. */
export const IMPORT_PROGRESS_EVENT = "import-progress";

/** Import stages, in the order they run. */
export type ImportPhase = "scanning" | "hashing" | "metadata" | "thumbnails";

/** Payload of `IMPORT_PROGRESS_EVENT`; `total` is 0 while scanning. */
export interface ImportProgress {
  phase: ImportPhase;
  current: number;
  total: number;
}
