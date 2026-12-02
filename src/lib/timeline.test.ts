// Run with `npm test` (Node's built-in runner; needs Node 22.6+).
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildTimeline,
  formatClockTime,
  formatDayHeading,
  parseCapturedAt,
  UNKNOWN_DAY,
} from "./timeline.ts";
import { cullStats, setClipInclude } from "./culling.ts";
import type { Project } from "../types/project.ts";

function project(files: { name: string; capturedAt: string | null; seconds?: number }[]): Project {
  return {
    schemaVersion: 1,
    createdAt: "2026-01-01T00:00:00Z",
    modifiedAt: "2026-01-01T00:00:00Z",
    sourceFiles: files.map((f, i) => ({
      id: `s${i}`,
      path: `/v/${f.name}`,
      hash: `h${i}`,
      filename: f.name,
      durationSeconds: f.seconds ?? 10,
      make: null,
      model: null,
      capturedAt: f.capturedAt,
      gps: null,
      width: null,
      height: null,
      fps: null,
      thumbnailPath: null,
      rawMetadata: {},
    })),
    clips: files.map((f, i) => ({
      id: `c${i}`,
      sourceFileId: `s${i}`,
      inOutRanges: [{ startSeconds: 0, endSeconds: f.seconds ?? 10 }],
      include: true,
      deviceNicknameId: null,
      manualOverrides: null,
    })),
  };
}

test("parseCapturedAt keeps the recorded wall-clock time and offset", () => {
  assert.deepEqual(parseCapturedAt("2024-12-10T09:00:00+13:00"), {
    date: "2024-12-10",
    time: "09:00:00",
    offset: "+13:00",
  });
  assert.deepEqual(parseCapturedAt("2024-12-10T23:59:59.250Z")?.time, "23:59:59");
  assert.equal(parseCapturedAt("2024-12-10T09:00:00")?.offset, null);
  assert.equal(parseCapturedAt("garbage"), null);
  assert.equal(parseCapturedAt(null), null);
});

test("a clip late in the evening stays on its recorded day, whatever its offset", () => {
  // 23:30 in New Zealand is still 10 Dec there, though it's 10:30 UTC.
  const days = buildTimeline(project([{ name: "a.mp4", capturedAt: "2024-12-10T23:30:00+13:00" }]));
  assert.equal(days[0].key, "2024-12-10");
  assert.equal(formatClockTime(days[0].items[0].captured), "23:30");
});

test("clips sort by recorded time, group by day, unknown dates last", () => {
  const days = buildTimeline(
    project([
      { name: "no-date-b.mp4", capturedAt: null },
      { name: "day2.mp4", capturedAt: "2024-12-11T08:00:00" },
      { name: "day1-late.mp4", capturedAt: "2024-12-10T18:00:00+13:00" },
      { name: "no-date-a.mp4", capturedAt: null },
      { name: "day1-early.mp4", capturedAt: "2024-12-10T07:00:00" },
    ]),
  );
  assert.deepEqual(
    days.map((d) => [d.key, d.items.map((i) => i.source.filename)]),
    [
      ["2024-12-10", ["day1-early.mp4", "day1-late.mp4"]],
      ["2024-12-11", ["day2.mp4"]],
      [UNKNOWN_DAY, ["no-date-a.mp4", "no-date-b.mp4"]],
    ],
  );
});

test("same-second clips fall back to natural filename order", () => {
  const t = "2024-12-10T07:00:00";
  const days = buildTimeline(
    project([
      { name: "DJI_0010.mp4", capturedAt: t },
      { name: "DJI_0002.mp4", capturedAt: t },
    ]),
  );
  assert.deepEqual(days[0].items.map((i) => i.source.filename), ["DJI_0002.mp4", "DJI_0010.mp4"]);
});

test("formatDayHeading shows the recorded date in any timezone", () => {
  const heading = formatDayHeading("2024-12-10", "en-GB");
  for (const part of ["Tue", "10", "Dec", "2024"]) assert.ok(heading.includes(part), heading);
  assert.equal(formatDayHeading(UNKNOWN_DAY), "Unknown date");
});

test("setClipInclude changes only the target clip and returns a new project", () => {
  const before = project([
    { name: "a.mp4", capturedAt: null },
    { name: "b.mp4", capturedAt: null },
  ]);
  const after = setClipInclude(before, "c1", false);
  assert.notEqual(after, before);
  assert.equal(before.clips[1].include, true, "original untouched");
  assert.deepEqual(after.clips.map((c) => c.include), [true, false]);
  assert.equal(after.clips[0], before.clips[0], "unchanged clips keep identity");
});

test("cullStats totals kept clips by their in/out ranges", () => {
  let p = project([
    { name: "a.mp4", capturedAt: null, seconds: 30 },
    { name: "b.mp4", capturedAt: null, seconds: 90 },
    { name: "c.mp4", capturedAt: null, seconds: 0 },
  ]);
  p = setClipInclude(p, "c1", false);
  assert.deepEqual(cullStats(p.clips), { total: 3, kept: 2, totalSeconds: 120, keptSeconds: 30 });
});
