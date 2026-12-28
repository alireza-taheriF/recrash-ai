import type { HistoryCategory, HistoryEntry, HistoryStack } from "./types";

let entryCounter = 0;

function nextId(): string {
  entryCounter += 1;
  return `hist-${entryCounter}`;
}

export function createHistory<TState>(
  initialState: TState,
  label = "Initial state",
  detail = "Baseline observations loaded",
  provenance = "Observed media / precomputed",
): HistoryStack<TState> {
  return {
    entries: [
      {
        id: nextId(),
        timestampIso: new Date().toISOString(),
        label,
        detail,
        category: "initial",
        provenance,
        state: structuredClone(initialState),
      },
    ],
    cursor: 0,
  };
}

export function pushHistory<TState>(
  stack: HistoryStack<TState>,
  nextState: TState,
  meta: {
    label: string;
    detail: string;
    category: HistoryCategory;
    provenance: string;
    timestampIso?: string;
  },
  maxEntries = 100,
): HistoryStack<TState> {
  const truncated = stack.entries.slice(0, stack.cursor + 1);
  const entry: HistoryEntry<TState> = {
    id: nextId(),
    timestampIso: meta.timestampIso ?? new Date().toISOString(),
    label: meta.label,
    detail: meta.detail,
    category: meta.category,
    provenance: meta.provenance,
    state: structuredClone(nextState),
  };
  const combined = [...truncated, entry];
  const overflow = Math.max(0, combined.length - Math.max(2, maxEntries));
  const entries = overflow > 0 ? combined.slice(overflow) : combined;
  return {
    entries,
    cursor: entries.length - 1,
  };
}

export function canUndo<TState>(stack: HistoryStack<TState>): boolean {
  return stack.cursor > 0 && stack.entries.length > 1;
}

export function canRedo<TState>(stack: HistoryStack<TState>): boolean {
  return stack.cursor < stack.entries.length - 1;
}

export function undoHistory<TState>(
  stack: HistoryStack<TState>,
): HistoryStack<TState> {
  if (!canUndo(stack)) return stack;
  return {
    ...stack,
    cursor: stack.cursor - 1,
  };
}

export function redoHistory<TState>(
  stack: HistoryStack<TState>,
): HistoryStack<TState> {
  if (!canRedo(stack)) return stack;
  return {
    ...stack,
    cursor: stack.cursor + 1,
  };
}

export function jumpHistory<TState>(
  stack: HistoryStack<TState>,
  index: number,
): HistoryStack<TState> {
  if (
    !Number.isInteger(index) ||
    index < 0 ||
    index >= stack.entries.length ||
    index === stack.cursor
  ) {
    return stack;
  }
  return {
    ...stack,
    cursor: index,
  };
}

export function currentHistoryEntry<TState>(
  stack: HistoryStack<TState>,
): HistoryEntry<TState> | undefined {
  return stack.entries[stack.cursor];
}
