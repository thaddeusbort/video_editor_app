import { modKeyLabel } from "../lib/menu";

interface Props {
  recent: string[];
  onImport: () => void;
  onOpen: () => void;
  onOpenRecent: (path: string) => void;
}

const MOD = modKeyLabel(navigator.platform);

/** Shown when no project is open. */
export default function WelcomeView({ recent, onImport, onOpen, onOpenRecent }: Props) {
  return (
    <div className="welcome">
      <h1>Vacation Video Importer</h1>
      <p>Import a folder of videos to start a new project, or open one you saved.</p>
      <div className="toolbar">
        <button onClick={onImport}>Import folder… ({MOD}+I)</button>
        <button onClick={onOpen}>Open project… ({MOD}+O)</button>
      </div>
      {recent.length > 0 && (
        <>
          <h2>Recent projects</h2>
          <ul className="recent-list">
            {recent.map((path) => (
              <li key={path}>
                <button className="link" onClick={() => onOpenRecent(path)} title={path}>
                  {baseName(path)}
                </button>
                <span className="muted"> {path}</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

/** "trip.json" from "D:\\Videos\\trip.json" or "/home/me/trip.json". */
export function baseName(path: string): string {
  return path.split(/[\\/]/).pop() || path;
}
