// Keep/reject edits and the totals shown while culling. Pure functions over
// the project; the app keeps the project in memory and saves it via Rust.
//
// No runtime imports, so this module can run under `node --test` as-is.
import type { Clip, Project } from "../types/project";

/**
 * Returns a copy of the project with one clip's `include` flag set, or the
 * same project if it was already set (so callers can detect no-ops).
 */
export function setClipInclude(project: Project, clipId: string, include: boolean): Project {
  if (!project.clips.some((c) => c.id === clipId && c.include !== include)) return project;
  return {
    ...project,
    clips: project.clips.map((c) => (c.id === clipId ? { ...c, include } : c)),
  };
}

export interface CullStats {
  total: number;
  kept: number;
  /** All footage: each clip's full source length. */
  totalSeconds: number;
  /** Kept clips' kept parts (in/out ranges) - the length of the final cut. */
  keptSeconds: number;
}

/**
 * Counts clips and totals their running time. The total is the full length
 * of all footage, the kept figure only the kept parts of kept clips, so
 * together they show how far the trip has been cut down.
 */
export function cullStats(project: Pick<Project, "clips" | "sourceFiles">): CullStats {
  const durations = new Map(project.sourceFiles.map((s) => [s.id, s.durationSeconds]));
  const stats: CullStats = { total: 0, kept: 0, totalSeconds: 0, keptSeconds: 0 };
  for (const clip of project.clips) {
    const keptParts = clip.inOutRanges.reduce(
      (sum, r) => sum + Math.max(0, r.endSeconds - r.startSeconds),
      0,
    );
    stats.total += 1;
    stats.totalSeconds += durations.get(clip.sourceFileId) ?? keptParts;
    if (clip.include) {
      stats.kept += 1;
      stats.keptSeconds += keptParts;
    }
  }
  return stats;
}

export type KeepFilter = "all" | "kept" | "rejected";
/** "all", "unknown" (clips with no device), or a `Device.id`. */
export type DeviceFilter = string;
export const ALL_DEVICES: DeviceFilter = "all";
export const UNKNOWN_DEVICE: DeviceFilter = "unknown";

/** Whether a clip is shown under the current keep and device filters. */
export function clipPassesFilters(clip: Clip, keep: KeepFilter, device: DeviceFilter): boolean {
  if (keep === "kept" && !clip.include) return false;
  if (keep === "rejected" && clip.include) return false;
  if (device === ALL_DEVICES) return true;
  if (device === UNKNOWN_DEVICE) return clip.deviceNicknameId === null;
  return clip.deviceNicknameId === device;
}
