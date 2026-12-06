// Actions shared by the native menu (built in src-tauri/src/menu.rs) and
// the keyboard. Menu clicks arrive as MENU_EVENT; shortcuts are matched
// here. A shortcut can reach the native menu, the webview, or both,
// depending on the platform, so the app runs every action through a
// de-duplicator that drops the second copy of such a pair.
//
// No runtime imports, so this module can run under `node --test` as-is.

/** Event emitted by menu.rs. */
export const MENU_EVENT = "menu-action";

export type ActionId =
  | "new"
  | "open"
  | "openRecent"
  | "clearRecent"
  | "save"
  | "saveAs"
  | "import"
  | "exit"
  | "undo"
  | "redo"
  | "fullscreen"
  | "shortcuts"
  | "about";

/** Payload of MENU_EVENT (`path` only for "openRecent"). */
export interface MenuAction {
  action: ActionId;
  path?: string | null;
}

/** The subset of KeyboardEvent this module looks at. */
export interface KeyLike {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
}

/**
 * The app-level action for a key press, or null. Ctrl on Windows/Linux and
 * Cmd on macOS are treated alike (as the menu's "CmdOrCtrl" does).
 * `typing` is true when focus is in a text field: plain-key shortcuts like
 * "?" are then left alone.
 */
export function shortcutAction(e: KeyLike, typing: boolean): ActionId | null {
  const mod = e.ctrlKey || e.metaKey;
  if (e.key === "F1") return "shortcuts";
  // F11 everywhere; Ctrl+Cmd+F is the macOS convention.
  if (e.key === "F11" && !mod && !e.altKey) return "fullscreen";
  if (e.ctrlKey && e.metaKey && !e.altKey && e.key.toLowerCase() === "f") return "fullscreen";
  if (!mod) {
    return !typing && !e.altKey && e.key === "?" ? "shortcuts" : null;
  }
  if (e.altKey) return null;
  const key = e.key.toLowerCase();
  // Ctrl+/ and Ctrl+? (Shift+/ on most layouts) both open the shortcuts.
  if (key === "/" || key === "?") return "shortcuts";
  if (e.shiftKey) {
    if (key === "s") return "saveAs";
    if (key === "z") return "redo"; // Ctrl+Shift+Z / Cmd+Shift+Z
    return null;
  }
  switch (key) {
    case "z":
      return "undo";
    case "y":
      return "redo"; // the Windows convention
    case "n":
      return "new";
    case "o":
      return "open";
    case "s":
      return "save";
    case "i":
      return "import";
    case "q":
      return "exit";
    default:
      return null;
  }
}

/** Where an action came from. */
export type ActionSource = "menu" | "key";

/**
 * Returns a function that says whether an action should run. It drops the
 * second half of a pair: the same action (and path) from the other source
 * within `windowMs`, i.e. one key press seen by both the native menu and
 * the webview. Repeats from the same source always run, so tapping Ctrl+Z
 * quickly undoes several steps.
 */
export function createActionDeduper(windowMs = 250, now: () => number = Date.now) {
  let last: { key: string; source: ActionSource; at: number; paired: boolean } | null = null;
  return (a: MenuAction, source: ActionSource): boolean => {
    const key = `${a.action}|${a.path ?? ""}`;
    const t = now();
    if (last && !last.paired && last.key === key && last.source !== source && t - last.at < windowMs) {
      last.paired = true;
      return false;
    }
    last = { key, source, at: t, paired: false };
    return true;
  };
}

/** "Ctrl" or "⌘" for showing shortcuts on this platform. */
export function modKeyLabel(platform: string): string {
  return /mac/i.test(platform) ? "⌘" : "Ctrl";
}
