// Run with `npm test`.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  effectiveCapturedAt,
  formatClockOffset,
  fromDateTimeInputValue,
  parseClockOffset,
  setClipCapturedAt,
  setDeviceClockOffset,
  shiftCapturedAt,
  toDateTimeInputValue,
} from "./dates.ts";
import { buildTimeline, UNKNOWN_DAY } from "./timeline.ts";
import { project as makeProject } from "./testFixtures.ts";
import type { Project } from "../types/project.ts";

const H = 3600;

test("shiftCapturedAt rolls over days, months and years and keeps the offset label", () => {
  assert.equal(shiftCapturedAt("2024-12-10T20:15:00", 13 * H), "2024-12-11T09:15:00");
  assert.equal(shiftCapturedAt("2024-12-31T23:30:00+13:00", H), "2025-01-01T00:30:00+13:00");
  assert.equal(shiftCapturedAt("2024-03-01T00:10:00Z", -20 * 60), "2024-02-29T23:50:00Z"); // leap year
  assert.equal(shiftCapturedAt("2024-12-10T09:00:00.500", 0), "2024-12-10T09:00:00");
  assert.equal(shiftCapturedAt("nonsense", H), null);
});

test("parseClockOffset accepts common spellings and rejects the rest", () => {
  assert.equal(parseClockOffset("+13:00"), 13 * H);
  assert.equal(parseClockOffset("13"), 13 * H);
  assert.equal(parseClockOffset("-1:30"), -(H + 30 * 60));
  assert.equal(parseClockOffset("−1:30"), -(H + 30 * 60), "unicode minus");
  assert.equal(parseClockOffset("+0:03:20"), 200);
  assert.equal(parseClockOffset("+48:00"), 48 * H, "a whole day or more is fine");
  assert.equal(parseClockOffset(""), 0);
  for (const bad of ["+1:60", "abc", "1.5", "+1:2:3:4"]) assert.equal(parseClockOffset(bad), null, bad);
});

test("formatClockOffset round-trips with parseClockOffset", () => {
  for (const s of [13 * H, -(H + 30 * 60), 200, 48 * H, -5]) {
    assert.equal(parseClockOffset(formatClockOffset(s)), s, formatClockOffset(s));
  }
  assert.equal(formatClockOffset(13 * H), "+13:00");
  assert.equal(formatClockOffset(0), "");
});

/** A drone clip (UTC clock), a phone clip, and a clip with no date. */
function trip(): Project {
  const p = makeProject([
    { name: "DJI_0001.mp4", capturedAt: "2024-12-10T20:15:00" }, // 09:15 next day in NZ
    { name: "IMG_0001.MOV", capturedAt: "2024-12-11T08:00:00+13:00" },
    { name: "old.avi", capturedAt: null },
  ]);
  p.devices = [{ id: "drone", nickname: "Drone", make: "DJI", model: "Mini 4 Pro", clockOffsetSeconds: 0 }];
  p.clips[0].deviceNicknameId = "drone";
  return p;
}

test("a device clock offset moves its clips onto the right day and order", () => {
  let p = trip();
  let days = buildTimeline(p);
  assert.deepEqual(days.map((d) => d.key), ["2024-12-10", "2024-12-11", UNKNOWN_DAY], "before fix");

  p = setDeviceClockOffset(p, "drone", 13 * H);
  days = buildTimeline(p);
  assert.deepEqual(
    days.map((d) => [d.key, d.items.map((i) => i.source.filename)]),
    [
      ["2024-12-11", ["IMG_0001.MOV", "DJI_0001.mp4"]],
      [UNKNOWN_DAY, ["old.avi"]],
    ],
  );
  const drone = days[0].items[1];
  assert.equal(drone.origin, "shifted");
  assert.equal(drone.captured?.time, "09:15:00");
  assert.equal(drone.recorded?.time, "20:15:00", "original metadata time still available");
  assert.equal(setDeviceClockOffset(p, "drone", 13 * H), p, "no-op");
});

test("a hand-set time wins over metadata and the device offset; clearing it restores them", () => {
  let p = setDeviceClockOffset(trip(), "drone", 13 * H);
  p = setClipCapturedAt(p, "c0", "2024-12-11T07:00:00");
  p = setClipCapturedAt(p, "c2", "2024-12-09T12:00:00"); // the undated clip
  const days = buildTimeline(p);
  assert.deepEqual(
    days.map((d) => [d.key, d.items.map((i) => `${i.source.filename}@${i.captured?.time}/${i.origin}`)]),
    [
      ["2024-12-09", ["old.avi@12:00:00/manual"]],
      ["2024-12-11", ["DJI_0001.mp4@07:00:00/manual", "IMG_0001.MOV@08:00:00/metadata"]],
    ],
  );

  p = setClipCapturedAt(p, "c0", null);
  assert.equal(p.clips[0].manualOverrides, null, "empty overrides are removed, not left as all-null");
  const drone = effectiveCapturedAt(p.clips[0], p.sourceFiles[0], p.devices[0]);
  assert.deepEqual(drone, { iso: "2024-12-11T09:15:00", origin: "shifted" });
  assert.equal(setClipCapturedAt(p, "c0", null), p, "no-op");
});

test("datetime-local conversions keep the recorded offset and accept missing seconds", () => {
  assert.equal(toDateTimeInputValue("2024-12-11T08:00:00+13:00"), "2024-12-11T08:00:00");
  assert.equal(toDateTimeInputValue(null), "");
  assert.equal(fromDateTimeInputValue("2024-12-11T08:05", "+13:00"), "2024-12-11T08:05:00+13:00");
  assert.equal(fromDateTimeInputValue("2024-12-11T08:05:09", null), "2024-12-11T08:05:09");
  assert.equal(fromDateTimeInputValue("", null), null);
});
