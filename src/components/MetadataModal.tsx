import { useMemo, useRef, useState } from "react";
import Modal from "./Modal";
import type { SourceFile } from "../types/project";

/**
 * Every tag ExifTool reported for a file (the stored `rawMetadata`), with a
 * filter and a copy button - for checking tags the app doesn't map yet.
 */
export default function MetadataModal({ source, onClose }: { source: SourceFile; onClose: () => void }) {
  const [filter, setFilter] = useState("");
  const [copied, setCopied] = useState<"copied" | "select" | null>(null);
  const textRef = useRef<HTMLTextAreaElement>(null);

  const lines = useMemo(() => {
    const raw = (source.rawMetadata ?? {}) as Record<string, unknown>;
    return Object.entries(raw).map(
      ([k, v]) => `${k}: ${typeof v === "string" ? v : JSON.stringify(v)}`,
    );
  }, [source]);
  const needle = filter.trim().toLowerCase();
  const shown = needle ? lines.filter((l) => l.toLowerCase().includes(needle)) : lines;
  const text = shown.join("\n");

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setCopied("copied");
    } catch {
      // Clipboard API unavailable: select the text for a manual Ctrl+C.
      textRef.current?.focus();
      textRef.current?.select();
      setCopied("select");
    }
  }

  return (
    <Modal title={`Metadata: ${source.filename}`} onClose={onClose} className="wide">
      <div className="toolbar">
        <input
          className="metadata-filter"
          placeholder="Filter, e.g. model, make, dji, encoder"
          value={filter}
          autoFocus
          onChange={(e) => {
            setFilter(e.target.value);
            setCopied(null);
          }}
        />
        <span className="muted">
          {shown.length} of {lines.length} tags
        </span>
        <button className="small" onClick={copy} disabled={shown.length === 0}>
          Copy {needle ? "shown" : "all"}
        </button>
        {copied === "copied" && <span className="muted">Copied</span>}
        {copied === "select" && <span className="muted">Selected; press Ctrl+C to copy</span>}
      </div>
      <textarea ref={textRef} className="metadata-text" readOnly value={text} spellCheck={false} />
    </Modal>
  );
}
