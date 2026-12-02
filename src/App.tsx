import { useEffect, useMemo, useRef, useState } from "react";
import { ask, open, save } from "@tauri-apps/plugin-dialog";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { importFolder, loadProject, saveProject } from "./lib/api";
import { formatDuration } from "./lib/format";
import { buildTimeline, type TimelineDay } from "./lib/timeline";
import {
  ALL_DEVICES,
  clipPassesFilters,
  cullStats,
  setClipInclude,
  UNKNOWN_DEVICE,
  type DeviceFilter,
  type KeepFilter,
} from "./lib/culling";
import {
  addDevice,
  assignClipDevice,
  countClipsByDevice,
  removeDevice,
  renameDevice,
} from "./lib/devices";
import { setClipCapturedAt, setDeviceClockOffset } from "./lib/dates";
import ClipGrid from "./components/ClipGrid";
import ClipDetailsBar, { detailsBarKey } from "./components/ClipDetailsBar";
import DevicesPanel from "./components/DevicesPanel";
import ImportProgressView from "./components/ImportProgressView";
import {
  IMPORT_PROGRESS_EVENT,
  type ImportFileError,
  type ImportProgress,
  type Project,
} from "./types/project";

const PROJECT_FILTERS = [{ name: "Video project", extensions: ["json"] }];

type Busy = "importing" | "saving" | "loading" | null;

export default function App() {
  const [folderPath, setFolderPath] = useState<string | null>(null);
  const [project, setProject] = useState<Project | null>(null);
  const [projectPath, setProjectPath] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [importErrors, setImportErrors] = useState<ImportFileError[]>([]);
  const [progress, setProgress] = useState<ImportProgress | null>(null);
  const [busy, setBusy] = useState<Busy>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [filter, setFilter] = useState<KeepFilter>("all");
  const [deviceFilter, setDeviceFilter] = useState<DeviceFilter>(ALL_DEVICES);
  const [selectedClipId, setSelectedClipId] = useState<string | null>(null);

  const timeline = useMemo(() => (project ? buildTimeline(project) : []), [project]);
  const visibleDays = useMemo(
    () => applyFilters(timeline, filter, deviceFilter),
    [timeline, filter, deviceFilter],
  );
  const visibleOrder = useMemo(
    () => visibleDays.flatMap((d) => d.items.map((i) => i.clip.id)),
    [visibleDays],
  );
  const stats = useMemo(() => cullStats(project?.clips ?? []), [project]);
  const deviceCounts = useMemo(
    () => (project ? countClipsByDevice(project) : new Map()),
    [project],
  );
  const devices = project?.devices ?? [];
  const selectedItem = useMemo(
    () => timeline.flatMap((d) => d.items).find((i) => i.clip.id === selectedClipId) ?? null,
    [timeline, selectedClipId],
  );
  const dateInputRef = useRef<HTMLInputElement>(null);

  // If the selected clip is no longer visible (new project, filter change),
  // fall back to the first visible clip.
  useEffect(() => {
    if (!selectedClipId || !visibleOrder.includes(selectedClipId)) {
      setSelectedClipId(visibleOrder[0] ?? null);
    }
  }, [visibleOrder, selectedClipId]);

  // ---- Unsaved changes ----------------------------------------------------

  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;

  async function confirmDiscard(action: string): Promise<boolean> {
    if (!dirtyRef.current) return true;
    return ask(`This project has unsaved changes. ${action} anyway and lose them?`, {
      title: "Unsaved changes",
      kind: "warning",
      okLabel: `${action} without saving`,
      cancelLabel: "Cancel",
    });
  }

  useEffect(() => {
    // Registering this makes closing the window wait for us, so it must
    // always resolve. The `cancelled` flag stops a duplicate listener when
    // React mounts the effect twice in development.
    let cancelled = false;
    let unlisten: (() => void) | undefined;
    getCurrentWindow()
      .onCloseRequested(async (event) => {
        if (!(await confirmDiscard("Close"))) event.preventDefault();
      })
      .then((fn) => (cancelled ? fn() : (unlisten = fn)));
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, []);

  // ---- Project file actions ---------------------------------------------

  function showProject(next: Project) {
    setProject(next);
    setFilter("all");
    setDeviceFilter(ALL_DEVICES);
    setSelectedClipId(null); // the effect above selects the first clip
  }

  async function handlePickFolder() {
    const selected = await open({ directory: true, multiple: false });
    if (typeof selected !== "string") return; // cancelled
    setFolderPath(selected);
  }

  async function handleImport() {
    if (!folderPath || !(await confirmDiscard("Import"))) return;
    setBusy("importing");
    setFailure(null);
    setProgress(null);
    // Subscribe before invoking so no early progress events are missed.
    const unlisten = await listen<ImportProgress>(IMPORT_PROGRESS_EVENT, (e) =>
      setProgress(e.payload),
    );
    try {
      const outcome = await importFolder(folderPath);
      showProject(outcome.project);
      setImportErrors(outcome.errors);
      setProjectPath(null); // a fresh import hasn't been saved anywhere yet
      setDirty(true);
    } catch (err) {
      setFailure(`Import failed: ${err}`);
    } finally {
      unlisten();
      setProgress(null);
      setBusy(null);
    }
  }

  async function handleSave(saveAs: boolean) {
    if (!project) return;
    let path = projectPath;
    if (saveAs || !path) {
      path = await save({ filters: PROJECT_FILTERS, defaultPath: "project.json" });
      if (!path) return; // cancelled
    }
    setBusy("saving");
    setFailure(null);
    try {
      setProject(await saveProject(project, path));
      setProjectPath(path);
      setDirty(false);
    } catch (err) {
      setFailure(`Save failed: ${err}`);
    } finally {
      setBusy(null);
    }
  }

  async function handleOpen() {
    if (!(await confirmDiscard("Open another project"))) return;
    const selected = await open({ multiple: false, directory: false, filters: PROJECT_FILTERS });
    if (typeof selected !== "string") return; // cancelled
    setBusy("loading");
    setFailure(null);
    try {
      showProject(await loadProject(selected));
      setProjectPath(selected);
      setImportErrors([]); // import errors belong to an import run, not the file
      setDirty(false);
    } catch (err) {
      setFailure(`Open failed: ${err}`);
    } finally {
      setBusy(null);
    }
  }

  // ---- Culling ------------------------------------------------------------

  /** Applies a project-level edit, marking the project unsaved if it changed. */
  function updateProject(edit: (p: Project) => Project) {
    if (!project) return;
    const next = edit(project);
    if (next !== project) {
      setProject(next);
      setDirty(true);
    }
  }

  /**
   * Applies an edit to one clip. With `advance`, selection moves to the next
   * clip (fast culling). If the edit hides the clip under the current
   * filters, selection moves to a neighbour so it never lands on nothing.
   */
  function editClip(clipId: string, edit: (p: Project) => Project, advance: boolean) {
    if (!project) return;
    const next = edit(project);
    const changed = next !== project;
    const updated = next.clips.find((c) => c.id === clipId);
    const leavesView = changed && !!updated && !clipPassesFilters(updated, filter, deviceFilter);
    const i = visibleOrder.indexOf(clipId);
    if (changed) {
      setProject(next);
      setDirty(true);
    }
    if (advance || leavesView) {
      const after = visibleOrder[i + 1] ?? (leavesView ? visibleOrder[i - 1] ?? null : clipId);
      setSelectedClipId(after);
    }
  }

  const setInclude = (clipId: string, include: boolean, advance: boolean) =>
    editClip(clipId, (p) => setClipInclude(p, clipId, include), advance);

  function toggleInclude(clipId: string) {
    const clip = project?.clips.find((c) => c.id === clipId);
    if (clip) setInclude(clipId, !clip.include, false);
  }

  const assignDevice = (clipId: string, deviceId: string | null, advance = false) =>
    editClip(clipId, (p) => assignClipDevice(p, clipId, deviceId), advance);

  const setCapturedAt = (clipId: string, iso: string | null) =>
    editClip(clipId, (p) => setClipCapturedAt(p, clipId, iso), false);

  function handleAddDevice(): string {
    const { project: next, deviceId } = addDevice(project!, "New device");
    setProject(next);
    setDirty(true);
    return deviceId;
  }

  function handleRemoveDevice(deviceId: string) {
    updateProject((p) => removeDevice(p, deviceId));
    if (deviceFilter === deviceId) setDeviceFilter(ALL_DEVICES);
  }

  // The listener is registered once and always calls the latest handler, so
  // it never sees stale state.
  const keyHandler = useRef<(e: KeyboardEvent) => void>(() => {});
  keyHandler.current = (e: KeyboardEvent) => {
    if ((e.target as HTMLElement).closest("input, textarea, select")) return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
      e.preventDefault();
      if (project && !busy) handleSave(false);
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey || !project || busy || visibleOrder.length === 0) return;

    const last = visibleOrder.length - 1;
    const i = selectedClipId ? visibleOrder.indexOf(selectedClipId) : -1;
    const current = i >= 0 ? visibleOrder[i] : null;
    switch (e.key) {
      case "ArrowRight":
        setSelectedClipId(visibleOrder[Math.min(i + 1, last)]);
        break;
      case "ArrowLeft":
        setSelectedClipId(visibleOrder[Math.max(i - 1, 0)]);
        break;
      case "Home":
        setSelectedClipId(visibleOrder[0]);
        break;
      case "End":
        setSelectedClipId(visibleOrder[last]);
        break;
      case "k":
      case "K":
        if (current) setInclude(current, true, true);
        break;
      case "x":
      case "X":
        if (current) setInclude(current, false, true);
        break;
      case " ":
        if (current) toggleInclude(current);
        break;
      case "0":
        if (current) assignDevice(current, null, true);
        break;
      case "t":
      case "T":
        dateInputRef.current?.focus(); // edit the selected clip's date & time
        break;
      case "1":
      case "2":
      case "3":
      case "4":
      case "5":
      case "6":
      case "7":
      case "8":
      case "9": {
        const device = devices[Number(e.key) - 1];
        if (!current || !device) return;
        assignDevice(current, device.id, true);
        break;
      }
      default:
        return;
    }
    e.preventDefault(); // e.g. stop Space scrolling the page or pressing a focused button
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => keyHandler.current(e);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // ---- Render -------------------------------------------------------------

  const rejected = stats.total - stats.kept;

  return (
    <main style={{ padding: "1.5rem", fontFamily: "sans-serif" }}>
      <h1>Vacation Video Importer</h1>

      <div className="toolbar">
        <button onClick={handleOpen} disabled={busy !== null}>
          Open project…
        </button>
        <button onClick={() => handleSave(false)} disabled={!project || busy !== null}>
          {busy === "saving" ? "Saving…" : "Save"}
        </button>
        <button onClick={() => handleSave(true)} disabled={!project || busy !== null}>
          Save as…
        </button>
        <span>
          {projectPath ?? (project ? "Not saved yet" : "No project")}
          {project && dirty && <strong> · Unsaved changes</strong>}
        </span>
      </div>

      <div className="toolbar">
        <button onClick={handlePickFolder} disabled={busy !== null}>
          Choose folder…
        </button>
        <span>{folderPath ?? "No folder selected"}</span>
        <button onClick={handleImport} disabled={!folderPath || busy !== null}>
          {busy === "importing" ? "Importing…" : "Import"}
        </button>
      </div>

      {busy === "importing" && <ImportProgressView progress={progress} />}

      {failure && <p style={{ color: "red" }}>{failure}</p>}

      {project && (
        <>
          <div className="summary">
            <span>
              <strong>{stats.kept}</strong> of {stats.total} clips kept ·{" "}
              <strong>{formatDuration(stats.keptSeconds)}</strong> of{" "}
              {formatDuration(stats.totalSeconds)}
            </span>
            <span className="filter toolbar" style={{ margin: 0 }}>
              <FilterButton value="all" current={filter} onPick={setFilter}>
                All ({stats.total})
              </FilterButton>
              <FilterButton value="kept" current={filter} onPick={setFilter}>
                Kept ({stats.kept})
              </FilterButton>
              <FilterButton value="rejected" current={filter} onPick={setFilter}>
                Rejected ({rejected})
              </FilterButton>
            </span>
            <label>
              Device{" "}
              <select value={deviceFilter} onChange={(e) => setDeviceFilter(e.target.value)}>
                <option value={ALL_DEVICES}>All devices</option>
                {devices.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.nickname} ({deviceCounts.get(d.id)?.total ?? 0})
                  </option>
                ))}
                <option value={UNKNOWN_DEVICE}>
                  Unknown device ({deviceCounts.get(null)?.total ?? 0})
                </option>
              </select>
            </label>
          </div>
          <p className="shortcuts">
            <kbd>←</kbd> <kbd>→</kbd> move · <kbd>K</kbd> keep &amp; next · <kbd>X</kbd> reject
            &amp; next · <kbd>Space</kbd> toggle · <kbd>1</kbd>–<kbd>9</kbd> set device &amp; next
            · <kbd>0</kbd> unknown device · <kbd>T</kbd> edit date &amp; time ·{" "}
            <kbd>Ctrl</kbd>+<kbd>S</kbd> save
          </p>

          {importErrors.length > 0 && (
            <details style={{ marginBottom: "1rem" }}>
              <summary style={{ color: "#b45309", cursor: "pointer" }}>
                {importErrors.length} problem(s) during import
              </summary>
              <ul>
                {importErrors.map((e, i) => (
                  <li key={i}>
                    {e.path}: {e.message}
                  </li>
                ))}
              </ul>
            </details>
          )}

          <DevicesPanel
            devices={devices}
            counts={deviceCounts}
            onRename={(id, nickname) => updateProject((p) => renameDevice(p, id, nickname))}
            onSetClockOffset={(id, seconds) =>
              updateProject((p) => setDeviceClockOffset(p, id, seconds))
            }
            onAdd={handleAddDevice}
            onRemove={handleRemoveDevice}
          />

          <ClipGrid
            days={visibleDays}
            devices={devices}
            selectedClipId={selectedClipId}
            onSelect={setSelectedClipId}
            onToggleInclude={toggleInclude}
            onAssignDevice={(clipId, deviceId) => assignDevice(clipId, deviceId)}
          />

          {selectedItem && (
            <ClipDetailsBar
              key={detailsBarKey(selectedItem)}
              item={selectedItem}
              onSetCapturedAt={setCapturedAt}
              dateInputRef={dateInputRef}
            />
          )}
        </>
      )}
    </main>
  );
}

function applyFilters(
  days: TimelineDay[],
  keep: KeepFilter,
  device: DeviceFilter,
): TimelineDay[] {
  if (keep === "all" && device === ALL_DEVICES) return days;
  return days
    .map((d) => ({ ...d, items: d.items.filter((i) => clipPassesFilters(i.clip, keep, device)) }))
    .filter((d) => d.items.length > 0);
}

function FilterButton({
  value,
  current,
  onPick,
  children,
}: {
  value: KeepFilter;
  current: KeepFilter;
  onPick: (f: KeepFilter) => void;
  children: React.ReactNode;
}) {
  return (
    <button aria-pressed={value === current} onClick={() => onPick(value)}>
      {children}
    </button>
  );
}
