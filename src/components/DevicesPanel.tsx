import { useEffect, useRef, useState } from "react";
import type { DeviceCounts } from "../lib/devices";
import type { Device } from "../types/project";

interface Props {
  devices: Device[];
  counts: Map<string | null, DeviceCounts>;
  onRename: (deviceId: string, nickname: string) => void;
  /** Adds a device and returns its id. */
  onAdd: () => string;
  onRemove: (deviceId: string) => void;
}

/**
 * Lists the project's devices with editable nicknames and clip counts. The
 * number next to each device is its keyboard shortcut for assigning the
 * selected clip (1-9; 0 = unknown device).
 */
export default function DevicesPanel({ devices, counts, onRename, onAdd, onRemove }: Props) {
  const inputs = useRef(new Map<string, HTMLInputElement>());
  const [focusId, setFocusId] = useState<string | null>(null);
  const unknown = counts.get(null);

  // Focus the name field of a device that was just added.
  useEffect(() => {
    if (focusId) {
      const input = inputs.current.get(focusId);
      input?.focus();
      input?.select();
      setFocusId(null);
    }
  }, [focusId, devices]);

  return (
    <details className="devices" open>
      <summary>Devices ({devices.length})</summary>
      <table>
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
        Rename a device by editing its name. To tell apart two identical phones, add a device and
        move clips to it with the menu on each clip, or select a clip and press the device's number.
      </p>
    </details>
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
          onRename(device.id, original.current);
          // Blur after React re-renders the restored value.
          const el = e.currentTarget;
          requestAnimationFrame(() => el.blur());
        }
      }}
    />
  );
}
