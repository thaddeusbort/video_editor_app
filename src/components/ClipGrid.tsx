import { useEffect, useRef } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";
import { formatDuration } from "../lib/format";
import {
  formatClockTime,
  formatDayHeading,
  type TimelineDay,
  type TimelineItem,
} from "../lib/timeline";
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
  useEffect(() => {
    if (selectedClipId) {
      cardRefs.current.get(selectedClipId)?.scrollIntoView({ block: "nearest" });
    }
  }, [selectedClipId]);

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
  const { clip, source, captured } = item;
  const detected = [source.make, source.model].filter(Boolean).join(" ") || "none";
  const recorded = captured
    ? `Recorded ${captured.date} ${captured.time}${captured.offset ? ` (UTC${captured.offset === "Z" ? "" : captured.offset})` : " (no timezone stored)"}`
    : "No capture time in metadata";

  return (
    <div
      ref={cardRef}
      role="option"
      aria-selected={selected}
      className={`clip-card${selected ? " selected" : ""}${clip.include ? "" : " rejected"}`}
      onClick={() => onSelect(clip.id)}
      title={`${source.path}\n${recorded}\nDetected make/model: ${detected}`}
    >
      <div className="clip-thumb">
        {source.thumbnailPath ? (
          <img src={convertFileSrc(source.thumbnailPath)} alt="" loading="lazy" />
        ) : (
          <span className="clip-thumb-empty">No thumbnail</span>
        )}
        <span className="clip-overlay top-left">{formatClockTime(captured)}</span>
        {source.gps && <span className="clip-overlay top-right">GPS</span>}
        <span className="clip-overlay bottom-right">{formatDuration(source.durationSeconds)}</span>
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
