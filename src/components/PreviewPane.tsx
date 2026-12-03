import { useEffect, useRef, useState } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { preparePreview, PREVIEW_PROGRESS_EVENT, type PreviewProgress } from "../lib/api";
import type { TimelineItem } from "../lib/timeline";

type Mode =
  | { kind: "original" }
  | { kind: "preparing" }
  | { kind: "preview"; path: string }
  | { kind: "failed"; message: string };

// What this session has learned, shared across clips: originals the webview
// couldn't play, and preview copies already made (by content hash).
const unplayable = new Set<string>();
const previews = new Map<string, string>();
// Set once a preview copy itself fails to play: then the problem is video
// playback on this machine, not the clip's format, and making more preview
// copies would just keep FFmpeg busy for nothing.
let previewsDontPlay = false;

const NO_PLAYBACK =
  "Video playback doesn't seem to work on this system: a preview copy couldn't be played either.";

interface Props {
  item: TimelineItem;
  autoplay: boolean;
  onAutoplayChange: (on: boolean) => void;
  videoRef: React.RefObject<HTMLVideoElement>;
}

/**
 * Plays the selected clip. Tries the original file first; if the webview
 * can't play it (unsupported codec or container) it asks Rust for a 720p
 * H.264 preview copy and plays that instead.
 *
 * Render with `key={clip id}` so every clip starts from a clean state and a
 * late result for one clip can never show up on another.
 */
export default function PreviewPane({ item, autoplay, onAutoplayChange, videoRef }: Props) {
  const { source } = item;
  const [mode, setMode] = useState<Mode>(() => {
    const ready = previews.get(source.hash);
    if (ready) return { kind: "preview", path: ready };
    if (!unplayable.has(source.hash)) return { kind: "original" };
    return previewsDontPlay ? { kind: "failed", message: NO_PLAYBACK } : { kind: "preparing" };
  });
  const [fraction, setFraction] = useState<number | null>(null);
  // Whether this pane is still mounted, so a slow preview doesn't update a
  // pane that's gone. Set on mount as well as cleared on unmount: React's
  // development mode mounts twice, and a flag that's only ever cleared
  // would stay false.
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => void (alive.current = false);
  }, []);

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
      previews.set(source.hash, path);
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
    unplayable.add(source.hash);
    if (previewsDontPlay) setMode({ kind: "failed", message: NO_PLAYBACK });
    else makePreview();
  }

  const src =
    mode.kind === "original"
      ? convertFileSrc(source.path)
      : mode.kind === "preview"
        ? convertFileSrc(mode.path)
        : null;
  const poster = source.thumbnailPath ? convertFileSrc(source.thumbnailPath) : undefined;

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
            autoPlay={autoplay}
            // Keep keyboard focus on the app, so its shortcuts keep working
            // (P plays/pauses, Shift+arrows seek) after using the controls.
            tabIndex={-1}
            onFocus={(e) => e.currentTarget.blur()}
            onError={() => {
              if (mode.kind === "original") originalWontPlay();
              else {
                previewsDontPlay = true;
                setMode({ kind: "failed", message: NO_PLAYBACK });
              }
            }}
            onLoadedMetadata={(e) => {
              // Some engines play only the audio of a video track they
              // can't decode, reporting a 0x0 picture rather than an error.
              if (mode.kind === "original" && e.currentTarget.videoWidth === 0) originalWontPlay();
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
      <div className="preview-info">
        <span className="muted">
          {mode.kind === "preview" ? "Playing a 720p preview copy" : mode.kind === "original" ? "Playing the original file" : ""}
        </span>
        <label className="preview-autoplay">
          <input
            type="checkbox"
            checked={autoplay}
            onChange={(e) => onAutoplayChange(e.target.checked)}
          />{" "}
          Autoplay
        </label>
      </div>
      {mode.kind === "original" && (
        <button className="link preview-fallback" onClick={originalWontPlay}>
          Not playing properly? Use a preview copy
        </button>
      )}
    </div>
  );
}
