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

test("deduper drops the same action fired by both menu and keyboard", () => {
  let t = 1000;
  const shouldRun = createActionDeduper(250, () => t);
  assert.equal(shouldRun({ action: "save" }), true);
  t += 50;
  assert.equal(shouldRun({ action: "save" }), false, "menu accelerator + keydown");
  t += 300;
  assert.equal(shouldRun({ action: "save" }), true, "a deliberate second save later");
  assert.equal(shouldRun({ action: "openRecent", path: "/a.json" }), true);
  assert.equal(shouldRun({ action: "openRecent", path: "/b.json" }), true, "different path");
});
