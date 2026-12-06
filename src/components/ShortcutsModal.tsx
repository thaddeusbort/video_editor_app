import Modal from "./Modal";
import { modKeyLabel } from "../lib/menu";

const MOD = modKeyLabel(navigator.platform);
const IS_MAC = MOD === "⌘";

/**
 * Every keyboard shortcut in the app. Keep in sync with App.tsx and
 * lib/menu.ts. Each row: key combos (each a list of keys pressed together),
 * how to join them (" / " = alternatives, "–" = a range), and what it does.
 */
type Row = { combos: string[][]; join?: string; action: string };

const GROUPS: { title: string; rows: Row[] }[] = [
  {
    title: "Culling",
    rows: [
      { combos: [["←"], ["→"]], action: "Previous / next clip" },
      { combos: [["Home"], ["End"]], action: "First / last clip" },
      { combos: [["K"]], action: "Keep, then next clip" },
      { combos: [["X"]], action: "Reject, then next clip" },
      { combos: [["Space"]], action: "Toggle keep / reject" },
    ],
  },
  {
    title: "Preview",
    rows: [
      { combos: [["P"]], action: "Play / pause" },
      { combos: [["Shift", "←"], ["Shift", "→"]], action: "Back / forward 5 seconds" },
      { combos: [["V"]], action: "Show / hide the preview player" },
    ],
  },
  {
    title: "Trimming (at the playhead)",
    rows: [
      { combos: [["I"]], action: "Keep from here (trim the start)" },
      { combos: [["O"]], action: "Keep until here (trim the end)" },
      { combos: [["S"]], action: "Split into two parts" },
      { combos: [["Delete"], ["Backspace"]], action: "Cut out the part under the playhead" },
    ],
  },
  {
    title: "Devices & dates",
    rows: [
      { combos: [["1"], ["9"]], join: "–", action: "Move clip to that device (numbered in Devices), then next" },
      { combos: [["0"]], action: "Mark clip's device as unknown, then next" },
      { combos: [["T"]], action: "Edit the selected clip's date & time" },
      { combos: [["M"]], action: "Show the selected clip's metadata" },
    ],
  },
  {
    title: "Project",
    rows: [
      { combos: [[MOD, "N"]], action: "New project" },
      { combos: [[MOD, "O"]], action: "Open project" },
      { combos: [[MOD, "S"]], action: "Save" },
      { combos: [[MOD, "Shift", "S"]], action: "Save as" },
      { combos: [[MOD, "I"]], action: "Import folder" },
    ],
  },
  {
    title: "Edit & view",
    rows: [
      { combos: [[MOD, "Z"]], action: "Undo (in a text field: undo typing)" },
      {
        combos: IS_MAC ? [[MOD, "Shift", "Z"]] : [["Ctrl", "Y"], ["Ctrl", "Shift", "Z"]],
        action: "Redo",
      },
      {
        combos: IS_MAC ? [["Ctrl", "⌘", "F"], ["F11"]] : [["F11"]],
        action: "Toggle full screen",
      },
      { combos: [["Esc"]], action: "Leave full screen" },
    ],
  },
  {
    title: "Help",
    rows: [{ combos: [[MOD, "/"], ["F1"]], action: "Show this list" }],
  },
];

export default function ShortcutsModal({ onClose }: { onClose: () => void }) {
  return (
    <Modal title="Keyboard shortcuts" onClose={onClose} className="wide">
      <div className="shortcut-groups">
        {GROUPS.map((g) => (
          <section key={g.title}>
            <h3>{g.title}</h3>
            <table className="shortcut-table">
              <tbody>
                {g.rows.map((row) => (
                  <tr key={row.action}>
                    <td>
                      {row.combos.map((combo, i) => (
                        <span key={i}>
                          {i > 0 && (row.join ?? " / ")}
                          {combo.map((key, j) => (
                            <span key={j}>
                              {j > 0 && "+"}
                              <kbd>{key}</kbd>
                            </span>
                          ))}
                        </span>
                      ))}
                    </td>
                    <td>{row.action}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        ))}
      </div>
    </Modal>
  );
}
