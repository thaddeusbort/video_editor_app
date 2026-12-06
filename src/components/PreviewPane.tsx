import { useEffect, useRef, useState } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { preparePreview, PREVIEW_PROGRESS_EVENT, type PreviewProgress } from "../lib/api";
import { playbackState, previewCache, unplayableOriginals } from "../lib/previews";
import {
  applyTrimAction,
  isTrimmed,
  keptSeconds,
  moveEdge,
  normalizeRanges,
  playablePosition,
  TRIM_ACTION_LABELS,
  type TrimAction,
} from "../lib/trim";
import { formatDuration } from "../lib/format";
import type { TimelineItem } from "../lib/timeline";
import type { InOutRange } from "../types/project";

type Mode =
  | { kind: "original" }
  | { kind: "preparing" }
  | { kind: "preview"; path: string }
  | { kind: "failed"; message: string };

const NO_PLAYBACK =
  "Video playback doesn't seem to work on this system: a preview copy couldn't be played either.";

export interface PlayerPrefs {
  autoplay: boolean;
  /** Play only the kept parts of a trimmed clip. */
  skipCuts: boolean;
  /** Play the original file even when a smoother preview copy exists. */
  originalQuality: boolean;
}

interface Props {
  item: TimelineItem;
  prefs: PlayerPrefs;
  onPrefsChange: (prefs: PlayerPrefs) => void;
  /**
   * Replaces the clip's kept ranges. `label` names the edit for undo;
   * `gesture` marks one step of a drag, which undo treats as a whole.
   */
  onSetRanges: (ranges: InOutRange[], label: string, gesture?: boolean) => void;
  videoRef: React.RefObject<HTMLVideoElement>;
}

/**
 * Plays the selected clip and trims it.
 *
 * Plays the clip's preview copy when one exists (smoother; made in the
 * background after import), unless "Original quality" is on. Otherwise
 * tries the original file and, if the webview can't play it, asks Rust for
 * a preview copy.
 *
 * Render with `key={clip id}` so every clip starts from a clean state and a
 * late result for one clip can never show up on another.
 */
export default function PreviewPane({ item, prefs, onPrefsChange, onSetRanges, videoRef }: Props) {
  const { source, clip } = item;
  const [mode, setMode] = useState<Mode>(() => {
    const ready = previewCache.get(source.hash);
    if (ready && (!prefs.originalQuality || unplayableOriginals.has(source.hash))) {
      return { kind: "preview", path: ready };
    }
    if (!unplayableOriginals.has(source.hash)) return { kind: "original" };
    return playbackState.previewsDontPlay ? { kind: "failed", message: NO_PLAYBACK } : { kind: "preparing" };
  });
  const [fraction, setFraction] = useState<number | null>(null);
  const [time, setTime] = useState(0);
  const [videoDuration, setVideoDuration] = useState<number | null>(null);
  // Whether this pane is still mounted, so a slow preview doesn't update a
  // pane that's gone. Set on mount as well as cleared on unmount: React's
  // development mode mounts twice, and a flag that's only ever cleared
  // would stay false.
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => void (alive.current = false);
  }, []);

  const duration = source.durationSeconds ?? videoDuration;
  const ranges = duration ? normalizeRanges(clip.inOutRanges, duration) : null;
  const trimmed = !!(duration && ranges && isTrimmed(ranges, duration));

  useEffect(() => {
    const unlisten = listen<PreviewProgress>(PREVIEW_PROGRESS_EVENT, (e) => {
      if (e.payload.hash === source.hash) setFraction(e.payload.fraction);
    });
    return () => void unlisten.then((fn) => fn());
  }, [source.hash]);

  async function makePreview() {
    setMode({ kind: "preparing" });
    try {
      const path = await preparePreview(source.path, source.hash, source.durationSeconds);
      previewCache.set(source.hash, path);
      if (alive.current) setMode({ kind: "preview", path });
    } catch (err) {
      if (alive.current) setMode({ kind: "failed", message: String(err) });
    }
  }

  // Started from a known-unplayable original (see the initial state).
  useEffect(() => {
    if (mode.kind === "preparing") makePreview();
  }, []);

  function originalWontPlay() {
    unplayableOriginals.add(source.hash);
    if (playbackState.previewsDontPlay) setMode({ kind: "failed", message: NO_PLAYBACK });
    else makePreview();
  }

  const src =
    mode.kind === "original"
      ? convertFileSrc(source.path)
      : mode.kind === "preview"
        ? convertFileSrc(mode.path)
        : null;
  const poster = source.thumbnailPath ? convertFileSrc(source.thumbnailPath) : undefined;

  // Track the playhead (smoothly while playing) and, with "Skip cut parts",
  // jump over cut-out parts and stop after the last kept part.
  const rangesRef = useRef(ranges);
  rangesRef.current = trimmed && prefs.skipCuts ? ranges : null;
  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    let raf = 0;
    const tick = () => {
      const rs = rangesRef.current;
      if (rs) {
        const p = playablePosition(rs, v.currentTime);
        if (p === null) {
          v.pause();
          v.currentTime = rs[rs.length - 1].endSeconds;
        } else if (p !== v.currentTime) {
          v.currentTime = p;
        }
      }
      setTime(v.currentTime);
      if (!v.paused) raf = requestAnimationFrame(tick);
    };
    const onPlay = () => {
      const rs = rangesRef.current;
      // From a cut-out part, start at the next kept part; from the end of the
      // last one (where playback stops), start over at the first.
      if (rs) {
        const atEnd = v.currentTime >= rs[rs.length - 1].endSeconds - 0.05;
        if (atEnd) v.currentTime = rs[0].startSeconds;
        else {
          const p = playablePosition(rs, v.currentTime);
          if (p !== null && p !== v.currentTime) v.currentTime = p;
        }
      }
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(tick);
    };
    const onTime = () => setTime(v.currentTime);
    v.addEventListener("play", onPlay);
    v.addEventListener("seeked", onTime);
    v.addEventListener("timeupdate", onTime);
    return () => {
      cancelAnimationFrame(raf);
      v.removeEventListener("play", onPlay);
      v.removeEventListener("seeked", onTime);
      v.removeEventListener("timeupdate", onTime);
    };
  }, [src]);

  function seek(t: number) {
    const v = videoRef.current;
    if (v) v.currentTime = t;
    setTime(t);
  }

  function trim(action: TrimAction) {
    if (!duration || !ranges) return;
    onSetRanges(
      applyTrimAction(action, ranges, videoRef.current?.currentTime ?? time, duration),
      TRIM_ACTION_LABELS[action],
    );
  }

  const setPref = (patch: Partial<PlayerPrefs>) => onPrefsChange({ ...prefs, ...patch });

  return (
    <div className="preview">
      <div className="preview-stage">
        {src ? (
          <video
            key={src}
            ref={videoRef}
            src={src}
            poster={poster}
            controls
            preload="metadata"
            autoPlay={prefs.autoplay}
            // Keep keyboard focus on the app, so its shortcuts keep working
            // (P plays/pauses, I/O trim...) after using the controls.
            tabIndex={-1}
            onFocus={(e) => e.currentTarget.blur()}
            onError={() => {
              if (mode.kind === "original") originalWontPlay();
              else {
                playbackState.previewsDontPlay = true;
                setMode({ kind: "failed", message: NO_PLAYBACK });
              }
            }}
            onLoadedMetadata={(e) => {
              const v = e.currentTarget;
              // Some engines play only the audio of a video track they
              // can't decode, reporting a 0x0 picture rather than an error.
              if (mode.kind === "original" && v.videoWidth === 0) return originalWontPlay();
              if (Number.isFinite(v.duration)) setVideoDuration(v.duration);
              // Start at the first kept part of a trimmed clip.
              const rs = rangesRef.current;
              if (rs && v.currentTime < rs[0].startSeconds) v.currentTime = rs[0].startSeconds;
            }}
          />
        ) : (
          <div className="preview-status" style={poster ? { backgroundImage: `url("${poster}")` } : undefined}>
            <div className="preview-status-box">
              {mode.kind === "preparing" ? (
                <>
                  <div>This clip's format can't be played directly.</div>
                  <div>
                    Making a playable preview
                    {fraction !== null && ` (${Math.round(fraction * 100)}%)`}…
                  </div>
                  {fraction !== null ? <progress value={fraction} max={1} /> : <progress />}
                </>
              ) : (
                <>
                  <div>Couldn't play this clip.</div>
                  <div className="muted preview-error">{mode.kind === "failed" && mode.message}</div>
                  <button className="small" onClick={makePreview}>
                    {mode.kind === "failed" && mode.message === NO_PLAYBACK ? "Make a preview anyway" : "Try again"}
                  </button>
                </>
              )}
            </div>
          </div>
        )}
      </div>

      {duration && ranges ? (
        <>
          <TrimBar
            ranges={ranges}
            duration={duration}
            time={time}
            onSeek={seek}
            onChange={(r) => onSetRanges(r, "Trim clip", true)}
          />
          <div className="trim-row">
            <span className="trim-time">
              {formatTime(time)} / {formatDuration(duration)}
              {trimmed && <> · kept {formatDuration(keptSeconds(ranges))}</>}
            </span>
            <span className="trim-buttons">
              <button className="small" onClick={() => trim("in")} title="Keep from the playhead (I)">
                In
              </button>
              <button className="small" onClick={() => trim("out")} title="Keep until the playhead (O)">
                Out
              </button>
              <button className="small" onClick={() => trim("split")} title="Split at the playhead (S)">
                Split
              </button>
              <button
                className="small"
                onClick={() => trim("remove")}
                disabled={ranges.length < 2}
                title="Cut out the kept part under the playhead (Delete)"
              >
                Cut part
              </button>
              <button
                className="small"
                onClick={() => onSetRanges([{ startSeconds: 0, endSeconds: duration }], "Reset trim")}
                disabled={!trimmed}
                title="Keep the whole clip again"
              >
                Reset
              </button>
            </span>
          </div>
        </>
      ) : (
        <div className="muted trim-row">Trimming becomes available once the clip's length is known.</div>
      )}

      <div className="preview-info">
        <span className="muted">
          {mode.kind === "preview" ? "Playing a 720p preview copy" : mode.kind === "original" ? "Playing the original file" : ""}
        </span>
        <span className="preview-options">
          <label title="Play only the kept parts of a trimmed clip">
            <input type="checkbox" checked={prefs.skipCuts} onChange={(e) => setPref({ skipCuts: e.target.checked })} /> Skip cut parts
          </label>
          <label title="Play the original file instead of the smoother 720p preview copy">
            <input
              type="checkbox"
              checked={prefs.originalQuality}
              onChange={(e) => setPref({ originalQuality: e.target.checked })}
            />{" "}
            Original quality
          </label>
          <label>
            <input type="checkbox" checked={prefs.autoplay} onChange={(e) => setPref({ autoplay: e.target.checked })} /> Autoplay
          </label>
        </span>
      </div>
      {mode.kind === "original" && (
        <button className="link preview-fallback" onClick={originalWontPlay}>
          Not playing properly? Use a preview copy
        </button>
      )}
    </div>
  );
}

/**
 * The clip's timeline: kept parts in colour, cut-out parts grey, the
 * playhead as a line. Click to seek; drag a kept part's edge to trim it.
 */
function TrimBar({
  ranges,
  duration,
  time,
  onSeek,
  onChange,
}: {
  ranges: InOutRange[];
  duration: number;
  time: number;
  onSeek: (t: number) => void;
  onChange: (ranges: InOutRange[]) => void;
}) {
  const barRef = useRef<HTMLDivElement>(null);
  const timeAt = (clientX: number) => {
    const rect = barRef.current!.getBoundingClientRect();
    return Math.max(0, Math.min(1, (clientX - rect.left) / rect.width)) * duration;
  };
  const pct = (t: number) => `${(t / duration) * 100}%`;

  function startDrag(e: React.PointerEvent, index: number, edge: "start" | "end") {
    e.preventDefault();
    e.stopPropagation();
    const handle = e.currentTarget as HTMLElement;
    handle.setPointerCapture(e.pointerId);
    const move = (ev: PointerEvent) => {
      const t = timeAt(ev.clientX);
      onChange(moveEdge(ranges, index, edge, t, duration));
      onSeek(t); // show the frame at the new edge while dragging
    };
    const up = () => {
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", up);
      handle.removeEventListener("pointercancel", up);
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", up);
    handle.addEventListener("pointercancel", up);
  }

  return (
    <div
      ref={barRef}
      className="trim-bar"
      role="slider"
      aria-label="Clip timeline"
      aria-valuemin={0}
      aria-valuemax={duration}
      aria-valuenow={time}
      onPointerDown={(e) => onSeek(timeAt(e.clientX))}
    >
      {ranges.map((r, i) => (
        <div
          key={i}
          className="trim-range"
          style={{ left: pct(r.startSeconds), width: pct(r.endSeconds - r.startSeconds) }}
        >
          <span
            className="trim-handle start"
            onPointerDown={(e) => startDrag(e, i, "start")}
            title="Drag to trim the start"
          />
          <span
            className="trim-handle end"
            onPointerDown={(e) => startDrag(e, i, "end")}
            title="Drag to trim the end"
          />
        </div>
      ))}
      <div className="trim-playhead" style={{ left: pct(Math.min(time, duration)) }} />
    </div>
  );
}

/** "1:05.3" - tenths matter when setting in/out points. */
function formatTime(t: number): string {
  const m = Math.floor(t / 60);
  const s = t - m * 60;
  return `${m}:${s.toFixed(1).padStart(4, "0")}`;
}
