// Shared test data for the *.test.ts files (not used by the app).
// Uses `import type` only, so it runs under `node --test` as-is.
import type { Project } from "../types/project";

/** A project with one source file + one kept clip per entry, no devices. */
export function project(
  files: { name: string; capturedAt: string | null; seconds?: number }[],
): Project {
  return {
    schemaVersion: 1,
    createdAt: "2026-01-01T00:00:00Z",
    modifiedAt: "2026-01-01T00:00:00Z",
    sourceFiles: files.map((f, i) => ({
      id: `s${i}`,
      path: `/v/${f.name}`,
      hash: `h${i}`,
      filename: f.name,
      durationSeconds: f.seconds ?? 10,
      make: null,
      model: null,
      capturedAt: f.capturedAt,
      gps: null,
      width: null,
      height: null,
      fps: null,
      thumbnailPath: null,
      rawMetadata: {},
    })),
    clips: files.map((f, i) => ({
      id: `c${i}`,
      sourceFileId: `s${i}`,
      inOutRanges: [{ startSeconds: 0, endSeconds: f.seconds ?? 10 }],
      include: true,
      deviceNicknameId: null,
      manualOverrides: null,
    })),
    devices: [],
  };
}
