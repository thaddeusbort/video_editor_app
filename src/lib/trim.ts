// Trimming: the parts of a clip that are kept, as a sorted list of
// non-overlapping `InOutRange`s in seconds from the start of the file.
// A clip with one range covering the whole file is untrimmed.
//
// Operations work on the range under the playhead, like a simple editor:
//   I  - keep from here: trims the start of the range under the playhead,
//        or, in a cut-out gap, extends the next range back to here
//   O  - keep until here: trims the end, or extends the previous range
//   S  - split the range under the playhead in two
//   Delete - remove the range under the playhead (never the last one;
//        reject the clip instead)
//
// All functions return new arrays and never mutate their input.
// No runtime imports, so this module can run under `node --test` as-is.
import type { InOutRange, Project } from "../types/project";

/** Shortest range kept; anything smaller would be an invisible sliver. */
export const MIN_RANGE_SECONDS = 0.1;

const round = (t: number) => Math.round(t * 1000) / 1000;

/**
 * Cleans up stored ranges: clamps to [0, duration], drops slivers, sorts and
 * merges overlaps. A missing or zero-length placeholder (written when the
 * duration was unknown at import) becomes the whole clip.
 */
export function normalizeRanges(ranges: InOutRange[], duration: number): InOutRange[] {
  const clean = ranges
    .map((r) => ({
      startSeconds: round(Math.max(0, Math.min(r.startSeconds, duration))),
      endSeconds: round(Math.max(0, Math.min(r.endSeconds, duration))),
    }))
    .filter((r) => r.endSeconds - r.startSeconds >= MIN_RANGE_SECONDS)
    .sort((a, b) => a.startSeconds - b.startSeconds);
  const merged: InOutRange[] = [];
  for (const r of clean) {
    const last = merged[merged.length - 1];
    if (last && r.startSeconds <= last.endSeconds) {
      last.endSeconds = Math.max(last.endSeconds, r.endSeconds);
    } else {
      merged.push({ ...r });
    }
  }
  return merged.length > 0 ? merged : [{ startSeconds: 0, endSeconds: round(duration) }];
}

export function isTrimmed(ranges: InOutRange[], duration: number): boolean {
  const n = normalizeRanges(ranges, duration);
  return !(n.length === 1 && n[0].startSeconds === 0 && n[0].endSeconds >= round(duration) - 0.001);
}

export function keptSeconds(ranges: InOutRange[]): number {
  return ranges.reduce((sum, r) => sum + Math.max(0, r.endSeconds - r.startSeconds), 0);
}

/** Index of the range containing `t` (ends inclusive), or -1 in a gap. */
export function rangeIndexAt(ranges: InOutRange[], t: number): number {
  return ranges.findIndex((r) => t >= r.startSeconds && t <= r.endSeconds);
}

/** I: keep from `t`. */
export function setInPoint(ranges: InOutRange[], t: number, duration: number): InOutRange[] {
  const rs = normalizeRanges(ranges, duration);
  t = round(Math.max(0, Math.min(t, duration)));
  const i = rangeIndexAt(rs, t);
  if (i >= 0) {
    if (rs[i].endSeconds - t < MIN_RANGE_SECONDS) return rs; // would vanish
    rs[i] = { ...rs[i], startSeconds: t };
    return rs;
  }
  const next = rs.findIndex((r) => r.startSeconds > t);
  if (next >= 0) rs[next] = { ...rs[next], startSeconds: t };
  else if (duration - t >= MIN_RANGE_SECONDS) rs.push({ startSeconds: t, endSeconds: round(duration) });
  return normalizeRanges(rs, duration);
}

/** O: keep until `t`. */
export function setOutPoint(ranges: InOutRange[], t: number, duration: number): InOutRange[] {
  const rs = normalizeRanges(ranges, duration);
  t = round(Math.max(0, Math.min(t, duration)));
  const i = rangeIndexAt(rs, t);
  if (i >= 0) {
    if (t - rs[i].startSeconds < MIN_RANGE_SECONDS) return rs;
    rs[i] = { ...rs[i], endSeconds: t };
    return rs;
  }
  let prev = -1;
  rs.forEach((r, k) => {
    if (r.endSeconds < t) prev = k;
  });
  if (prev >= 0) rs[prev] = { ...rs[prev], endSeconds: t };
  else if (t >= MIN_RANGE_SECONDS) rs.unshift({ startSeconds: 0, endSeconds: t });
  return normalizeRanges(rs, duration);
}

/**
 * S: splits the range under `t` into two, leaving a hair-thin cut so they
 * stay separate ranges (removing one later cuts out exactly that part).
 */
export function splitAt(ranges: InOutRange[], t: number, duration: number): InOutRange[] {
  const rs = normalizeRanges(ranges, duration);
  t = round(t);
  const i = rangeIndexAt(rs, t);
  if (i < 0) return rs;
  const r = rs[i];
  if (t - r.startSeconds < MIN_RANGE_SECONDS || r.endSeconds - t < MIN_RANGE_SECONDS) return rs;
  rs.splice(i, 1, { startSeconds: r.startSeconds, endSeconds: t }, { startSeconds: round(t + 0.001), endSeconds: r.endSeconds });
  return rs;
}

/** Delete: removes the range under `t`, unless it's the only one left. */
export function removeRangeAt(ranges: InOutRange[], t: number, duration: number): InOutRange[] {
  const rs = normalizeRanges(ranges, duration);
  const i = rangeIndexAt(rs, t);
  if (i < 0 || rs.length === 1) return rs;
  rs.splice(i, 1);
  return rs;
}

/**
 * Drag one edge of a range to `t`, kept between its neighbours and at least
 * MIN_RANGE_SECONDS long.
 */
export function moveEdge(
  ranges: InOutRange[],
  index: number,
  edge: "start" | "end",
  t: number,
  duration: number,
): InOutRange[] {
  const rs = normalizeRanges(ranges, duration);
  const r = rs[index];
  if (!r) return rs;
  if (edge === "start") {
    const lo = index > 0 ? rs[index - 1].endSeconds + 0.001 : 0;
    const hi = r.endSeconds - MIN_RANGE_SECONDS;
    rs[index] = { ...r, startSeconds: round(Math.max(lo, Math.min(t, hi))) };
  } else {
    const lo = r.startSeconds + MIN_RANGE_SECONDS;
    const hi = index < rs.length - 1 ? rs[index + 1].startSeconds - 0.001 : duration;
    rs[index] = { ...r, endSeconds: round(Math.max(lo, Math.min(t, hi))) };
  }
  return rs;
}

/**
 * Where playback should be at `t` when skipping cut-out parts: `t` itself
 * inside a range, the start of the next range in a gap, or null after the
 * last range (stop).
 */
export function playablePosition(ranges: InOutRange[], t: number): number | null {
  if (rangeIndexAt(ranges, t) >= 0) return t;
  const next = ranges.find((r) => r.startSeconds > t);
  return next ? next.startSeconds : null;
}

/** Sets a clip's ranges; the same project back if nothing changed. */
export function setClipRanges(project: Project, clipId: string, ranges: InOutRange[]): Project {
  const clip = project.clips.find((c) => c.id === clipId);
  if (!clip || sameRanges(clip.inOutRanges, ranges)) return project;
  return {
    ...project,
    clips: project.clips.map((c) => (c.id === clipId ? { ...c, inOutRanges: ranges } : c)),
  };
}

function sameRanges(a: InOutRange[], b: InOutRange[]): boolean {
  return (
    a.length === b.length &&
    a.every((r, i) => r.startSeconds === b[i].startSeconds && r.endSeconds === b[i].endSeconds)
  );
}

export type TrimAction = "in" | "out" | "split" | "remove";

/** How each action is named in undo/redo messages. */
export const TRIM_ACTION_LABELS: Record<TrimAction, string> = {
  in: "Set in point",
  out: "Set out point",
  split: "Split clip",
  remove: "Cut part",
};

/** Applies a keyboard/button trim action at playhead `t`. */
export function applyTrimAction(
  action: TrimAction,
  ranges: InOutRange[],
  t: number,
  duration: number,
): InOutRange[] {
  switch (action) {
    case "in":
      return setInPoint(ranges, t, duration);
    case "out":
      return setOutPoint(ranges, t, duration);
    case "split":
      return splitAt(ranges, t, duration);
    case "remove":
      return removeRangeAt(ranges, t, duration);
  }
}
