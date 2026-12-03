// Actions shared by the native menu (built in src-tauri/src/menu.rs) and
// the keyboard. Menu clicks arrive as MENU_EVENT; shortcuts are matched
// here. A shortcut can reach the native menu, the webview, or both,
// depending on the platform, so the app runs every action through a
// de-duplicator that ignores an identical action fired twice in a moment.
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
  if (!mod) {
    return !typing && !e.altKey && e.key === "?" ? "shortcuts" : null;
  }
  if (e.altKey) return null;
  const key = e.key.toLowerCase();
  // Ctrl+/ and Ctrl+? (Shift+/ on most layouts) both open the shortcuts.
  if (key === "/" || key === "?") return "shortcuts";
  if (e.shiftKey) return key === "s" ? "saveAs" : null;
  switch (key) {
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

/**
 * Returns a function that says whether an action should run: false for a
 * repeat of the same action (and path) within `windowMs`.
 */
export function createActionDeduper(windowMs = 250, now: () => number = Date.now) {
  let last: { key: string; at: number } | null = null;
  return (a: MenuAction): boolean => {
    const key = `${a.action}|${a.path ?? ""}`;
    const t = now();
    if (last && last.key === key && t - last.at < windowMs) return false;
    last = { key, at: t };
    return true;
  };
}

/** "Ctrl" or "⌘" for showing shortcuts on this platform. */
export function modKeyLabel(platform: string): string {
  return /mac/i.test(platform) ? "⌘" : "Ctrl";
}
