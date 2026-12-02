// Keep/reject edits and the totals shown while culling. Pure functions over
// the project; the app keeps the project in memory and saves it via Rust.
//
// No runtime imports, so this module can run under `node --test` as-is.
import type { Clip, Project } from "../types/project";

/** Returns a copy of the project with one clip's `include` flag set. */
export function setClipInclude(project: Project, clipId: string, include: boolean): Project {
  return {
    ...project,
    clips: project.clips.map((c) => (c.id === clipId && c.include !== include ? { ...c, include } : c)),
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
