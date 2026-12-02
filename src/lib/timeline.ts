// Orders clips by when they were shot and groups them into days.
//
// Capture times are deliberately handled as the wall-clock time the camera
// recorded, never converted to the viewer's timezone: a clip shot at 09:00
// in New Zealand belongs to that morning, wherever the project is opened.
// Converting would also be guesswork for times with no offset (common for
// drones and older cameras), since we can't know which zone those were in.
//
// No runtime imports, so this module can run under `node --test` as-is.
import type { Clip, Project, SourceFile } from "../types/project";

export interface CapturedParts {
  /** YYYY-MM-DD as recorded. */
  date: string;
  /** HH:MM:SS as recorded. */
  time: string;
  /** "+13:00", "-07:00", "Z", or null when the camera stored no offset. */
  offset: string | null;
}

export interface TimelineItem {
  clip: Clip;
  source: SourceFile;
  captured: CapturedParts | null;
}

export interface TimelineDay {
  /** YYYY-MM-DD, or UNKNOWN_DAY for clips with no capture time. */
  key: string;
  items: TimelineItem[];
}

export const UNKNOWN_DAY = "unknown";

const CAPTURED_RE =
  /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2}:\d{2})(?:\.\d+)?(Z|[+-]\d{2}:\d{2})?$/;

export function parseCapturedAt(iso: string | null): CapturedParts | null {
  if (!iso) return null;
  const m = CAPTURED_RE.exec(iso);
  if (!m) return null;
  return { date: m[1], time: m[2], offset: m[3] ?? null };
}

/**
 * Sorts every clip by recorded date/time (filename breaks ties) and groups
 * consecutive clips by recorded day. Clips without a capture time go last,
 * in one "unknown" group, sorted by filename.
 */
export function buildTimeline(project: Project): TimelineDay[] {
  const sources = new Map(project.sourceFiles.map((s) => [s.id, s]));
  const items: TimelineItem[] = [];
  for (const clip of project.clips) {
    const source = sources.get(clip.sourceFileId);
    if (!source) continue; // dangling clip; nothing to show
    items.push({ clip, source, captured: parseCapturedAt(source.capturedAt) });
  }

  items.sort((a, b) => {
    if (a.captured && !b.captured) return -1;
    if (!a.captured && b.captured) return 1;
    if (a.captured && b.captured) {
      const ka = `${a.captured.date}T${a.captured.time}`;
      const kb = `${b.captured.date}T${b.captured.time}`;
      if (ka !== kb) return ka < kb ? -1 : 1;
    }
    return a.source.filename.localeCompare(b.source.filename, undefined, { numeric: true });
  });

  const days: TimelineDay[] = [];
  for (const item of items) {
    const key = item.captured?.date ?? UNKNOWN_DAY;
    const last = days[days.length - 1];
    if (last && last.key === key) last.items.push(item);
    else days.push({ key, items: [item] });
  }
  return days;
}

/** "Tue, 10 Dec 2024" style heading for a YYYY-MM-DD key. */
export function formatDayHeading(key: string, locale?: string): string {
  if (key === UNKNOWN_DAY) return "Unknown date";
  const [y, m, d] = key.split("-").map(Number);
  // Built and formatted in UTC purely so the viewer's timezone can't shift
  // the calendar date; the date itself is the recorded local date.
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString(locale, {
    timeZone: "UTC",
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

/** "09:05" from recorded parts. */
export function formatClockTime(parts: CapturedParts | null): string {
  return parts ? parts.time.slice(0, 5) : "—";
}
