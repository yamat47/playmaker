import { type Mock, vi } from "vitest";
import type {
  IEditorController,
  PointerModifiers,
  PointerPrecision,
} from "../common/editing/editor.js";
import { PlaySession } from "../common/editing/play-session.js";
import type { LineKind } from "../common/model/line.js";
import type { PlayData } from "../common/model/play-data.js";
import type { FieldPosition } from "../common/model/player.js";

export function yd(lateralYard: number, downfieldYard: number): FieldPosition {
  return { lateralYard, downfieldYard };
}

export type EditorNotification = "scene" | "view";

export interface PlayDriver {
  readonly session: PlaySession;
  /** Returns the new controller after setPlayData rebuilds it. */
  readonly editor: IEditorController;
  /** The diagrams passed to the session's onDidChange. */
  readonly onChange: Mock<(data: PlayData) => void>;
  /** Records the session's redraw and view state notifications in the order they fire. */
  readonly notified: Mock<(kind: EditorNotification) => void>;
  /** Presses and releases at the same position. */
  click(at: FieldPosition): void;
  /** Presses at `from`, moves to `to`, and releases, holding `modifiers` while moving. */
  drag(from: FieldPosition, to: FieldPosition, modifiers?: PointerModifiers): void;
  /** Switches to the line tool of `kind` (route by default) and presses the player at `from`. */
  startLine(from: FieldPosition, kind?: LineKind): void;
}

/** A fingertip at a scale where its half width is 3 yards. */
export const FINGER: PointerPrecision = { slackYards: 3 };

/**
 * Entry point for specification tests. Performs the consumer's operations in yard coordinates
 * and observes the diagram, the view state, and the notifications. Every press is made with
 * `pointer`, a mouse unless one is given.
 */
export function openPlay(
  data: unknown,
  { pointer }: { readonly pointer?: PointerPrecision } = {},
): PlayDriver {
  const session = new PlaySession(data);
  const onChange = vi.fn<(data: PlayData) => void>();
  session.onDidChange(onChange);
  const notified = vi.fn<(kind: EditorNotification) => void>();
  session.onDidChangeScene(() => notified("scene"));
  session.onDidChangeViewState(() => notified("view"));

  return {
    session,
    get editor() {
      return session.controller;
    },
    onChange,
    notified,
    click(at) {
      session.controller.pointerDown(at, pointer);
      session.controller.pointerUp(at);
    },
    drag(from, to, modifiers) {
      session.controller.pointerDown(from, pointer);
      session.controller.pointerMove(to, modifiers);
      session.controller.pointerUp(to);
    },
    startLine(from, kind = "route") {
      session.controller.setTool(kind);
      session.controller.pointerDown(from, pointer);
    },
  };
}
