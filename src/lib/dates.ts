// Capture-time handling: parsing recorded times, device clock offsets, and
// dates set by hand.
//
// All times are wall-clock times as the camera recorded them ("09:00 in New
// Zealand"), never converted to the viewer's timezone. Arithmetic is done in
// UTC purely as a calendar calculator, so no daylight-saving rules of the
// machine running the app can creep in.
//
// No runtime imports, so this module can run under `node --test` as-is.
import type { Clip, Device, Project, SourceFile } from "../types/project";

export interface CapturedParts {
  /** YYYY-MM-DD as recorded. */
  date: string;
  /** HH:MM:SS as recorded. */
  time: string;
  /** "+13:00", "-07:00", "Z", or null when the camera stored no offset. */
  offset: string | null;
}

const CAPTURED_RE =
  /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2}:\d{2})(?:\.\d+)?(Z|[+-]\d{2}:\d{2})?$/;

export function parseCapturedAt(iso: string | null | undefined): CapturedParts | null {
  if (!iso) return null;
  const m = CAPTURED_RE.exec(iso);
  if (!m) return null;
  return { date: m[1], time: m[2], offset: m[3] ?? null };
}

export function formatCapturedParts(p: CapturedParts): string {
  return `${p.date}T${p.time}${p.offset ?? ""}`;
}

/** Moves a recorded time by `seconds`, rolling over days; keeps its offset label. */
export function shiftCapturedAt(iso: string, seconds: number): string | null {
  const p = parseCapturedAt(iso);
  if (!p) return null;
  const [y, mo, d] = p.date.split("-").map(Number);
  const [h, mi, s] = p.time.split(":").map(Number);
  const t = new Date(Date.UTC(y, mo - 1, d, h, mi, s) + seconds * 1000);
  const pad = (n: number, w = 2) => String(n).padStart(w, "0");
  return formatCapturedParts({
    date: `${pad(t.getUTCFullYear(), 4)}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`,
    time: `${pad(t.getUTCHours())}:${pad(t.getUTCMinutes())}:${pad(t.getUTCSeconds())}`,
    offset: p.offset,
  });
}

/** Where a clip's shown capture time comes from. */
export type DateOrigin = "manual" | "shifted" | "metadata" | "none";

/**
 * The capture time to show and sort by: a time set by hand wins; otherwise
 * the metadata time, moved by the device's clock offset if it has one.
 */
export function effectiveCapturedAt(
  clip: Clip,
  source: SourceFile,
  device: Device | null,
): { iso: string | null; origin: DateOrigin } {
  const manual = clip.manualOverrides?.capturedAt;
  if (manual) return { iso: manual, origin: "manual" };
  if (!source.capturedAt) return { iso: null, origin: "none" };
  const offset = device?.clockOffsetSeconds ?? 0;
  if (offset !== 0) {
    const shifted = shiftCapturedAt(source.capturedAt, offset);
    if (shifted) return { iso: shifted, origin: "shifted" };
  }
  return { iso: source.capturedAt, origin: "metadata" };
}

// ---- Clock offsets ---------------------------------------------------------

const OFFSET_RE = /^([+\-−])?\s*(\d{1,4})(?::(\d{1,2}))?(?::(\d{1,2}))?$/;

/**
 * Parses "+13:00", "-1:30", "+0:03:20", "13" (hours) or "" (none) into
 * seconds. Returns null for anything else, including minutes/seconds >= 60.
 */
export function parseClockOffset(text: string): number | null {
  const t = text.trim();
  if (t === "") return 0;
  const m = OFFSET_RE.exec(t);
  if (!m) return null;
  const [h, mi, s] = [m[2], m[3] ?? "0", m[4] ?? "0"].map(Number);
  if (mi >= 60 || s >= 60) return null;
  const sign = m[1] === "-" || m[1] === "−" ? -1 : 1;
  return sign * (h * 3600 + mi * 60 + s);
}

/** "+13:00", "-1:30", "+0:03:20"; "" for no offset. */
export function formatClockOffset(seconds: number): string {
  if (seconds === 0) return "";
  const abs = Math.abs(seconds);
  const h = Math.floor(abs / 3600);
  const mi = Math.floor((abs % 3600) / 60);
  const s = abs % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${seconds < 0 ? "-" : "+"}${h}:${pad(mi)}${s ? `:${pad(s)}` : ""}`;
}

// ---- Edits (same project object back when nothing changed) ---------------

export function setDeviceClockOffset(project: Project, deviceId: string, seconds: number): Project {
  const device = project.devices.find((d) => d.id === deviceId);
  if (!device || device.clockOffsetSeconds === seconds) return project;
  return {
    ...project,
    devices: project.devices.map((d) => (d.id === deviceId ? { ...d, clockOffsetSeconds: seconds } : d)),
  };
}

/** Sets (or with `null`, clears) a clip's hand-set capture time. */
export function setClipCapturedAt(project: Project, clipId: string, iso: string | null): Project {
  const clip = project.clips.find((c) => c.id === clipId);
  if (!clip || (clip.manualOverrides?.capturedAt ?? null) === iso) return project;
  const overrides = {
    capturedAt: iso,
    make: clip.manualOverrides?.make ?? null,
    model: clip.manualOverrides?.model ?? null,
  };
  const empty = overrides.capturedAt === null && overrides.make === null && overrides.model === null;
  return {
    ...project,
    clips: project.clips.map((c) =>
      c.id === clipId ? { ...c, manualOverrides: empty ? null : overrides } : c,
    ),
  };
}

// ---- <input type="datetime-local"> conversions ---------------------------

/** "YYYY-MM-DDTHH:MM:SS" for a datetime-local input (no offset). */
export function toDateTimeInputValue(iso: string | null): string {
  const p = parseCapturedAt(iso);
  return p ? `${p.date}T${p.time}` : "";
}

/**
 * Turns a datetime-local value back into a capture time, keeping `offset`
 * (the clip's recorded timezone label) if there was one. Browsers drop the
 * seconds when they're zero, so both "HH:MM" and "HH:MM:SS" are accepted.
 */
export function fromDateTimeInputValue(value: string, offset: string | null): string | null {
  const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})(:\d{2})?(?:\.\d+)?$/.exec(value);
  if (!m) return null;
  return formatCapturedParts({ date: m[1], time: m[2] + (m[3] ?? ":00"), offset });
}
