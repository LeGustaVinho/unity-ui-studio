type BeforeHistoryActionListener = (kind: 'undo' | 'redo') => void;

const beforeHistoryListeners = new Set<BeforeHistoryActionListener>();

/**
 * Registers a synchronous hook invoked immediately before `useStudioStore.undo()` / `redo()` runs.
 * Used by Inspector inputs (e.g. `ScrubNumberInput`) so macOS Electron menu accelerators (`Cmd+Z`),
 * which bypass DOM `onKeyDown`, still cleanly exit draft editing without re-committing stale values on blur.
 */
export function registerBeforeHistoryAction(
  listener: BeforeHistoryActionListener
): () => void {
  beforeHistoryListeners.add(listener);
  return () => {
    beforeHistoryListeners.delete(listener);
  };
}

export function flushBeforeHistoryAction(kind: 'undo' | 'redo'): void {
  if (beforeHistoryListeners.size === 0) return;
  for (const listener of Array.from(beforeHistoryListeners)) {
    try {
      listener(kind);
    } catch {
      // Ignore individual input listener errors so history transitions always complete
    }
  }
}
