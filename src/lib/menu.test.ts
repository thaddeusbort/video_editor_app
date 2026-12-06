// Run with `npm test`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createActionDeduper, shortcutAction, type KeyLike } from "./menu.ts";

const k = (key: string, mods: Partial<KeyLike> = {}): KeyLike => ({
  key,
  ctrlKey: false,
  metaKey: false,
  shiftKey: false,
  altKey: false,
  ...mods,
});

test("file shortcuts with Ctrl or Cmd", () => {
  assert.equal(shortcutAction(k("s", { ctrlKey: true }), false), "save");
  assert.equal(shortcutAction(k("S", { ctrlKey: true, shiftKey: true }), false), "saveAs");
  assert.equal(shortcutAction(k("o", { metaKey: true }), false), "open");
  assert.equal(shortcutAction(k("n", { ctrlKey: true }), true), "new", "works while typing too");
  assert.equal(shortcutAction(k("i", { ctrlKey: true }), false), "import");
  assert.equal(shortcutAction(k("q", { metaKey: true }), false), "exit");
  assert.equal(shortcutAction(k("s"), false), null, "plain S is not save");
  assert.equal(shortcutAction(k("s", { ctrlKey: true, altKey: true }), false), null);
});

test("shortcuts help: Ctrl+/, Ctrl+?, F1, and ? when not typing", () => {
  assert.equal(shortcutAction(k("/", { ctrlKey: true }), false), "shortcuts");
  assert.equal(shortcutAction(k("?", { ctrlKey: true, shiftKey: true }), false), "shortcuts");
  assert.equal(shortcutAction(k("F1"), true), "shortcuts");
  assert.equal(shortcutAction(k("?", { shiftKey: true }), false), "shortcuts");
  assert.equal(shortcutAction(k("?", { shiftKey: true }), true), null, "typing a ? in a field");
});

test("undo, redo and fullscreen", () => {
  assert.equal(shortcutAction(k("z", { ctrlKey: true }), false), "undo");
  assert.equal(shortcutAction(k("Z", { ctrlKey: true, shiftKey: true }), false), "redo");
  assert.equal(shortcutAction(k("Z", { metaKey: true, shiftKey: true }), false), "redo");
  assert.equal(shortcutAction(k("y", { ctrlKey: true }), false), "redo");
  assert.equal(shortcutAction(k("z", { ctrlKey: true }), true), "undo", "the app decides what undo means while typing");
  assert.equal(shortcutAction(k("z"), false), null);
  assert.equal(shortcutAction(k("F11"), false), "fullscreen");
  assert.equal(shortcutAction(k("F11"), true), "fullscreen");
  assert.equal(shortcutAction(k("f", { ctrlKey: true, metaKey: true }), false), "fullscreen");
  assert.equal(shortcutAction(k("f", { ctrlKey: true }), false), null);
});

test("deduper drops the same press seen by both menu and keyboard", () => {
  let t = 1000;
  const shouldRun = createActionDeduper(250, () => t);
  assert.equal(shouldRun({ action: "save" }, "key"), true);
  t += 50;
  assert.equal(shouldRun({ action: "save" }, "menu"), false, "menu accelerator + keydown");
  t += 300;
  assert.equal(shouldRun({ action: "save" }, "menu"), true, "a deliberate second save later");
  assert.equal(shouldRun({ action: "openRecent", path: "/a.json" }, "menu"), true);
  assert.equal(shouldRun({ action: "openRecent", path: "/b.json" }, "key"), true, "different path");
});

test("deduper lets quick repeats through, one copy per press", () => {
  let t = 1000;
  const shouldRun = createActionDeduper(250, () => t);
  const undo = { action: "undo" as const };
  // Keyboard only (e.g. webview has the key): every press counts.
  assert.equal(shouldRun(undo, "key"), true);
  t += 40;
  assert.equal(shouldRun(undo, "key"), true);
  // Both sources (each press arrives twice): each press runs exactly once.
  t += 300;
  assert.equal(shouldRun(undo, "menu"), true);
  assert.equal(shouldRun(undo, "key"), false);
  t += 40;
  assert.equal(shouldRun(undo, "key"), true);
  assert.equal(shouldRun(undo, "menu"), false);
});
