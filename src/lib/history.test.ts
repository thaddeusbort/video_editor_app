// Run with `npm test`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { COALESCE_MS, emptyHistory, MAX_HISTORY, record, redo, undo, type History } from "./history.ts";
import { setClipInclude } from "./culling.ts";
import { project as makeProject } from "./testFixtures.ts";

const p0 = makeProject([
  { name: "a.mp4", capturedAt: null },
  { name: "b.mp4", capturedAt: null },
]);

test("undo and redo walk back and forth through edits, restoring selection", () => {
  let h: History = emptyHistory();
  const p1 = setClipInclude(p0, "c0", false);
  h = record(h, { project: p0, selectedClipId: "c0", label: "Reject clip" }, null, 1000);
  const p2 = setClipInclude(p1, "c1", false);
  h = record(h, { project: p1, selectedClipId: "c1", label: "Reject clip" }, null, 2000);

  const u1 = undo(h, p2)!;
  assert.equal(u1.restore.project, p1);
  assert.equal(u1.restore.selectedClipId, "c1", "re-selects the clip the undone edit touched");
  const u2 = undo(u1.history, p1)!;
  assert.equal(u2.restore.project, p0, "back to the exact original object");
  assert.equal(undo(u2.history, p0), null, "nothing left");

  const r1 = redo(u2.history, p0)!;
  assert.equal(r1.restore.project, p1);
  assert.equal(r1.restore.selectedClipId, "c0", "redo selects the clip it re-applies to");
  const r2 = redo(r1.history, p1)!;
  assert.equal(r2.restore.project, p2);
  assert.equal(redo(r2.history, p2), null);
});

test("a new edit after undo clears redo", () => {
  let h = record(emptyHistory(), { project: p0, selectedClipId: null, label: "x" }, null, 0);
  h = undo(h, setClipInclude(p0, "c0", false))!.history;
  assert.equal(h.future.length, 1);
  h = record(h, { project: p0, selectedClipId: null, label: "y" }, null, 10);
  assert.equal(h.future.length, 0);
});

test("a drag or typed name becomes one undo step; separate gestures stay separate", () => {
  let h = emptyHistory();
  const snap = { project: p0, selectedClipId: null, label: "Trim" };
  h = record(h, snap, "trim:c0", 1000);
  h = record(h, snap, "trim:c0", 1100);
  h = record(h, snap, "trim:c0", 1200);
  assert.equal(h.past.length, 1, "same gesture coalesced");
  h = record(h, snap, "trim:c0", 1200 + COALESCE_MS + 1);
  assert.equal(h.past.length, 2, "after a pause it's a new step");
  h = record(h, snap, "trim:c1", 1200 + COALESCE_MS + 2);
  assert.equal(h.past.length, 3, "different clip, new step");
  h = record(h, snap, null, 1200 + COALESCE_MS + 3);
  h = record(h, snap, null, 1200 + COALESCE_MS + 4);
  assert.equal(h.past.length, 5, "unkeyed edits never coalesce");
});

test("an undone gesture never absorbs the next edit", () => {
  let h = record(emptyHistory(), { project: p0, selectedClipId: null, label: "Rename" }, "rename:d", 1000);
  h = undo(h, p0)!.history;
  h = record(h, { project: p0, selectedClipId: null, label: "Rename" }, "rename:d", 1100);
  assert.equal(h.past.length, 1, "recorded as its own step");
});

test("history is capped", () => {
  let h = emptyHistory();
  for (let i = 0; i < MAX_HISTORY + 20; i++) h = record(h, { project: p0, selectedClipId: null, label: `#${i}` }, null, i);
  assert.equal(h.past.length, MAX_HISTORY);
  assert.equal(h.past[0].label, "#20", "oldest dropped");
});
