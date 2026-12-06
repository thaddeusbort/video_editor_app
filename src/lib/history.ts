// Undo/redo over project edits.
//
// Every edit already produces a new Project object (unchanged parts are
// shared), so history is just a stack of earlier project objects. Each entry
// also remembers which clip to re-select, and a label for the status bar.
//
// No runtime imports, so this module can run under `node --test` as-is.
import type { Project } from "../types/project";

export interface Snapshot {
  project: Project;
  /** Clip to select when this state is restored. */
  selectedClipId: string | null;
  /** The edit that moved away from this state, e.g. "Reject clip". */
  label: string;
}

export interface History {
  past: Snapshot[];
  future: Snapshot[];
  /** Coalescing key and time of the last recorded edit. */
  lastKey: string | null;
  lastAt: number;
}

export const MAX_HISTORY = 200;
/** Edits with the same key this close together become one undo step. */
export const COALESCE_MS = 1500;

export const emptyHistory = (): History => ({ past: [], future: [], lastKey: null, lastAt: 0 });

/**
 * Records `before` (the state an edit is about to replace). Clears redo.
 * When `coalesceKey` matches the previous edit's and it came within
 * COALESCE_MS - a drag, or typing a name - nothing new is recorded, so one
 * undo reverts the whole gesture.
 */
export function record(h: History, before: Snapshot, coalesceKey: string | null, now: number): History {
  if (coalesceKey !== null && h.lastKey === coalesceKey && now - h.lastAt < COALESCE_MS) {
    return { ...h, future: [], lastAt: now };
  }
  const past = [...h.past, before];
  if (past.length > MAX_HISTORY) past.shift();
  return { past, future: [], lastKey: coalesceKey, lastAt: now };
}

/**
 * Steps back: returns the state to restore, or null if nothing to undo.
 * The restored snapshot's `selectedClipId` is the clip the undone edit
 * touched; redoing it later selects that same clip again.
 */
export function undo(h: History, current: Project): { history: History; restore: Snapshot } | null {
  const restore = h.past[h.past.length - 1];
  if (!restore) return null;
  return {
    restore,
    history: {
      past: h.past.slice(0, -1),
      future: [...h.future, { ...restore, project: current }],
      lastKey: null, // never merge a new edit into one that was undone
      lastAt: 0,
    },
  };
}

/** Steps forward again after an undo. */
export function redo(h: History, current: Project): { history: History; restore: Snapshot } | null {
  const restore = h.future[h.future.length - 1];
  if (!restore) return null;
  return {
    restore,
    history: {
      past: [...h.past, { ...restore, project: current }],
      future: h.future.slice(0, -1),
      lastKey: null,
      lastAt: 0,
    },
  };
}
