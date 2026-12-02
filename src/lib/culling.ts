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
  /** Seconds across all clips' in/out ranges. */
  totalSeconds: number;
  /** Seconds across kept clips' in/out ranges - the length of the final cut. */
  keptSeconds: number;
}

/**
 * Counts clips and sums their in/out ranges. Uses the ranges rather than the
 * source duration so the totals stay right once trimming (step 3) exists.
 */
export function cullStats(clips: Clip[]): CullStats {
  const stats: CullStats = { total: 0, kept: 0, totalSeconds: 0, keptSeconds: 0 };
  for (const clip of clips) {
    const seconds = clip.inOutRanges.reduce(
      (sum, r) => sum + Math.max(0, r.endSeconds - r.startSeconds),
      0,
    );
    stats.total += 1;
    stats.totalSeconds += seconds;
    if (clip.include) {
      stats.kept += 1;
      stats.keptSeconds += seconds;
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
