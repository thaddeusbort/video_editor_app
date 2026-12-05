import { useEffect, useRef } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";
import { formatDuration } from "../lib/format";
import {
  formatClockTime,
  formatDayHeading,
  type TimelineDay,
  type TimelineItem,
} from "../lib/timeline";
import { isTrimmed, keptSeconds, normalizeRanges } from "../lib/trim";
import type { Device } from "../types/project";

interface Props {
  days: TimelineDay[];
  devices: Device[];
  selectedClipId: string | null;
  onSelect: (clipId: string) => void;
  onToggleInclude: (clipId: string) => void;
  onAssignDevice: (clipId: string, deviceId: string | null) => void;
}

/** Day-grouped grid of clip cards. Purely presentational. */
export default function ClipGrid({
  days,
  devices,
  selectedClipId,
  onSelect,
  onToggleInclude,
  onAssignDevice,
}: Props) {
  const cardRefs = useRef(new Map<string, HTMLDivElement>());

  // Keep the selected card on screen as the keyboard moves through clips.
  // Also re-runs when the grid changes, since fixing a date can move a clip.
  useEffect(() => {
    if (selectedClipId) {
      cardRefs.current.get(selectedClipId)?.scrollIntoView({ block: "nearest" });
    }
  }, [selectedClipId, days]);

  if (days.length === 0) return <p>No clips match this filter.</p>;

  return (
    <div role="listbox" aria-label="Clips">
      {days.map((day) => {
        const kept = day.items.filter((i) => i.clip.include).length;
        return (
          <section key={day.key} className="day">
            <h2 className="day-heading">
              {formatDayHeading(day.key)}
              <span className="day-meta">
                {day.items.length} clip{day.items.length === 1 ? "" : "s"} · {kept} kept
              </span>
            </h2>
            <div className="clip-grid">
              {day.items.map((item) => (
                <ClipCard
                  key={item.clip.id}
                  item={item}
                  devices={devices}
                  selected={item.clip.id === selectedClipId}
                  onSelect={onSelect}
                  onToggleInclude={onToggleInclude}
                  onAssignDevice={onAssignDevice}
                  cardRef={(el) => {
                    if (el) cardRefs.current.set(item.clip.id, el);
                    else cardRefs.current.delete(item.clip.id);
                  }}
                />
              ))}
            </div>
          </section>
        );
      })}
    </div>
  );
}

function ClipCard({
  item,
  devices,
  selected,
  onSelect,
  onToggleInclude,
  onAssignDevice,
  cardRef,
}: {
  item: TimelineItem;
  devices: Device[];
  selected: boolean;
  onSelect: (clipId: string) => void;
  onToggleInclude: (clipId: string) => void;
  onAssignDevice: (clipId: string, deviceId: string | null) => void;
  cardRef: (el: HTMLDivElement | null) => void;
}) {
  const { clip, source, captured, origin } = item;
  const duration = source.durationSeconds;
  const kept =
    duration && isTrimmed(clip.inOutRanges, duration) ? normalizeRanges(clip.inOutRanges, duration) : null;
  const adjusted =
    origin === "manual"
      ? "Date and time set by hand"
      : origin === "shifted"
        ? `Moved by ${item.device?.nickname ?? "device"} clock offset`
        : null;
  const detected = [source.make, source.model].filter(Boolean).join(" ") || "none";
  const recorded = item.recorded
    ? `Recorded ${item.recorded.date} ${item.recorded.time}${item.recorded.offset ? ` (UTC${item.recorded.offset === "Z" ? "" : item.recorded.offset})` : " (no timezone stored)"}`
    : "No capture time in metadata";

  return (
    <div
      ref={cardRef}
      role="option"
      aria-selected={selected}
      className={`clip-card${selected ? " selected" : ""}${clip.include ? "" : " rejected"}`}
      onClick={() => onSelect(clip.id)}
      title={`${source.path}\n${recorded}${adjusted ? `\n${adjusted}` : ""}\nDetected make/model: ${detected}`}
    >
      <div className="clip-thumb">
        {source.thumbnailPath ? (
          <img src={convertFileSrc(source.thumbnailPath)} alt="" loading="lazy" />
        ) : (
          <span className="clip-thumb-empty">No thumbnail</span>
        )}
        <span className={`clip-overlay top-left${adjusted ? " adjusted" : ""}`}>
          {formatClockTime(captured)}
          {origin === "manual" ? " ✎" : origin === "shifted" ? " ±" : ""}
        </span>
        {source.gps && <span className="clip-overlay top-right">GPS</span>}
        <span className="clip-overlay bottom-right" title={kept ? "Kept length after trimming" : undefined}>
          {kept ? `✂ ${formatDuration(keptSeconds(kept))}` : formatDuration(duration)}
        </span>
        {kept && duration && (
          <div className="card-trim-strip" aria-hidden>
            {kept.map((r, i) => (
              <span
                key={i}
                style={{
                  left: `${(r.startSeconds / duration) * 100}%`,
                  width: `${((r.endSeconds - r.startSeconds) / duration) * 100}%`,
                }}
              />
            ))}
          </div>
        )}
        {!clip.include && <span className="clip-rejected-badge">Rejected</span>}
      </div>
      <div className="clip-info">
        <div className="clip-filename">{source.filename}</div>
        <div className="clip-actions">
          <select
            className="clip-device"
            aria-label={`Device for ${source.filename}`}
            value={clip.deviceNicknameId ?? ""}
            onChange={(e) => {
              onAssignDevice(clip.id, e.target.value || null);
              // Hand the keyboard back to the culling shortcuts, and stop
              // arrow keys from silently changing this menu.
              e.currentTarget.blur();
            }}
          >
            {devices.map((d) => (
              <option key={d.id} value={d.id}>
                {d.nickname}
              </option>
            ))}
            <option value="">Unknown device</option>
          </select>
          <button
            className="clip-toggle"
            onClick={(e) => {
              e.stopPropagation(); // don't also count as a select click
              onSelect(clip.id);
              onToggleInclude(clip.id);
            }}
          >
            {clip.include ? "Reject" : "Keep"}
          </button>
        </div>
      </div>
    </div>
  );
}

/** "1 · Drone": the number is the device's keyboard shortcut (1-9). */
export function deviceOptionLabel(nickname: string, index: number): string {
  return index < 9 ? `${index + 1} · ${nickname}` : nickname;
}
