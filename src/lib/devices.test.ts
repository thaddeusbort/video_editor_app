// Run with `npm test`.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  addDevice,
  assignClipDevice,
  countClipsByDevice,
  removeDevice,
  renameDevice,
} from "./devices.ts";
import { setClipInclude } from "./culling.ts";
import { project as makeProject } from "./testFixtures.ts";
import type { Project } from "../types/project.ts";

/** Three iPhone clips all detected as one device, plus one unknown clip. */
function project(): Project {
  const p = makeProject([
    { name: "a.mov", capturedAt: null },
    { name: "b.mov", capturedAt: null },
    { name: "c.mov", capturedAt: null },
    { name: "d.avi", capturedAt: null },
  ]);
  p.devices = [
    { id: "iphone", nickname: "Apple iPhone 15", make: "Apple", model: "iPhone 15", clockOffsetSeconds: 0 },
  ];
  p.clips = p.clips.map((c, i) => ({ ...c, deviceNicknameId: i < 3 ? "iphone" : null }));
  return p;
}

test("renameDevice changes the nickname and no-ops when unchanged", () => {
  const p = project();
  const renamed = renameDevice(p, "iphone", "Sam's phone");
  assert.equal(renamed.devices[0].nickname, "Sam's phone");
  assert.equal(renamed.devices[0].make, "Apple", "detected make/model kept");
  assert.equal(renameDevice(renamed, "iphone", "Sam's phone"), renamed);
  assert.equal(renameDevice(p, "missing", "x"), p);
});

test("splitting identical phones: add a device and move clips onto it", () => {
  let p = renameDevice(project(), "iphone", "Sam's phone");
  const added = addDevice(p, "Alex's phone", "alex");
  p = added.project;
  assert.equal(added.deviceId, "alex");
  assert.deepEqual(p.devices[1], {
    id: "alex",
    nickname: "Alex's phone",
    make: null,
    model: null,
    clockOffsetSeconds: 0,
  });

  p = assignClipDevice(p, "c1", "alex");
  p = assignClipDevice(p, "c3", "alex"); // the unknown clip too
  assert.deepEqual(p.clips.map((c) => c.deviceNicknameId), ["iphone", "alex", "iphone", "alex"]);
});

test("assignClipDevice no-ops for same device or unknown device id", () => {
  const p = project();
  assert.equal(assignClipDevice(p, "c0", "iphone"), p);
  assert.equal(assignClipDevice(p, "c0", "no-such-device"), p);
  assert.equal(assignClipDevice(p, "c0", null).clips[0].deviceNicknameId, null);
});

test("removeDevice turns its clips into unknown-device clips", () => {
  const p = removeDevice(project(), "iphone");
  assert.equal(p.devices.length, 0);
  assert.ok(p.clips.every((c) => c.deviceNicknameId === null));
});

test("countClipsByDevice counts totals and kept per device, null for unknown", () => {
  const p = setClipInclude(project(), "c1", false);
  const counts = countClipsByDevice(p);
  assert.deepEqual(counts.get("iphone"), { total: 3, kept: 2 });
  assert.deepEqual(counts.get(null), { total: 1, kept: 1 });
});

test("clipPassesFilters combines keep and device filters", async () => {
  const { clipPassesFilters } = await import("./culling.ts");
  const p = setClipInclude(project(), "c1", false);
  const shown = (keep: "all" | "kept" | "rejected", device: string) =>
    p.clips.filter((c) => clipPassesFilters(c, keep, device)).map((c) => c.id);
  assert.deepEqual(shown("all", "all"), ["c0", "c1", "c2", "c3"]);
  assert.deepEqual(shown("kept", "iphone"), ["c0", "c2"]);
  assert.deepEqual(shown("rejected", "iphone"), ["c1"]);
  assert.deepEqual(shown("all", "unknown"), ["c3"]);
});
