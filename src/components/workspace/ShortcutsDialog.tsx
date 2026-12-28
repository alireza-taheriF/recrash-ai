"use client";
import { useEffect, useRef } from "react";
import { X } from "lucide-react";
import { WORKSPACE_SHORTCUTS } from "./keyboard";

export interface ShortcutsDialogProps {
  open: boolean;
  onClose: () => void;
}

export function ShortcutsDialog({ open, onClose }: ShortcutsDialogProps) {
  const closeBtnRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (open) {
      closeBtnRef.current?.focus();
    }
  }, [open]);

  if (!open) return null;

  return (
    <div
      className="rc-dialog-backdrop"
      role="presentation"
      onClick={onClose}
    >
      <div
        className="rc-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="rc-shortcuts-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="rc-dialog-header">
          <h3 id="rc-shortcuts-title">Workspace keyboard shortcuts</h3>
          <button
            ref={closeBtnRef}
            type="button"
            className="rc-icon-btn"
            aria-label="Close keyboard shortcuts"
            onClick={onClose}
          >
            <X aria-hidden="true" />
          </button>
        </div>
        <dl className="rc-shortcuts-list">
          {WORKSPACE_SHORTCUTS.map((item) => (
            <div key={item.keys} className="rc-shortcut-row">
              <dt>
                <kbd>{item.keys}</kbd>
              </dt>
              <dd>{item.description}</dd>
            </div>
          ))}
        </dl>
      </div>
    </div>
  );
}
