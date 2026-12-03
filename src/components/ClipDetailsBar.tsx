import { useState } from "react";
import {
  formatCapturedParts,
  formatClockOffset,
  fromDateTimeInputValue,
  toDateTimeInputValue,
  type CapturedParts,
} from "../lib/dates";
import type { TimelineItem } from "../lib/timeline";

interface Props {
  item: TimelineItem;
  /** `null` clears a hand-set time, going back to the recorded one. */
  onSetCapturedAt: (clipId: string, iso: string | null) => void;
  onShowMetadata: () => void;
  dateInputRef: React.RefObject<HTMLInputElement>;
}

/**
 * Sticky bar showing the selected clip's times, with an editor to set its
 * date and time by hand. Changes apply on Set / Enter, not while typing, so
 * the clip doesn't jump around the grid mid-edit.
 *
 * Render it with `key={detailsBarKey(item)}` so the editor starts fresh for
 * each clip and each new time: resetting it in an effect instead leaves a
 * moment where the previous clip's date is in the field, and a quick T +
 * Enter would copy it onto the newly selected clip.
 */
export default function ClipDetailsBar({
  item,
  onSetCapturedAt,
  onShowMetadata,
  dateInputRef,
}: Props) {
  const { clip, source, device, captured, recorded, origin } = item;
  const shown = captured ? formatCapturedParts(captured) : null;
  const [draft, setDraft] = useState(toDateTimeInputValue(shown));

  // Keep the timezone label the clip was recorded with, if any.
  const offsetLabel = (captured ?? recorded)?.offset ?? null;
  const next = fromDateTimeInputValue(draft, offsetLabel);
  const canSet = next !== null && next !== shown;

  function apply() {
    if (canSet) onSetCapturedAt(clip.id, next);
  }

  return (
    <div className="details-bar">
      <div>
        <strong>{source.filename}</strong> · {device?.nickname ?? "Unknown device"}{" "}
        <button className="small" onClick={onShowMetadata} title="All metadata tags (M)">
          Metadata…
        </button>
      </div>
      <div className="details-times">
        <span>Recorded: {recorded ? describe(recorded) : "no date in metadata"}</span>
        {origin === "shifted" && device && (
          <span className="adjusted-note">
            Shown {describe(captured!)} ({formatClockOffset(device.clockOffsetSeconds)} clock
            offset for {device.nickname})
          </span>
        )}
        {origin === "manual" && <span className="adjusted-note">Date and time set by hand</span>}
      </div>
      <div className="details-edit">
        <label>
          Date &amp; time{" "}
          <input
            ref={dateInputRef}
            type="datetime-local"
            step={1}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                apply();
                e.currentTarget.blur();
              } else if (e.key === "Escape") {
                setDraft(toDateTimeInputValue(shown));
                e.currentTarget.blur();
              }
            }}
          />
        </label>
        <button className="small" onClick={apply} disabled={!canSet}>
          Set
        </button>
        <button
          className="small"
          onClick={() => onSetCapturedAt(clip.id, null)}
          disabled={origin !== "manual"}
          title="Remove the hand-set time and use the recorded one (plus any device clock offset)"
        >
          Use recorded time
        </button>
      </div>
    </div>
  );
}

function describe(p: CapturedParts): string {
  const zone = p.offset === null ? "" : p.offset === "Z" ? " UTC" : ` UTC${p.offset}`;
  return `${p.date} ${p.time}${zone}`;
}

/** React key that resets the bar per clip and per effective time. */
export function detailsBarKey(item: TimelineItem): string {
  return `${item.clip.id}|${item.captured ? formatCapturedParts(item.captured) : ""}`;
}
