export type WorkspaceAction =
  | { type: "toggle-play" }
  | { type: "step-back"; multiplier: 1 | 5 }
  | { type: "step-forward"; multiplier: 1 | 5 }
  | { type: "seek-start" }
  | { type: "seek-end" }
  | { type: "prev-track" }
  | { type: "next-track" }
  | { type: "undo" }
  | { type: "redo" }
  | { type: "toggle-grid" }
  | { type: "toggle-trajectories" }
  | { type: "toggle-fullscreen" }
  | { type: "toggle-inspector" }
  | { type: "toggle-history" }
  | { type: "toggle-shortcuts" }
  | { type: "close-dialog" };

export interface ShortcutDescriptor {
  keys: string;
  description: string;
}

export const WORKSPACE_SHORTCUTS: readonly ShortcutDescriptor[] = [
  { keys: "Space", description: "Play or pause synchronized playback" },
  { keys: "← / →", description: "Step backward or forward by one sample" },
  { keys: "Shift + ← / →", description: "Step backward or forward by five samples" },
  { keys: "Home / End", description: "Jump to media start or end" },
  { keys: "[ / ]", description: "Select previous or next vehicle track" },
  { keys: "Ctrl/⌘ + Z", description: "Undo last workspace edit" },
  { keys: "Ctrl/⌘ + Y / Shift+Z", description: "Redo undone edit" },
  { keys: "T", description: "Toggle trajectory overlays" },
  { keys: "G", description: "Toggle road grid overlay" },
  { keys: "I / H", description: "Toggle inspector or history panel" },
  { keys: "F", description: "Toggle workspace fullscreen" },
  { keys: "?", description: "Open or close keyboard shortcuts help" },
] as const;

export interface MinimalKeyEvent {
  key: string;
  ctrlKey?: boolean;
  metaKey?: boolean;
  shiftKey?: boolean;
  altKey?: boolean;
  targetTagName?: string;
  targetRole?: string;
  targetIsContentEditable?: boolean;
}

const EDITABLE_TAGS = new Set(["INPUT", "TEXTAREA", "SELECT"]);

export function isEditableTarget(ev: MinimalKeyEvent): boolean {
  if (ev.targetIsContentEditable) return true;
  if (ev.targetTagName && EDITABLE_TAGS.has(ev.targetTagName.toUpperCase())) {
    return true;
  }
  return false;
}

export function resolveWorkspaceShortcut(
  ev: MinimalKeyEvent,
): WorkspaceAction | null {
  if (ev.key === "Escape") {
    return { type: "close-dialog" };
  }
  if (isEditableTarget(ev)) {
    return null;
  }
  const mod = Boolean(ev.ctrlKey || ev.metaKey);
  const lower = ev.key.toLowerCase();

  if (mod && !ev.altKey) {
    if (lower === "z" && !ev.shiftKey) return { type: "undo" };
    if ((lower === "z" && ev.shiftKey) || lower === "y") {
      return { type: "redo" };
    }
    return null;
  }

  if (ev.altKey) return null;

  if (ev.key === " " || ev.key === "Spacebar") {
    if (ev.targetTagName?.toUpperCase() === "BUTTON") return null;
    return { type: "toggle-play" };
  }
  if (ev.key === "ArrowLeft") {
    if (ev.targetRole === "separator") return null;
    return { type: "step-back", multiplier: ev.shiftKey ? 5 : 1 };
  }
  if (ev.key === "ArrowRight") {
    if (ev.targetRole === "separator") return null;
    return { type: "step-forward", multiplier: ev.shiftKey ? 5 : 1 };
  }
  if (ev.key === "Home") {
    if (ev.targetRole === "separator") return null;
    return { type: "seek-start" };
  }
  if (ev.key === "End") {
    if (ev.targetRole === "separator") return null;
    return { type: "seek-end" };
  }
  if (ev.key === "[") return { type: "prev-track" };
  if (ev.key === "]") return { type: "next-track" };
  if (ev.key === "?") return { type: "toggle-shortcuts" };
  if (lower === "g" && !ev.shiftKey) return { type: "toggle-grid" };
  if (lower === "t" && !ev.shiftKey) return { type: "toggle-trajectories" };
  if (lower === "f" && !ev.shiftKey) return { type: "toggle-fullscreen" };
  if (lower === "i" && !ev.shiftKey) return { type: "toggle-inspector" };
  if (lower === "h" && !ev.shiftKey) return { type: "toggle-history" };

  return null;
}
