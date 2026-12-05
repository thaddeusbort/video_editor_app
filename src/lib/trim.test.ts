// Run with `npm test`.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  isTrimmed,
  keptSeconds,
  moveEdge,
  normalizeRanges,
  playablePosition,
  removeRangeAt,
  setClipRanges,
  setInPoint,
  setOutPoint,
  splitAt,
} from "./trim.ts";
import { project } from "./testFixtures.ts";
import type { InOutRange } from "../types/project.ts";

const r = (...pairs: [number, number][]): InOutRange[] =>
  pairs.map(([s, e]) => ({ startSeconds: s, endSeconds: e }));
const pairs = (rs: InOutRange[]) => rs.map((x) => [x.startSeconds, x.endSeconds]);
const FULL = r([0, 60]);

test("normalizeRanges turns the unknown-duration placeholder into the whole clip", () => {
  assert.deepEqual(pairs(normalizeRanges(r([0, 0]), 42.5)), [[0, 42.5]]);
  assert.deepEqual(pairs(normalizeRanges([], 10)), [[0, 10]]);
});

test("normalizeRanges clamps, sorts, merges overlaps and drops slivers", () => {
  assert.deepEqual(pairs(normalizeRanges(r([50, 70], [-3, 10], [8, 20], [30, 30.05]), 60)), [
    [0, 20],
    [50, 60],
  ]);
});

test("I and O trim the start and end of an untrimmed clip", () => {
  let rs = setInPoint(FULL, 5.25, 60);
  rs = setOutPoint(rs, 48, 60);
  assert.deepEqual(pairs(rs), [[5.25, 48]]);
  assert.equal(keptSeconds(rs), 42.75);
  assert.equal(isTrimmed(rs, 60), true);
  assert.equal(isTrimmed(FULL, 60), false);
});

test("cutting out the middle: split twice, delete the middle piece", () => {
  let rs = splitAt(FULL, 20, 60);
  rs = splitAt(rs, 30, 60);
  assert.equal(rs.length, 3);
  rs = removeRangeAt(rs, 25, 60);
  assert.deepEqual(pairs(rs), [
    [0, 20],
    [30.001, 60],
  ]);
});

test("I and O in a cut-out gap extend the neighbouring range", () => {
  const rs = r([0, 20], [30, 60]);
  assert.deepEqual(pairs(setInPoint(rs, 25, 60)), [
    [0, 20],
    [25, 60],
  ], "I in the gap: keep from here, extending the next range back");
  assert.deepEqual(pairs(setOutPoint(rs, 25, 60)), [
    [0, 25],
    [30, 60],
  ], "O in the gap: keep until here, extending the previous range");
  assert.deepEqual(pairs(setInPoint(r([0, 20]), 40, 60)), [
    [0, 20],
    [40, 60],
  ], "I after the last range starts a new one to the end");
});

test("operations never leave a sliver or delete the last range", () => {
  assert.deepEqual(pairs(setInPoint(FULL, 59.95, 60)), [[0, 60]], "I too near the end is ignored");
  assert.deepEqual(pairs(setOutPoint(FULL, 0.05, 60)), [[0, 60]]);
  assert.deepEqual(pairs(splitAt(FULL, 0.05, 60)), [[0, 60]]);
  assert.deepEqual(pairs(removeRangeAt(FULL, 10, 60)), [[0, 60]], "last range stays");
});

test("dragging an edge is clamped by neighbours and minimum length", () => {
  const rs = r([0, 20], [30, 60]);
  assert.deepEqual(pairs(moveEdge(rs, 1, "start", 10, 60))[1], [20.001, 60], "can't overlap the previous range");
  assert.deepEqual(pairs(moveEdge(rs, 0, "end", 1, 60))[0], [0, 1]);
  assert.deepEqual(pairs(moveEdge(rs, 0, "end", -5, 60))[0], [0, 0.1], "minimum length");
  assert.deepEqual(pairs(moveEdge(rs, 1, "end", 99, 60))[1], [30, 60], "not past the end");
});

test("playablePosition skips cut-out parts and stops after the last range", () => {
  const rs = r([5, 10], [20, 30]);
  assert.equal(playablePosition(rs, 7), 7);
  assert.equal(playablePosition(rs, 0), 5);
  assert.equal(playablePosition(rs, 12), 20);
  assert.equal(playablePosition(rs, 31), null);
});

test("setClipRanges returns the same project when nothing changes", () => {
  const p = project([{ name: "a.mp4", capturedAt: null, seconds: 60 }]);
  const same = setClipRanges(p, "c0", r([0, 60]));
  assert.equal(same, p);
  const trimmed = setClipRanges(p, "c0", r([5, 50]));
  assert.notEqual(trimmed, p);
  assert.deepEqual(pairs(trimmed.clips[0].inOutRanges), [[5, 50]]);
  assert.deepEqual(pairs(p.clips[0].inOutRanges), [[0, 60]], "original untouched");
});
