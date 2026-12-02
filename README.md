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

1. **Choose folder… → Import.** Every video under the folder is read; a
   progress bar shows each stage. Problems with individual files are listed
   under "problem(s) during import" and don't stop the rest.
2. **Cull.** Clips are grouped by the day they were shot and sorted by
   time. Click a clip to select it, or use the keyboard:

   | Key | Action |
   | --- | --- |
   | <kbd>←</kbd> / <kbd>→</kbd> | Previous / next clip |
   | <kbd>Home</kbd> / <kbd>End</kbd> | First / last clip |
   | <kbd>K</kbd> | Keep, then move to the next clip |
   | <kbd>X</kbd> | Reject, then move to the next clip |
   | <kbd>Space</kbd> | Toggle keep/reject without moving |
   | <kbd>1</kbd>–<kbd>9</kbd> | Move the clip to that device (numbered in the Devices list), then next |
   | <kbd>0</kbd> | Mark the clip's device as unknown, then next |
   | <kbd>T</kbd> | Edit the selected clip's date & time (Enter to set, Escape to cancel) |
   | <kbd>Ctrl</kbd>/<kbd>Cmd</kbd>+<kbd>S</kbd> | Save |

   The **All / Kept / Rejected** buttons and the **Device** menu filter the
   grid. The summary line shows how many clips are kept and the running
   length of the kept clips.
3. **Name your devices.** Import groups clips into devices by the camera
   make/model in their metadata. In the **Devices** list, rename them
   ("Drone", "Sam's phone"). Two identical phones look the same in
   metadata, so to split them: **Add device**, then move clips to it with
   the menu on each clip, or filter to that phone's clips and press the new
   device's number on each clip that belongs to it. A clip's device can be
   changed the same way if metadata got it wrong.
4. **Fix dates.**
   - *A whole device's clock was off* (a drone recording UTC, a camera
     still on home time, a clock a few minutes out): enter a **clock
     offset** for it in the Devices list, like `+13:00`, `-1:30` or
     `+0:03:20`. Its clips move to the corrected times and days, marked
     **±** on the card. The offset is stored, so it can be changed or
     cleared later and applies to that device's clips in future imports.
   - *One clip's date is wrong or missing*: select it and edit **Date &
     time** in the bar at the bottom (or press <kbd>T</kbd>). Hand-set
     times are marked **✎** and take priority over the device offset; **Use
     recorded time** undoes it.
5. **Save / Save as… / Open project….** Keep/reject decisions, devices and
   date fixes are stored in the project file. Project files from older
   versions of the app open normally and are upgraded when you save.
   Importing, opening another project or closing the window asks first if
   there are unsaved changes.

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

Two example binaries exercise the backend directly against a real Tauri
runtime (useful for confirming your sidecar binaries are wired up
correctly without clicking through the UI):

```sh
# Runs a real import against a folder and prints the resulting ImportOutcome JSON
IMPORT_SMOKE_TEST_DIR=/path/to/some/videos cargo run --example import_smoke_test --manifest-path src-tauri/Cargo.toml

# Round-trips save_project/load_project; checks modifiedAt stamping and schema-version rejection
PROJECT_JSON_PATH=/path/to/project.json cargo run --example roundtrip_smoke_test --manifest-path src-tauri/Cargo.toml
```

## Architecture

- **Data model**: `src/types/project.ts` (TypeScript) and
  `src-tauri/src/models.rs` (Rust) define the same versioned schema
  (`schemaVersion: 1`, centralized as a constant in both files). Keep them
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
- **Saving**: `save_project` stamps `modifiedAt` and writes via a temp file
  plus rename, so an interrupted save can't leave a half-written project.
  `load_project` upgrades older files and refuses ones from a newer version.

## Roadmap

A proposed plan, not a commitment - items marked **(decide)** need a call
before work starts. The data model already reserves fields for steps 2-3
(`include`, `deviceNicknameId`, `manualOverrides`, `inOutRanges`).

### Step 1 - Import & metadata (done)

- [x] Recursive folder scan with an editable extension list
- [x] Batch ExifTool metadata extraction with a central tag mapping;
      full raw metadata kept per file
- [x] Cached poster-frame thumbnails via FFmpeg, keyed by content hash
- [x] Versioned project file (schema v1); save, save as, open
- [x] Per-file error reporting; import progress indicator
- [x] ExifTool and FFmpeg bundled as sidecars (incl. Windows `exiftool_files`)

### Step 2 - Culling & organizing

- [x] Clip grid sorted by capture time and grouped by day, replacing the table
- [x] Keep/reject (`include`) with keyboard shortcuts for fast culling;
      All/Kept/Rejected filter and kept-duration total
- [ ] Clip preview player. Needs the asset-protocol scope widened from the
      thumbnail cache to source video folders **(decide: scope approach)**
- [x] Device nicknames ("Drone", "Sam's phone"): devices detected from
      make/model, renamable, plus hand-added devices for telling identical
      phones apart; device filter and 0–9 shortcuts. Schema v2, with v1
      files upgraded on open
- [x] Manual date fixes: per-device clock offset (schema v3) and per-clip
      hand-set date & time. Device fixes are the device reassignment above
- [x] Unsaved-changes tracking and a prompt before import, open or closing
      the window discards them

### Step 3 - Trimming

- [ ] Set in/out points in the player; several ranges per clip
- [ ] Smooth scrubbing for 4K/HEVC/drone footage, likely via low-res proxy
      files generated in the background **(decide: proxies or not)**

### Step 4 - Export

- [ ] Render the included ranges in capture order with FFmpeg: stream copy
      when codecs match, re-encode otherwise, with progress events
- [ ] Output shape **(decide)**: one movie, one file per day, and/or an
      edit list for another editor

### Cross-cutting / known issues

- Add a folder to an existing project, or re-import, matching files by hash
  so culling decisions survive and moved files are found again.
- Thumbnails live in a per-machine cache, so a project opened on another
  computer shows none; regenerate missing ones on open.
- Import fingerprints and thumbnails files one at a time; parallelize
  thumbnail extraction and add a cancel button for large folders.
- macOS/Linux still rely on the system's Perl for ExifTool; bundle a
  self-contained build before distributing.
- CSP is disabled (`security.csp: null`); tighten before shipping.
- TS and Rust types are synced by hand; consider generating the TS side
  from Rust (e.g. ts-rs or specta) **(decide: worth the dependency?)**
