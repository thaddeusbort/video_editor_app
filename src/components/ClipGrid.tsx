import { useEffect, useRef } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";
import { formatDuration } from "../lib/format";
import {
  formatClockTime,
  formatDayHeading,
  type TimelineDay,
  type TimelineItem,
} from "../lib/timeline";

interface Props {
  days: TimelineDay[];
  selectedClipId: string | null;
  onSelect: (clipId: string) => void;
  onToggleInclude: (clipId: string) => void;
}

/** Day-grouped grid of clip cards. Purely presentational. */
export default function ClipGrid({ days, selectedClipId, onSelect, onToggleInclude }: Props) {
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
                  selected={item.clip.id === selectedClipId}
                  onSelect={onSelect}
                  onToggleInclude={onToggleInclude}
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
  selected,
  onSelect,
  onToggleInclude,
  cardRef,
}: {
  item: TimelineItem;
  selected: boolean;
  onSelect: (clipId: string) => void;
  onToggleInclude: (clipId: string) => void;
  cardRef: (el: HTMLDivElement | null) => void;
}) {
  const { clip, source, captured } = item;
  const device = [source.make, source.model].filter(Boolean).join(" ");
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
      title={`${source.path}\n${recorded}`}
    >
      <div className="clip-thumb">
        {source.thumbnailPath ? (
          <img src={convertFileSrc(source.thumbnailPath)} alt="" loading="lazy" />
        ) : (
          <span className="clip-thumb-empty">No thumbnail</span>
        )}
        <span className="clip-overlay top-left">{formatClockTime(captured)}</span>
        <span className="clip-overlay bottom-right">{formatDuration(source.durationSeconds)}</span>
        {!clip.include && <span className="clip-rejected-badge">Rejected</span>}
      </div>
      <div className="clip-info">
        <div className="clip-filename">{source.filename}</div>
        <div className="clip-detail">
          {device || "Unknown device"}
          {source.gps && " · GPS"}
        </div>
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
  );
}
