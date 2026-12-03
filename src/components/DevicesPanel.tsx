import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { DeviceCounts } from "../lib/devices";
import { formatClockOffset, parseClockOffset } from "../lib/dates";
import type { Device } from "../types/project";

interface Props {
  devices: Device[];
  counts: Map<string | null, DeviceCounts>;
  onRename: (deviceId: string, nickname: string) => void;
  onSetClockOffset: (deviceId: string, seconds: number) => void;
  /** Adds a device and returns its id. */
  onAdd: () => string;
  onRemove: (deviceId: string) => void;
}

/**
 * Lists the project's devices with editable nicknames and clip counts. The
 * number next to each device is its keyboard shortcut for assigning the
 * selected clip (1-9; 0 = unknown device).
 */
export default function DevicesPanel({
  devices,
  counts,
  onRename,
  onSetClockOffset,
  onAdd,
  onRemove,
}: Props) {
  const inputs = useRef(new Map<string, HTMLInputElement>());
  const [focusId, setFocusId] = useState<string | null>(null);
  const unknown = counts.get(null);

  // Focus the name field of a device that was just added. A layout effect,
  // so the field has focus before the next paint and no keystrokes are lost.
  useLayoutEffect(() => {
    if (focusId) {
      const input = inputs.current.get(focusId);
      input?.focus();
      input?.select();
      setFocusId(null);
    }
  }, [focusId, devices]);

  return (
    <div className="devices">
      <table>
        <thead>
          <tr>
            <th />
            <th>Name</th>
            <th>Detected as</th>
            <th title={CLOCK_HELP}>Clock offset</th>
            <th>Clips</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {devices.map((d, i) => {
            const c = counts.get(d.id) ?? { total: 0, kept: 0 };
            return (
              <tr key={d.id}>
                <td className="device-key">{i < 9 ? <kbd>{i + 1}</kbd> : null}</td>
                <td>
                  <NicknameInput
                    device={d}
                    onRename={onRename}
                    inputRef={(el) => {
                      if (el) inputs.current.set(d.id, el);
                      else inputs.current.delete(d.id);
                    }}
                  />
                </td>
                <td className="device-meta">
                  {d.make || d.model ? [d.make, d.model].filter(Boolean).join(" ") : "Added by you"}
                </td>
                <td>
                  <ClockOffsetInput device={d} onSet={onSetClockOffset} />
                </td>
                <td className="device-meta">
                  {c.total} clip{c.total === 1 ? "" : "s"} · {c.kept} kept
                </td>
                <td>
                  <button
                    className="small"
                    onClick={() => onRemove(d.id)}
                    disabled={c.total > 0}
                    title={c.total > 0 ? "Move its clips to another device first" : "Remove this device"}
                  >
                    Remove
                  </button>
                </td>
              </tr>
            );
          })}
          <tr>
            <td className="device-key">
              <kbd>0</kbd>
            </td>
            <td>Unknown device</td>
            <td className="device-meta">No make/model in metadata</td>
            <td />
            <td className="device-meta">
              {unknown?.total ?? 0} clip{unknown?.total === 1 ? "" : "s"} · {unknown?.kept ?? 0} kept
            </td>
            <td />
          </tr>
        </tbody>
      </table>
      <button className="small" onClick={() => setFocusId(onAdd())}>
        Add device
      </button>
      <p className="shortcuts">
        If a device's clock was wrong (e.g. a drone recording UTC, or a camera still on home time),
        enter how far to move its times as a clock offset, like <code>+13:00</code> or{" "}
        <code>-1:30</code>. Rename a device by editing its name. To tell apart two identical phones, add a device and
        move clips to it with the menu on each clip, or select a clip and press the device's number.
      </p>
    </div>
  );
}

function NicknameInput({
  device,
  onRename,
  inputRef,
}: {
  device: Device;
  onRename: (deviceId: string, nickname: string) => void;
  inputRef: (el: HTMLInputElement | null) => void;
}) {
  // Name at the start of editing, restored if the field is left blank or on Escape.
  const original = useRef(device.nickname);
  return (
    <input
      ref={inputRef}
      className="device-name"
      value={device.nickname}
      aria-label={`Name for ${device.nickname || "device"}`}
      onFocus={() => (original.current = device.nickname)}
      onChange={(e) => onRename(device.id, e.target.value)}
      onBlur={(e) => {
        const trimmed = e.target.value.trim();
        onRename(device.id, trimmed || original.current);
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
        if (e.key === "Escape") {
          e.preventDefault(); // undo the edit, don't also close the dialog
          onRename(device.id, original.current);
          // Blur after React re-renders the restored value.
          const el = e.currentTarget;
          requestAnimationFrame(() => el.blur());
        }
      }}
    />
  );
}

const CLOCK_HELP =
  "Added to the recorded time of every clip from this device, e.g. +13:00 for a drone that " +
  "recorded UTC in New Zealand. Clips whose time you set by hand aren't affected.";

/** Text field for a device's clock offset; applies on Enter or leaving the field. */
function ClockOffsetInput({
  device,
  onSet,
}: {
  device: Device;
  onSet: (deviceId: string, seconds: number) => void;
}) {
  const stored = formatClockOffset(device.clockOffsetSeconds);
  const [draft, setDraft] = useState(stored);
  useEffect(() => setDraft(stored), [stored]);
  const parsed = parseClockOffset(draft);
  const invalid = parsed === null;

  function commit() {
    if (parsed === null) {
      setDraft(stored); // give up on an invalid entry
    } else {
      onSet(device.id, parsed);
      setDraft(formatClockOffset(parsed)); // normalise e.g. "13" -> "+13:00"
    }
  }

  return (
    <input
      className={`clock-offset${invalid ? " invalid" : ""}`}
      value={draft}
      placeholder="none"
      aria-label={`Clock offset for ${device.nickname}`}
      aria-invalid={invalid}
      title={invalid ? "Use a format like +13:00, -1:30 or +0:03:20" : CLOCK_HELP}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
        if (e.key === "Escape") {
          e.preventDefault(); // undo the edit, don't also close the dialog
          setDraft(stored);
          const el = e.currentTarget;
          requestAnimationFrame(() => el.blur());
        }
      }}
    />
  );
}
