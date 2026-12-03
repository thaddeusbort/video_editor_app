import { formatDuration } from "../lib/format";
import { modKeyLabel } from "../lib/menu";
import type { CullStats } from "../lib/culling";
import type { ImportPhase, ImportProgress } from "../types/project";

const PHASE_LABELS: Record<ImportPhase, string> = {
  scanning: "Scanning folder",
  hashing: "Fingerprinting files",
  metadata: "Reading metadata",
  thumbnails: "Extracting thumbnails",
};
const PHASE_ORDER: ImportPhase[] = ["scanning", "hashing", "metadata", "thumbnails"];

interface Props {
  /** File name of the open project; null = no project open. */
  projectName: string | null;
  dirty: boolean;
  stats: CullStats;
  /** Clips shown under the current filters. */
  visibleCount: number;
  /** Non-null while an import runs (null progress = just started). */
  importing: { progress: ImportProgress | null } | null;
  busyLabel: string | null;
  problemCount: number;
  onShowProblems: () => void;
  onShowShortcuts: () => void;
}

/** Bottom status bar: project, culling totals, background work, help. */
export default function StatusBar(p: Props) {
  return (
    <footer className="status-bar">
      <span className="status-project" title={p.dirty ? "Unsaved changes" : undefined}>
        {p.projectName === null ? "No project" : p.projectName}
        {p.dirty && <span className="status-dirty"> ● Unsaved</span>}
      </span>

      {p.projectName !== null && p.stats.total > 0 && (
        <span>
          <strong>{p.stats.kept}</strong> of {p.stats.total} clips kept ·{" "}
          <strong>{formatDuration(p.stats.keptSeconds)}</strong> of{" "}
          {formatDuration(p.stats.totalSeconds)}
          {p.visibleCount !== p.stats.total && ` · ${p.visibleCount} shown`}
        </span>
      )}

      <span className="status-spacer" />

      {p.importing && <ImportStatus progress={p.importing.progress} />}
      {!p.importing && p.busyLabel && <span>{p.busyLabel}…</span>}
      {p.problemCount > 0 && (
        <button className="status-link warn" onClick={p.onShowProblems}>
          ⚠ {p.problemCount} import problem{p.problemCount === 1 ? "" : "s"}
        </button>
      )}
      <button className="status-link" onClick={p.onShowShortcuts} title="Keyboard shortcuts">
        Shortcuts ({modKeyLabel(navigator.platform)}+/)
      </button>
    </footer>
  );
}

function ImportStatus({ progress }: { progress: ImportProgress | null }) {
  const phase = progress?.phase ?? "scanning";
  const step = PHASE_ORDER.indexOf(phase) + 1;
  // No total yet (scanning) -> omit `value` so the bar shows as indeterminate.
  const known = progress !== null && progress.total > 0;
  return (
    <span className="status-progress">
      Importing: {step}/{PHASE_ORDER.length} {PHASE_LABELS[phase]}
      {known && ` (${progress.current} of ${progress.total})`}{" "}
      {known ? <progress value={progress.current} max={progress.total} /> : <progress />}
    </span>
  );
}
