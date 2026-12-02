import type { ImportPhase, ImportProgress } from "../types/project";

const PHASE_LABELS: Record<ImportPhase, string> = {
  scanning: "Scanning folder",
  hashing: "Fingerprinting files",
  metadata: "Reading metadata",
  thumbnails: "Extracting thumbnails",
};
const PHASE_ORDER: ImportPhase[] = ["scanning", "hashing", "metadata", "thumbnails"];

export default function ImportProgressView({ progress }: { progress: ImportProgress | null }) {
  const phase = progress?.phase ?? "scanning";
  const step = PHASE_ORDER.indexOf(phase) + 1;
  // No total yet (scanning) -> omit `value` so the bar shows as indeterminate.
  const known = progress !== null && progress.total > 0;
  return (
    <div style={{ margin: "1rem 0" }}>
      <div>
        Step {step} of {PHASE_ORDER.length}: {PHASE_LABELS[phase]}
        {known && ` (${progress.current} of ${progress.total})`}…
      </div>
      {known ? (
        <progress value={progress.current} max={progress.total} style={{ width: "100%" }} />
      ) : (
        <progress style={{ width: "100%" }} />
      )}
    </div>
  );
}
