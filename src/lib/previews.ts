// Preview copies (720p H.264 made by FFmpeg, see src-tauri/src/preview.rs):
// what this session knows about them, and the background job that makes
// one for every clip after import/open so playback and scrubbing are smooth.
import { useEffect, useRef, useState } from "react";
import { preparePreview } from "./api";

/** content hash -> path of its preview copy, for copies known to exist. */
export const previewCache = new Map<string, string>();
/** Hashes whose original file the webview couldn't play. */
export const unplayableOriginals = new Set<string>();
/**
 * Set once a preview copy itself fails to play: then video playback is
 * what's broken on this machine, and making more copies won't help.
 */
export const playbackState = { previewsDontPlay: false };

export interface PreviewJob {
  path: string;
  hash: string;
  durationSeconds: number | null;
}

export interface BackgroundStatus {
  done: number;
  failed: number;
  total: number;
  /** True while copies remain to be made (paused or not). */
  active: boolean;
}

/**
 * Makes a preview copy of each job, one at a time, in the order given,
 * skipping ones already made. Restarts only when the set of files changes
 * (not on every edit), and stops when `jobs` is replaced or emptied.
 */
export function useBackgroundPreviews(jobs: PreviewJob[], paused: boolean): BackgroundStatus {
  const [status, setStatus] = useState<BackgroundStatus>({ done: 0, failed: 0, total: 0, active: false });
  const pausedRef = useRef(paused);
  pausedRef.current = paused;
  const jobsRef = useRef(jobs);
  jobsRef.current = jobs;
  // Restart when the set of files changes, not when edits reorder them.
  const key = jobs
    .map((j) => j.hash)
    .sort()
    .join(",");

  useEffect(() => {
    const list = jobsRef.current;
    let cancelled = false;
    (async () => {
      let done = 0;
      let failed = 0;
      setStatus({ done, failed, total: list.length, active: list.length > 0 });
      for (const job of list) {
        while (pausedRef.current && !cancelled) await sleep(300);
        if (cancelled) return;
        if (!previewCache.has(job.hash)) {
          try {
            // Already-made copies come straight back from Rust's cache.
            previewCache.set(job.hash, await preparePreview(job.path, job.hash, job.durationSeconds, true));
          } catch {
            failed += 1; // e.g. an unreadable file; the player shows details if it's opened
          }
        }
        if (cancelled) return;
        done += 1;
        setStatus({ done, failed, total: list.length, active: done < list.length });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [key]);

  return status;
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
