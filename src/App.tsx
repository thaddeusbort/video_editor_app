import { useEffect, useMemo, useRef, useState } from "react";
import { ask, open, save } from "@tauri-apps/plugin-dialog";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { getVersion } from "@tauri-apps/api/app";
import {
  addRecentProject,
  clearRecentProjects,
  getRecentProjects,
  importFolder,
  loadProject,
  removeRecentProject,
  saveProject,
} from "./lib/api";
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
import {
  createActionDeduper,
  MENU_EVENT,
  modKeyLabel,
  shortcutAction,
  type MenuAction,
} from "./lib/menu";
import ClipGrid, { deviceOptionLabel } from "./components/ClipGrid";
import ClipDetailsBar, { detailsBarKey } from "./components/ClipDetailsBar";
import DevicesPanel from "./components/DevicesPanel";
import MetadataModal from "./components/MetadataModal";
import PreviewPane, { type PlayerPrefs } from "./components/PreviewPane";
import { useBackgroundPreviews, type PreviewJob } from "./lib/previews";
import { applyTrimAction, setClipRanges, type TrimAction } from "./lib/trim";
import Modal, { isModalOpen } from "./components/Modal";
import ShortcutsModal from "./components/ShortcutsModal";
import StatusBar from "./components/StatusBar";
import WelcomeView, { baseName } from "./components/WelcomeView";
import {
  IMPORT_PROGRESS_EVENT,
  SCHEMA_VERSION,
  type ImportFileError,
  type ImportProgress,
  type Project,
} from "./types/project";

const APP_NAME = "Vacation Video Importer";
const PROJECT_FILTERS = [{ name: "Video project", extensions: ["json"] }];
const MOD = modKeyLabel(navigator.platform);

type Busy = "importing" | "saving" | "loading" | null;
type ModalName = "shortcuts" | "about" | "devices" | "problems" | "metadata" | null;

/** Small per-machine UI preferences; storage may be unavailable, so never throw. */
function loadPref(key: string, fallback: boolean): boolean {
  try {
    const v = localStorage.getItem(key);
    return v === null ? fallback : v === "1";
  } catch {
    return fallback;
  }
}
function savePref(key: string, value: boolean) {
  try {
    localStorage.setItem(key, value ? "1" : "0");
  } catch {
    // not remembered; harmless
  }
}

/** Seconds that Shift+Left/Right jump in the preview. */
const SEEK_STEP = 5;

function emptyProject(): Project {
  const now = new Date().toISOString();
  return {
    schemaVersion: SCHEMA_VERSION,
    createdAt: now,
    modifiedAt: now,
    sourceFiles: [],
    clips: [],
    devices: [],
  };
}

export default function App() {
  const [project, setProject] = useState<Project | null>(null);
  const [projectPath, setProjectPath] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [recent, setRecent] = useState<string[]>([]);
  const [lastFolder, setLastFolder] = useState<string | null>(null);
  const [importErrors, setImportErrors] = useState<ImportFileError[]>([]);
  const [progress, setProgress] = useState<ImportProgress | null>(null);
  const [busy, setBusy] = useState<Busy>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [filter, setFilter] = useState<KeepFilter>("all");
  const [deviceFilter, setDeviceFilter] = useState<DeviceFilter>(ALL_DEVICES);
  const [selectedClipId, setSelectedClipId] = useState<string | null>(null);
  const [modal, setModal] = useState<ModalName>(null);
  const [appVersion, setAppVersion] = useState<string | null>(null);
  const [showPreview, setShowPreview] = useState(() => loadPref("preview.visible", true));
  const [playerPrefs, setPlayerPrefs] = useState<PlayerPrefs>(() => ({
    autoplay: loadPref("preview.autoplay", false),
    skipCuts: loadPref("preview.skipCuts", true),
    originalQuality: loadPref("preview.originalQuality", false),
  }));
  const [backgroundPaused, setBackgroundPaused] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);
  useEffect(() => savePref("preview.visible", showPreview), [showPreview]);
  useEffect(() => {
    savePref("preview.autoplay", playerPrefs.autoplay);
    savePref("preview.skipCuts", playerPrefs.skipCuts);
    savePref("preview.originalQuality", playerPrefs.originalQuality);
  }, [playerPrefs]);

  const timeline = useMemo(() => (project ? buildTimeline(project) : []), [project]);
  const visibleDays = useMemo(
    () => applyFilters(timeline, filter, deviceFilter),
    [timeline, filter, deviceFilter],
  );
  const visibleOrder = useMemo(
    () => visibleDays.flatMap((d) => d.items.map((i) => i.clip.id)),
    [visibleDays],
  );
  const stats = useMemo(
    () => cullStats(project ?? { clips: [], sourceFiles: [] }),
    [project],
  );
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

  // Preview copies for every clip, made in the background in timeline order.
  const previewJobs = useMemo<PreviewJob[]>(
    () =>
      timeline.flatMap((d) =>
        d.items.map((i) => ({
          path: i.source.path,
          hash: i.source.hash,
          durationSeconds: i.source.durationSeconds,
        })),
      ),
    [timeline],
  );
  const backgroundPreviews = useBackgroundPreviews(previewJobs, backgroundPaused);
  const projectName = project ? (projectPath ? baseName(projectPath) : "Untitled") : null;

  // If the selected clip is no longer visible (new project, filter change),
  // fall back to the first visible clip.
  useEffect(() => {
    if (!selectedClipId || !visibleOrder.includes(selectedClipId)) {
      setSelectedClipId(visibleOrder[0] ?? null);
    }
  }, [visibleOrder, selectedClipId]);

  useEffect(() => {
    getRecentProjects().then(setRecent).catch(() => {}); // a missing list is fine
  }, []);

  // Window title, desktop-style: "● trip.json — Vacation Video Importer".
  useEffect(() => {
    const title = projectName ? `${dirty ? "● " : ""}${projectName} — ${APP_NAME}` : APP_NAME;
    document.title = title;
    getCurrentWindow().setTitle(title).catch(() => {});
  }, [projectName, dirty]);

  // No browser right-click menu (Reload, Inspect, ...) in a desktop app.
  // Text fields keep theirs, for cut/copy/paste.
  useEffect(() => {
    const onContextMenu = (e: MouseEvent) => {
      if (!(e.target as HTMLElement).closest("input, textarea, [contenteditable]")) {
        e.preventDefault();
      }
    };
    document.addEventListener("contextmenu", onContextMenu);
    return () => document.removeEventListener("contextmenu", onContextMenu);
  }, []);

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

  // ---- File actions ---------------------------------------------------------

  function showProject(next: Project) {
    setProject(next);
    setFilter("all");
    setDeviceFilter(ALL_DEVICES);
    setSelectedClipId(null); // the effect above selects the first clip
  }

  function rememberRecent(path: string) {
    addRecentProject(path).then(setRecent).catch(() => {});
  }

  async function handleNew() {
    if (!(await confirmDiscard("Start a new project"))) return;
    showProject(emptyProject());
    setProjectPath(null);
    setImportErrors([]);
    setDirty(false); // nothing worth saving yet
  }

  async function handleImport() {
    if (!(await confirmDiscard("Import"))) return;
    const folder = await open({ directory: true, multiple: false, defaultPath: lastFolder ?? undefined });
    if (typeof folder !== "string") return; // cancelled
    setLastFolder(folder);
    setBusy("importing");
    setFailure(null);
    setProgress(null);
    // Subscribe before invoking so no early progress events are missed.
    const unlisten = await listen<ImportProgress>(IMPORT_PROGRESS_EVENT, (e) =>
      setProgress(e.payload),
    );
    try {
      const outcome = await importFolder(folder);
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
      path = await save({ filters: PROJECT_FILTERS, defaultPath: projectPath ?? "project.json" });
      if (!path) return; // cancelled
    }
    setBusy("saving");
    setFailure(null);
    try {
      setProject(await saveProject(project, path));
      setProjectPath(path);
      setDirty(false);
      rememberRecent(path);
    } catch (err) {
      setFailure(`Save failed: ${err}`);
    } finally {
      setBusy(null);
    }
  }

  async function openProjectAt(path: string, fromRecent: boolean) {
    setBusy("loading");
    setFailure(null);
    try {
      showProject(await loadProject(path));
      setProjectPath(path);
      setImportErrors([]); // import errors belong to an import run, not the file
      setDirty(false);
      rememberRecent(path);
    } catch (err) {
      setFailure(`Couldn't open ${path}: ${err}`);
      if (
        fromRecent &&
        (await ask(`Couldn't open ${baseName(path)}. Remove it from Open Recent?`, {
          title: "Open Recent",
          kind: "warning",
          okLabel: "Remove",
          cancelLabel: "Keep",
        }))
      ) {
        setRecent(await removeRecentProject(path));
      }
    } finally {
      setBusy(null);
    }
  }

  async function handleOpen() {
    if (!(await confirmDiscard("Open another project"))) return;
    const selected = await open({ multiple: false, directory: false, filters: PROJECT_FILTERS });
    if (typeof selected === "string") await openProjectAt(selected, false);
  }

  async function handleOpenRecent(path: string) {
    if (!(await confirmDiscard("Open another project"))) return;
    await openProjectAt(path, true);
  }

  async function handleExit() {
    if (await confirmDiscard("Exit")) await getCurrentWindow().destroy();
  }

  async function openAbout() {
    setModal("about");
    if (!appVersion) setAppVersion(await getVersion().catch(() => "unknown"));
  }

  // ---- Menu & app shortcuts -----------------------------------------------

  const shouldRun = useRef(createActionDeduper()).current;
  const actionHandler = useRef<(a: MenuAction) => void>(() => {});
  actionHandler.current = (a: MenuAction) => {
    if (!shouldRun(a)) return; // same action via both menu accelerator and keydown
    const fileAction = a.action !== "shortcuts" && a.action !== "about" && a.action !== "exit";
    if (fileAction && busy) return;
    switch (a.action) {
      case "new":
        return void handleNew();
      case "open":
        return void handleOpen();
      case "openRecent":
        return void (a.path && handleOpenRecent(a.path));
      case "clearRecent":
        return void clearRecentProjects().then(setRecent).catch(() => {});
      case "save":
        return void handleSave(false);
      case "saveAs":
        return void handleSave(true);
      case "import":
        return void handleImport();
      case "exit":
        return void handleExit();
      case "shortcuts":
        return setModal((m) => (m === "shortcuts" ? null : "shortcuts"));
      case "about":
        return void openAbout();
    }
  };
  useEffect(() => {
    const unlisten = listen<MenuAction>(MENU_EVENT, (e) => actionHandler.current(e.payload));
    return () => void unlisten.then((fn) => fn());
  }, []);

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

  /** Trims the clip at the preview player's playhead. */
  function trimSelected(action: TrimAction) {
    const video = videoRef.current;
    if (!selectedItem || !video) return;
    const duration = selectedItem.source.durationSeconds ?? video.duration;
    if (!Number.isFinite(duration) || duration <= 0) return;
    const clipId = selectedItem.clip.id;
    const ranges = applyTrimAction(action, selectedItem.clip.inOutRanges, video.currentTime, duration);
    editClip(clipId, (p) => setClipRanges(p, clipId, ranges), false);
  }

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
    const typing = !!(e.target as HTMLElement).closest("input, textarea, select, [contenteditable]");
    const action = shortcutAction(e, typing);
    if (action) {
      e.preventDefault();
      actionHandler.current({ action });
      return;
    }
    if (typing || isModalOpen()) return;
    if (e.ctrlKey || e.metaKey || e.altKey || !project || busy || visibleOrder.length === 0) return;

    // Preview player: Shift+arrows seek, P plays/pauses, V shows/hides it.
    const video = videoRef.current;
    if (e.shiftKey && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
      e.preventDefault();
      if (video) {
        const step = e.key === "ArrowLeft" ? -SEEK_STEP : SEEK_STEP;
        video.currentTime = Math.max(0, Math.min(video.duration || Infinity, video.currentTime + step));
      }
      return;
    }
    if (e.key === "p" || e.key === "P") {
      e.preventDefault();
      if (video) void (video.paused ? video.play().catch(() => {}) : video.pause());
      return;
    }
    if (e.key === "v" || e.key === "V") {
      e.preventDefault();
      setShowPreview((s) => !s);
      return;
    }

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
      case "i":
      case "I":
        trimSelected("in");
        break;
      case "o":
      case "O":
        trimSelected("out");
        break;
      case "s":
      case "S":
        trimSelected("split");
        break;
      case "Delete":
      case "Backspace":
        trimSelected("remove");
        break;
      case "m":
      case "M":
        if (current) setModal("metadata");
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
    e.preventDefault(); // e.g. stop Space scrolling or pressing a focused button
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => keyHandler.current(e);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // ---- Render -------------------------------------------------------------

  const rejected = stats.total - stats.kept;
  const closeModal = () => setModal(null);

  return (
    <div className="app">
      {project && (
        <header className="app-header">
          <div className="toolbar">
            <button onClick={handleImport} disabled={busy !== null} title={`Import folder (${MOD}+I)`}>
              Import folder…
            </button>
            <button onClick={() => setModal("devices")}>Devices ({devices.length})…</button>
            <button
              aria-pressed={showPreview}
              className="toggle"
              onClick={() => setShowPreview((s) => !s)}
              title="Show or hide the preview player (V)"
            >
              Preview
            </button>
            <span className="toolbar-gap" />
            {stats.total > 0 && (
              <>
                <span className="filter toolbar">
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
                    {devices.map((d, i) => (
                      <option key={d.id} value={d.id}>
                        {deviceOptionLabel(d.nickname, i)} ({deviceCounts.get(d.id)?.total ?? 0})
                      </option>
                    ))}
                    <option value={UNKNOWN_DEVICE}>
                      0 · Unknown device ({deviceCounts.get(null)?.total ?? 0})
                    </option>
                  </select>
                </label>
              </>
            )}
          </div>
        </header>
      )}

      {failure && (
        <div className="error-banner" role="alert">
          {failure}
          <button className="small" onClick={() => setFailure(null)} aria-label="Dismiss">
            ✕
          </button>
        </div>
      )}

      <div className="workspace">
        <main className="app-content">
          {!project ? (
            <WelcomeView
              recent={recent}
              onImport={handleImport}
              onOpen={handleOpen}
              onOpenRecent={handleOpenRecent}
            />
          ) : project.clips.length === 0 ? (
            <div className="welcome">
              <p>This project has no clips yet.</p>
              <button onClick={handleImport} disabled={busy !== null}>
                Import folder… ({MOD}+I)
              </button>
            </div>
          ) : (
            <ClipGrid
              days={visibleDays}
              devices={devices}
              selectedClipId={selectedClipId}
              onSelect={setSelectedClipId}
              onToggleInclude={toggleInclude}
              onAssignDevice={(clipId, deviceId) => assignDevice(clipId, deviceId)}
            />
          )}
        </main>
        {showPreview && project && project.clips.length > 0 && (
          <aside className="preview-pane" aria-label="Preview">
            {selectedItem ? (
              <PreviewPane
                key={`${selectedItem.clip.id}|${playerPrefs.originalQuality}`}
                item={selectedItem}
                prefs={playerPrefs}
                onPrefsChange={setPlayerPrefs}
                onSetRanges={(ranges) => {
                  const clipId = selectedItem.clip.id;
                  editClip(clipId, (p) => setClipRanges(p, clipId, ranges), false);
                }}
                videoRef={videoRef}
              />
            ) : (
              <p className="muted">Select a clip to preview it.</p>
            )}
          </aside>
        )}
      </div>

      {selectedItem && (
        <ClipDetailsBar
          key={detailsBarKey(selectedItem)}
          item={selectedItem}
          onSetCapturedAt={setCapturedAt}
          onShowMetadata={() => setModal("metadata")}
          dateInputRef={dateInputRef}
        />
      )}

      <StatusBar
        projectName={projectName}
        dirty={dirty}
        stats={stats}
        visibleCount={visibleOrder.length}
        importing={busy === "importing" ? { progress } : null}
        busyLabel={busy === "saving" ? "Saving" : busy === "loading" ? "Opening" : null}
        problemCount={importErrors.length}
        onShowProblems={() => setModal("problems")}
        onShowShortcuts={() => setModal("shortcuts")}
        background={project ? backgroundPreviews : null}
        backgroundPaused={backgroundPaused}
        onToggleBackgroundPaused={() => setBackgroundPaused((p) => !p)}
      />

      {modal === "shortcuts" && <ShortcutsModal onClose={closeModal} />}
      {modal === "metadata" && selectedItem && (
        <MetadataModal source={selectedItem.source} onClose={closeModal} />
      )}
      {modal === "devices" && project && (
        <Modal title="Devices" onClose={closeModal} className="wide">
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
        </Modal>
      )}
      {modal === "problems" && (
        <Modal title={`Import problems (${importErrors.length})`} onClose={closeModal} className="wide">
          <ul className="problem-list">
            {importErrors.map((e, i) => (
              <li key={i}>
                <code>{e.path}</code>
                <div>{e.message}</div>
              </li>
            ))}
          </ul>
        </Modal>
      )}
      {modal === "about" && (
        <Modal title={`About ${APP_NAME}`} onClose={closeModal}>
          <p>
            <strong>{APP_NAME}</strong> {appVersion && `version ${appVersion}`}
          </p>
          <p>Import, cull and organize vacation videos.</p>
          <p className="muted">Metadata by ExifTool (Phil Harvey); thumbnails by FFmpeg.</p>
        </Modal>
      )}
    </div>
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
