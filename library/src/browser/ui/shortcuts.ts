// Apple keyboards carry Cmd where the others carry Ctrl, and keymap.ts takes either as the same
// modifier. A tooltip names the one the keyboard in front of the user has.
function isApplePlatform(): boolean {
  return /Mac|iPhone|iPad/.test(navigator.userAgent);
}

/** The keys of the shortcuts the toolbar's buttons have, as a tooltip writes them. */
export interface ShortcutKeys {
  readonly undo: string;
  readonly redo: string;
  readonly delete: string;
  readonly finishLine: string;
  readonly cancelLine: string;
}

export function resolveShortcutKeys(): ShortcutKeys {
  const apple = isApplePlatform();
  return {
    undo: apple ? "⌘Z" : "Ctrl+Z",
    redo: apple ? "⇧⌘Z" : "Ctrl+Shift+Z",
    delete: apple ? "⌫" : "Del",
    finishLine: "Enter",
    cancelLine: "Esc",
  };
}

/** A button's name followed by its shortcut, for the tooltip. */
export function withShortcut(name: string, keys: string): string {
  return `${name} (${keys})`;
}
