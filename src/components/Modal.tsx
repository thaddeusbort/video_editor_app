import { useEffect, useRef } from "react";

interface Props {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
  /** Extra class for sizing, e.g. "wide". */
  className?: string;
}

/**
 * A modal dialog using the native <dialog> element, which provides focus
 * containment, Escape to close and the backdrop. While one is open the
 * app's global shortcuts are paused (see `isModalOpen`).
 */
export default function Modal({ title, onClose, children, className }: Props) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
    return () => dialog?.close();
  }, []);

  return (
    <dialog
      ref={ref}
      className={`modal${className ? ` ${className}` : ""}`}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault(); // let React unmount it rather than the browser closing it
        onClose();
      }}
      onClick={(e) => {
        if (e.target === ref.current) onClose(); // click on the backdrop
      }}
    >
      <div className="modal-header">
        <h2>{title}</h2>
        <button className="small" onClick={onClose} aria-label="Close">
          ✕
        </button>
      </div>
      <div className="modal-body">{children}</div>
    </dialog>
  );
}

/** True while any modal dialog is open. */
export function isModalOpen(): boolean {
  return document.querySelector("dialog[open]") !== null;
}
