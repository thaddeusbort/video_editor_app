# Vacation Video Importer

A Tauri v2 + React + TypeScript desktop app for culling and organizing
vacation videos. Import a folder (metadata via ExifTool, thumbnails via
FFmpeg), cull the clips day by day with keyboard shortcuts, and save the
result as a versioned project JSON. Step 2 (culling) is in progress;
trimming and export come later - see [Roadmap](#roadmap).

All filesystem access and process spawning happens in Rust (`src-tauri/src`).
The React frontend (`src/`) only calls Tauri commands and renders results.

## Prerequisites

- Rust (stable) + `cargo`
- Node.js + npm
- Tauri v2 system dependencies for your OS - see
  https://v2.tauri.app/start/prerequisites/ (on Linux this means
  `libwebkit2gtk-4.1-dev`, `libgtk-3-dev`, `librsvg2-dev`,
  `libayatana-appindicator3-dev`, `libssl-dev`, `libxdo-dev` or your
  distro's equivalents)

## Sidecar binaries (required before running)

ExifTool and FFmpeg are bundled as Tauri **sidecars** - the app spawns them
as subprocesses via `tauri-plugin-shell`, and never assumes they're on the
system `PATH`. They are not committed to this repo (binaries are
platform-specific and often large); you need to download them yourself and
place them in `src-tauri/binaries/`.

Tauri requires each sidecar to be named `<name>-<target-triple>`. Find your
target triple with:

```sh
rustc --print host-tuple
```

Common triples: `x86_64-unknown-linux-gnu`, `x86_64-pc-windows-msvc`,
`x86_64-apple-darwin`, `aarch64-apple-darwin`.

Place these two files in `src-tauri/binaries/` (see
`src-tauri/binaries/README.md`):

| Platform | `exiftool-<triple>` | `ffmpeg-<triple>` |
| --- | --- | --- |
| Windows | `exiftool-x86_64-pc-windows-msvc.exe` + `exiftool_files\` folder | `ffmpeg-x86_64-pc-windows-msvc.exe` |
| macOS (Intel) | `exiftool-x86_64-apple-darwin` | `ffmpeg-x86_64-apple-darwin` |
| macOS (Apple Silicon) | `exiftool-aarch64-apple-darwin` | `ffmpeg-aarch64-apple-darwin` |
| Linux | `exiftool-x86_64-unknown-linux-gnu` | `ffmpeg-x86_64-unknown-linux-gnu` |

Where to get them:

- **ExifTool**: https://exiftool.org
  - Windows: download the Windows zip. Current releases contain
    two things, and you need **both**:
    1. `exiftool(-k).exe` - rename it to `exiftool-x86_64-pc-windows-msvc.exe`
       (it's only a small launcher).
    2. the `exiftool_files\` folder (bundled Perl runtime + ExifTool
       libraries) - copy the whole folder, unrenamed, to
       `src-tauri\binaries\exiftool_files\`.

    The launcher looks for `exiftool_files\` next to wherever it runs from.
    `src-tauri/tauri.windows.conf.json` bundles that folder as a resource,
    which places it next to `exiftool.exe` both in `target\debug` /
    `target\release` during development and in the installed app. Without
    it, imports fail with "exiftool failed to start ... Could not find
    ...\exiftool_files\perl5*.dll".
  - macOS/Linux: ExifTool ships as a Perl script (`exiftool`) plus a `lib/`
    directory of Perl modules - it is **not** a single self-contained
    binary on these platforms. The simplest reliable option is to install
    ExifTool via your package manager (`brew install exiftool` /
    `apt install libimage-exiftool-perl`) and copy the resulting `exiftool`
    script to `src-tauri/binaries/exiftool-<triple>` - this works as long
    as `perl` is available on the machine running the app (true for
    essentially all Mac/Linux systems). For a fully self-contained bundle
    you'd need a packaged/compiled ExifTool build instead; that's out of
    scope for this step.
  - Make the file executable: `chmod +x src-tauri/binaries/exiftool-<triple>`.
- **FFmpeg**: static builds are available from
  https://ffmpeg.org/download.html (e.g. johnvansickle.com builds for
  Linux, evermeet.cx for macOS, gyan.dev for Windows). Grab the `ffmpeg`
  executable (not `ffprobe`/`ffplay`) and place/rename it as above, then
  `chmod +x` on macOS/Linux.

`tauri.conf.json`'s `bundle.externalBin` and
`src-tauri/capabilities/default.json`'s `shell:allow-execute` permission
are already configured to allow exactly these two sidecars - no further
config is needed once the binaries are in place.

## Setup

```sh
npm install
```

Then place the sidecar binaries as described above.

## Running

```sh
npm run tauri dev
```

## Using the app

The window has a menu bar (**File**, **Edit**, **View**, **Help**), a fixed toolbar
at the top, the clip grid (the only part that scrolls), a details bar for
the selected clip and a status bar at the bottom.

1. **File › Import Folder…** (<kbd>Ctrl</kbd>+<kbd>I</kbd>). Every video
   under the folder is read; progress shows in the status bar. Files that
   had problems are counted there too; click the count for the list.
2. **Cull.** Clips are grouped by the day they were shot and sorted by
   time. Click a clip, or use <kbd>←</kbd>/<kbd>→</kbd>, <kbd>K</kbd> keep,
   <kbd>X</kbd> reject. The **All / Kept / Rejected** buttons and the
   **Device** menu filter the grid; the status bar shows how many clips
   are kept and the running length of the kept clips.
3. **Name your devices** in **Devices…** on the toolbar. Import groups
   clips into devices by the camera make/model in their metadata; rename
   them ("Drone", "Sam's phone"). Two identical phones look the same in
   metadata, so to split them: **Add device**, then move clips to it with
   the menu on each clip, or filter to that phone's clips and press the new
   device's number on each clip that belongs to it.
4. **Fix dates.**
   - *A whole device's clock was off* (a drone recording UTC, a camera
     still on home time, a clock a few minutes out): enter a **clock
     offset** for it in Devices, like `+13:00`, `-1:30` or `+0:03:20`. Its
     clips move to the corrected times and days, marked **±** on the card.
   - *One clip's date is wrong or missing*: edit **Date & time** in the
     details bar (or press <kbd>T</kbd>). Hand-set times are marked **✎**
     and take priority over the device offset; **Use recorded time** undoes
     it.
5. **File › Save / Save As… / Open Project… / Open Recent / New Project.**
   Keep/reject decisions, devices and date fixes are stored in the project
   file. Projects you open or save appear under **Open Recent** and on the
   start screen. Older project files open normally and are upgraded when
   saved. New, open, import and exit all ask first if there are unsaved
   changes; the window title shows ● while there are.

**Undo/redo:** <kbd>Ctrl</kbd>+<kbd>Z</kbd> undoes the last change -
keep/reject, devices, dates, trims - and <kbd>Ctrl</kbd>+<kbd>Y</kbd> or
<kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>Z</kbd> redoes it (also in
**Edit**). The clip that changed is selected again and the status bar says
what was undone. A whole drag of a trim handle, or typing a device name,
undoes as one step. While typing in a text field, <kbd>Ctrl</kbd>+<kbd>Z</kbd>
undoes the typing as usual. Undoing back to the last save clears the
unsaved marker. History starts afresh when a project is opened, imported or
created, and isn't saved in the project file.

**Full screen:** <kbd>F11</kbd> (<kbd>Ctrl</kbd>+<kbd>Cmd</kbd>+<kbd>F</kbd>
on macOS) or **View › Toggle Full Screen**; <kbd>Esc</kbd> leaves it.

**Keyboard shortcuts:** press <kbd>Ctrl</kbd>+<kbd>/</kbd> (also
<kbd>Ctrl</kbd>+<kbd>?</kbd>, <kbd>F1</kbd>, or <kbd>?</kbd>), or use
**Help › Keyboard Shortcuts**, for the full list. On macOS, <kbd>Cmd</kbd>
replaces <kbd>Ctrl</kbd>.

**Preview:** the pane to the right of the grid plays the selected clip
(<kbd>P</kbd> play/pause, <kbd>Shift</kbd>+<kbd>←</kbd>/<kbd>→</kbd> jump
5 s, <kbd>V</kbd> show/hide). After an import or open, smooth 720p preview
copies of every clip are made in the background (progress and Pause in the
status bar); the player uses them once ready, unless **Original quality**
is ticked. Formats the system can't play at all (often HEVC on Windows,
AVI, MTS) get their copy made right away when selected.

**Trimming:** the bar under the player shows the clip's kept parts in
colour and cut-out parts striped. At the playhead, <kbd>I</kbd> keeps from
here, <kbd>O</kbd> keeps until here, <kbd>S</kbd> splits the part in two
and <kbd>Delete</kbd> cuts out the part under the playhead - so removing
the middle of a clip is: split at its start, split at its end, Delete
inside it. Drag a kept part's edges to fine-tune; click the bar to seek;
**Reset** keeps the whole clip again. With **Skip cut parts** on, playback
jumps over cut-out parts and stops after the last kept part. Cards show
the kept length (✂) and a strip of the kept parts; the status bar shows
the kept running time against all footage.

**Metadata viewer:** **Metadata…** in the details bar (or <kbd>M</kbd>)
lists every tag ExifTool reported for the selected clip, with a filter and
a copy button: useful when a device or date isn't detected.

Capture times are shown as the local time the camera recorded (a clip shot
at 23:30 in New Zealand stays on that day), never converted to the
timezone of the computer viewing the project. The original metadata time
is never modified; corrections are stored alongside it and the details bar
shows both.

## Tests

```sh
npm test                                         # frontend logic (Node 22.6+ built-in runner, no extra deps)
cargo test --manifest-path src-tauri/Cargo.toml  # Rust backend
```

## Verifying the sidecar/import pipeline without the UI

Example binaries exercise the backend directly against a real Tauri
runtime (useful for confirming your sidecar binaries are wired up
correctly without clicking through the UI):

```sh
# Runs a real import against a folder and prints the resulting ImportOutcome JSON
IMPORT_SMOKE_TEST_DIR=/path/to/some/videos cargo run --example import_smoke_test --manifest-path src-tauri/Cargo.toml

# Round-trips save_project/load_project; checks modifiedAt stamping and schema-version rejection
PROJECT_JSON_PATH=/path/to/project.json cargo run --example roundtrip_smoke_test --manifest-path src-tauri/Cargo.toml

# Imports a folder, then makes a preview copy of every clip, printing progress and results
PREVIEW_SMOKE_TEST_DIR=/path/to/some/videos cargo run --example preview_smoke_test --manifest-path src-tauri/Cargo.toml
```

## Architecture

- **Data model**: `src/types/project.ts` (TypeScript) and
  `src-tauri/src/models.rs` (Rust) define the same versioned schema
  (`schemaVersion: 3`, centralized as a constant in both files). Keep them
  in sync by hand when the schema changes.
- **Tag mapping**: `src-tauri/src/metadata.rs` is the one place that maps
  ExifTool tags to `SourceFile` fields, with the fallback order documented
  inline. The full ExifTool JSON blob is preserved per file in
  `rawMetadata` so unmapped tags (DJI maker notes, XMP, etc.) aren't lost.
- **Hashing**: `src-tauri/src/hashing.rs` uses a partial hash (file size +
  first/last 64 KB), not a full-file SHA - see the comment there for why.
- **Thumbnails**: `src-tauri/src/thumbnails.rs` grabs a poster frame ~2s in
  (falling back to frame 0 for very short clips) and caches it in the app
  data directory, keyed by content hash.
- **Trimming** (`src/lib/trim.ts`): kept parts are `Clip.inOutRanges`
  (sorted, non-overlapping, seconds into the source file). I/O/split/cut
  and edge dragging are pure functions that never leave slivers shorter
  than 0.1 s or remove the last part. Times line up between originals and
  preview copies, which keep the source's timeline.
- **Background preview copies** (`src/lib/previews.ts`): after import or
  open, every clip gets a preview copy, one at a time in timeline order,
  with FFmpeg limited to 2 threads so the app stays responsive. Restarts
  only when the set of files changes; pausable.
- **Preview player** (`src/components/PreviewPane.tsx`,
  `src-tauri/src/preview.rs`): videos load through Tauri's asset protocol
  (which supports range requests, so seeking works). Access is granted at
  runtime for exactly the project's video files on import/open - not
  folders, nothing else. If the original won't play, `prepare_preview`
  makes a 720p H.264/AAC MP4 (first video + audio stream, `+faststart`)
  into the app data `previews/` folder by content hash, emitting
  `preview-progress`; a per-hash lock stops duplicate FFmpeg runs, and
  previews can only be made of files the project granted.
- **Commands**: `src-tauri/src/commands.rs` exposes `import_folder`,
  `save_project`, `load_project`, and `get_supported_extensions`
  (extension list centralized in `src-tauri/src/extensions.rs`). A bad file
  never aborts the whole import - problems are collected into
  `ImportOutcome.errors` and shown in the UI.
- **Import progress**: `import_folder` emits an `import-progress` event
  (`ImportProgress` in both type files) as it moves through scanning,
  fingerprinting, metadata and thumbnails; the UI shows it as a step label
  and progress bar.
- **Timeline & culling** (`src/lib/timeline.ts`, `src/lib/culling.ts`):
  pure functions that sort clips by recorded wall-clock time, group them
  into days, apply keep/reject edits and total the kept duration from each
  clip's in/out ranges. The project lives in React state and is persisted
  through `save_project`; no state-management library.
- **Devices**: `src-tauri/src/devices.rs` creates a device per detected
  make/model on import and assigns clips to them; `src/lib/devices.ts`
  holds the rename/add/remove/reassign edits.
- **Schema upgrades**: `src-tauri/src/migrations.rs` walks older project
  files forward one schema version at a time when they're opened (v1 → v2
  builds devices; v2 → v3 adds device clock offsets). A schema bump means: bump `SCHEMA_VERSION` in both type
  files and add one step there.
- **Dates** (`src/lib/dates.ts`): a clip's effective time is its hand-set
  time (`Clip.manualOverrides.capturedAt`), else its metadata time moved by
  its device's `clockOffsetSeconds`. Sorting and day grouping use the
  effective time.
- **Undo/redo** (`src/lib/history.ts`): every edit already returns a new
  project object (unchanged parts shared), so history is a stack of earlier
  project objects with a label and the clip to re-select - no diffing or
  command objects. Edits with the same key within 1.5 s (a drag, typing a
  name) merge into one step; history is capped at 200 steps and kept in
  memory only. "Unsaved" means the current project object isn't the one
  last saved or opened, so undoing back to it is clean again.
- **Menu**: `src-tauri/src/menu.rs` builds the native menu and forwards
  clicks to the frontend as a `menu-action` event; `src/lib/menu.ts` maps
  the same shortcuts on the frontend. A shortcut can reach both the menu
  and the page, depending on the platform, so the frontend drops the
  second copy of an action that arrives from the *other* source within a
  moment; quick repeats from one source (tapping Ctrl+Z) all count. The recent-projects list lives in Rust
  (`src-tauri/src/recent.rs`, saved as `recent-projects.json` in the app
  config directory), which rebuilds the Open Recent submenu when it changes.
- **Device detection**: make/model come from `QuickTime:Make/Model`
  (Apple, older DJI), `QuickTime:AndroidManufacturer/AndroidModel`
  (Android phones), `EXIF:` or `XMP:Make/Model`. Current DJI drones and
  cameras write no make/model at all; as a fallback an `Encoder` tag
  starting with "DJI" is used as the device name. When a project is opened,
  clips with no detected device are re-checked against the stored
  metadata, so mapping improvements apply without re-importing.
- **Saving**: `save_project` stamps `modifiedAt` and writes via a temp file
  plus rename, so an interrupted save can't leave a half-written project.
  `load_project` upgrades older files and refuses ones from a newer version.

## Roadmap

**Where things stand:** steps 1-3 (import, culling, trimming) are built.
Step 4 (export) is next, once its output format is decided. Items marked
**(decide)** need a call before work starts.

### Step 1 - Import & metadata (done)

- [x] Recursive folder scan with an editable extension list
- [x] Batch ExifTool metadata extraction with a central tag mapping;
      full raw metadata kept per file
- [x] Cached poster-frame thumbnails via FFmpeg, keyed by content hash
- [x] Versioned project file with upgrades from older versions (now v3)
- [x] Per-file error reporting; import progress
- [x] ExifTool and FFmpeg bundled as sidecars (incl. Windows `exiftool_files`)

### Step 2 - Culling & organizing (done)

- [x] Clip grid sorted by capture time and grouped by day
- [x] Keep/reject with keyboard shortcuts; All/Kept/Rejected filter and
      kept running time
- [x] Device nicknames: devices detected from make/model (Apple, Android,
      XMP, DJI Encoder fallback), renamable, hand-added devices to split
      identical phones, device filter and 0–9 shortcuts (schema v2)
- [x] Date fixes: per-device clock offset (schema v3) and per-clip hand-set
      date & time; device fixes via reassignment
- [x] Preview player: plays originals, falls back to cached 720p preview
      copies for formats the system can't play; access limited to the
      project's own files
- [x] Desktop app shell: native File/Edit/View/Help menus with Open Recent,
      shortcuts dialog, status bar, fixed toolbar, metadata viewer,
      unsaved-changes prompts, no browser right-click menu, full screen
- [x] Undo/redo for all project edits (in memory, per session)

### Step 3 - Trimming (done)

- [x] In/out points at the playhead (<kbd>I</kbd>/<kbd>O</kbd>), split
      (<kbd>S</kbd>) and cut out (<kbd>Delete</kbd>) for several kept parts
      per clip; draggable edges; reset
- [x] Trim timeline in the player, kept-part strip and ✂ length on cards;
      kept running time follows trims
- [x] Playback that skips cut-out parts
- [x] Background preview copies of every clip for smooth playback and
      scrubbing (pausable), used unless "Original quality" is on

### Step 4 - Export (next, format to be decided)

- [ ] Render the kept parts of kept clips in capture order with FFmpeg:
      stream copy when codecs match, re-encode otherwise, with progress
- [ ] Output shape **(decide, not needed yet)**: one movie, one file per
      day, and/or an edit list for another editor

### Decisions made

- Linux video playback: not needed (WebKitGTK won't play video from
  `asset://`; Windows and macOS are unaffected).
- Background preview copies: yes (done).
- `ManualOverrides.make`/`model`: kept for now, though unused - moving a
  clip to another device does that job.

### Open decisions

- **Export format** - see step 4.
- **Generated types:** TS and Rust types are synced by hand; generating the
  TS side from Rust (ts-rs or specta) would add a dependency.

### Known issues

- Current DJI drones/cameras store their model only in an embedded
  telemetry stream, which ExifTool reads only with `-ee` (slow: it walks
  every frame) and version 13.05+. Until a fast way to read just the first
  sample exists, DJI devices rely on the Encoder-tag fallback or a manual
  rename/reassign.
- The preview copy cache (`previews/` in the app data folder) is never
  cleaned up, and copies are now made for every clip: a large trip can use
  a few GB. Needs a "clear cache" command or size limit.
- Add a folder to an existing project, or re-import, matching files by hash
  so culling decisions survive and moved files are found again.
- Thumbnails and preview copies live in a per-machine cache, so a project
  opened on another computer shows none until they're regenerated.
- Import fingerprints and thumbnails files one at a time; parallelize
  thumbnail extraction and add a cancel button for large folders.
- macOS/Linux still rely on the system's Perl for ExifTool; bundle a
  self-contained build before distributing.
- CSP is disabled (`security.csp: null`); tighten before shipping.
