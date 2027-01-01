import {
  type CanvasPoint,
  Disposable,
  type FieldPosition,
  type IEditorActions,
  type IEditorGestures,
  type IEditorScene,
  type PointerPrecision,
  PRECISE_POINTER,
  resolveKeyAction,
  toDisposable,
} from "../../common/index.js";

/** The canvas that receives the pointer, and a way to map a position on it to field yards. */
export interface IPointerSurface {
  readonly canvas: HTMLCanvasElement;
  clientToYard(clientX: number, clientY: number): FieldPosition;
  /** A length in CSS px on the canvas as a length in yards on the field. */
  pxToYards(px: number): number;
  /** Whether a part of the field is shown, larger, rather than the whole of it. */
  readonly isZoomed: boolean;
  /**
   * Takes the point of the field at `from` to `to`, both in client coordinates, and multiplies
   * the zoom by `factor`.
   */
  moveView(from: CanvasPoint, to: CanvasPoint, factor: number): void;
}

// Half the width of the target a fingertip is given on a touch screen (44 to 48px), which is how
// far from what it means a touch can land. A pen and a mouse say where they are.
const TOUCH_SLACK_PX = 20;

// How far a touch travels before it is a drag. Up to here a press counts as a click for the
// editor as well (half the slack), so holding the press back this long delays nothing it shows.
const TOUCH_DRAG_START_PX = TOUCH_SLACK_PX / 2;

/**
 * What the fingers on the canvas are doing. A touch is not passed on as a press when it lands:
 * it may be the first of two fingers that zoom, and a press would already have placed a point of
 * the line being drawn, or a player. It becomes a press once it has traveled as a drag or has been
 * lifted as a tap.
 */
type TouchGesture =
  | { readonly kind: "none" }
  /** One finger that has neither traveled nor been lifted. */
  | {
      readonly kind: "waiting";
      readonly start: CanvasPoint;
      readonly at: FieldPosition;
      readonly precision: PointerPrecision;
    }
  /** One finger passed on as a press. */
  | { readonly kind: "press" }
  /** One finger dragging the zoomed field by a place where a press would act on nothing. */
  | { readonly kind: "pan" }
  /** Two fingers moving and zooming the field. */
  | { readonly kind: "pinch" }
  /** What is left on the glass after a pinch, which does nothing until every finger is lifted. */
  | { readonly kind: "spent" };

const NO_GESTURE: TouchGesture = { kind: "none" };

function clientPoint(e: PointerEvent): CanvasPoint {
  return { x: e.clientX, y: e.clientY };
}

function distance(a: CanvasPoint, b: CanvasPoint): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function midpoint(a: CanvasPoint, b: CanvasPoint): CanvasPoint {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

// Keys that reach a form control are left to the control's default behavior (text undo and so on).
function isFormControl(target: EventTarget | null): boolean {
  return target instanceof HTMLInputElement;
}

export class PointerInput extends Disposable {
  /**
   * @param root The element that receives the shortcuts. It is the element that wraps the whole
   *   UI rather than the canvas, so that Cmd+Z works right after a toolbar button is pressed.
   */
  constructor(
    root: HTMLElement,
    surface: IPointerSurface,
    controller: IEditorGestures & IEditorActions & Pick<IEditorScene, "getViewState">,
  ) {
    super();
    const canvas = surface.canvas;
    // The canvas takes no focus by default, so Esc, Enter, undo, and redo keys would not reach it.
    canvas.tabIndex = 0;

    const toYard = (e: MouseEvent) => surface.clientToYard(e.clientX, e.clientY);
    const precisionOf = (e: PointerEvent): PointerPrecision =>
      e.pointerType === "touch"
        ? { slackYards: surface.pxToYards(TOUCH_SLACK_PX) }
        : PRECISE_POINTER;
    // The pressed pointer. Up and cancel from any other (second finger, right button) are ignored.
    let activePointerId: number | null = null;
    // Where the primary pointer last was, to replay it when a modifier key changes mid-press.
    let lastPointer: FieldPosition | undefined;

    // The fingers on the canvas, by pointer id, and where each last was. At most two are followed.
    const touches = new Map<number, CanvasPoint>();
    let gesture: TouchGesture = NO_GESTURE;

    const press = (at: FieldPosition, precision: PointerPrecision) => {
      // If focusing scrolls the page, the canvas shifts away from the pressed position.
      canvas.focus({ preventScroll: true });
      lastPointer = at;
      controller.pointerDown(at, precision);
    };
    // A press that ended without an up, because a touch scroll started, the window changed, or a
    // second finger came down. Left alone, the drag stays active and the player follows the next
    // move. Drawing spans presses, so aborting a single press does not discard the points placed
    // so far.
    const abortPress = () => {
      activePointerId = null;
      if (!controller.getViewState().isDrawing) {
        controller.cancelInteraction();
      }
    };

    const onTouchDown = (e: PointerEvent) => {
      if (touches.size >= 2) {
        return;
      }
      touches.set(e.pointerId, clientPoint(e));
      canvas.setPointerCapture(e.pointerId);
      if (touches.size === 2) {
        if (gesture.kind === "press") {
          abortPress();
        }
        gesture = { kind: "pinch" };
        return;
      }
      gesture = {
        kind: "waiting",
        start: clientPoint(e),
        at: toYard(e),
        precision: precisionOf(e),
      };
    };
    const onTouchMove = (e: PointerEvent) => {
      const before = touches.get(e.pointerId);
      if (before === undefined) {
        return;
      }
      const now = clientPoint(e);
      touches.set(e.pointerId, now);
      switch (gesture.kind) {
        case "waiting":
          if (distance(now, gesture.start) < TOUCH_DRAG_START_PX) {
            return;
          }
          if (surface.isZoomed && controller.pressesEmptySpace(gesture.at, gesture.precision)) {
            surface.moveView(gesture.start, now, 1);
            gesture = { kind: "pan" };
            return;
          }
          activePointerId = e.pointerId;
          press(gesture.at, gesture.precision);
          gesture = { kind: "press" };
          lastPointer = toYard(e);
          controller.pointerMove(lastPointer, { altKey: e.altKey });
          return;
        case "press":
          lastPointer = toYard(e);
          controller.pointerMove(lastPointer, { altKey: e.altKey });
          return;
        case "pan":
          surface.moveView(before, now, 1);
          return;
        case "pinch": {
          const [other] = [...touches].filter(([id]) => id !== e.pointerId).map(([, at]) => at);
          // Two fingers on one point have no distance to compare the next one with.
          if (other === undefined || distance(before, other) === 0) {
            return;
          }
          surface.moveView(
            midpoint(before, other),
            midpoint(now, other),
            distance(now, other) / distance(before, other),
          );
          return;
        }
        case "none":
        case "spent":
          return;
      }
    };
    // Returns the gesture the lifted or lost finger was part of, and leaves the rest to it.
    const endTouch = (e: PointerEvent): TouchGesture => {
      if (!touches.delete(e.pointerId)) {
        return NO_GESTURE;
      }
      const ended = gesture;
      gesture = touches.size === 0 ? NO_GESTURE : { kind: "spent" };
      return ended;
    };
    const onTouchUp = (e: PointerEvent) => {
      const ended = endTouch(e);
      if (ended.kind === "waiting") {
        press(ended.at, ended.precision);
        controller.pointerUp(toYard(e));
      } else if (ended.kind === "press") {
        activePointerId = null;
        controller.pointerUp(toYard(e));
      }
    };
    const onTouchAbort = (e: PointerEvent) => {
      if (endTouch(e).kind === "press") {
        abortPress();
      }
    };

    const onPointerDown = (e: PointerEvent) => {
      if (e.pointerType === "touch") {
        onTouchDown(e);
        return;
      }
      if (e.button !== 0 || !e.isPrimary) {
        return;
      }
      activePointerId = e.pointerId;
      canvas.setPointerCapture(e.pointerId);
      press(toYard(e), precisionOf(e));
    };
    // The line being drawn follows the pointer without a button held, so every move is passed on.
    const onPointerMove = (e: PointerEvent) => {
      if (e.pointerType === "touch") {
        onTouchMove(e);
        return;
      }
      if (e.isPrimary) {
        lastPointer = toYard(e);
        controller.pointerMove(lastPointer, { altKey: e.altKey });
      }
    };
    // Pressing or releasing Option (Alt) without moving changes what a drop does, so the drag is
    // brought up to date at once rather than on the next move.
    const onModifierChange = (e: KeyboardEvent) => {
      if (e.key === "Alt" && activePointerId !== null && lastPointer !== undefined) {
        controller.pointerMove(lastPointer, { altKey: e.altKey });
      }
    };
    // Clears the record and returns true when this ends the pressed pointer. Right after up, the
    // browser drops the capture and fires lostpointercapture, so the record is cleared on up first
    // and that event is not mistaken for an abort.
    const endPress = (e: PointerEvent): boolean => {
      if (e.pointerId !== activePointerId) {
        return false;
      }
      activePointerId = null;
      return true;
    };
    const onPointerUp = (e: PointerEvent) => {
      if (e.pointerType === "touch") {
        onTouchUp(e);
        return;
      }
      if (endPress(e)) {
        controller.pointerUp(toYard(e));
      }
    };
    const onPointerAbort = (e: PointerEvent) => {
      if (e.pointerType === "touch") {
        onTouchAbort(e);
        return;
      }
      if (e.pointerId === activePointerId) {
        abortPress();
      }
    };
    const onPointerLeave = () => controller.pointerLeave();
    const onDoubleClick = (e: MouseEvent) => controller.doubleClick(toYard(e));
    const onKeyDown = (e: KeyboardEvent) => {
      onModifierChange(e);
      if (isFormControl(e.target)) {
        return;
      }
      switch (resolveKeyAction(e)) {
        case "step-back":
          controller.stepBack();
          return;
        case "commit-line":
          // Enter on a button presses that button, so it does not also commit the line.
          if (!(e.target instanceof HTMLButtonElement)) {
            controller.commitLine();
          }
          return;
        case "delete-selection":
          controller.deleteSelection();
          return;
        case "type-label":
          // Not prevented: the toolbar focuses the label input during this keydown, and the
          // character then goes into it.
          controller.requestLabelEdit();
          return;
        case "undo":
          e.preventDefault();
          controller.undo();
          return;
        case "redo":
          e.preventDefault();
          controller.redo();
          return;
        case null:
          return;
      }
    };

    const listeners = new AbortController();
    const { signal } = listeners;
    canvas.addEventListener("pointerdown", onPointerDown, { signal });
    canvas.addEventListener("pointermove", onPointerMove, { signal });
    canvas.addEventListener("pointerup", onPointerUp, { signal });
    canvas.addEventListener("pointercancel", onPointerAbort, { signal });
    canvas.addEventListener("lostpointercapture", onPointerAbort, { signal });
    canvas.addEventListener("pointerleave", onPointerLeave, { signal });
    canvas.addEventListener("dblclick", onDoubleClick, { signal });
    root.addEventListener("keydown", onKeyDown, { signal });
    root.addEventListener("keyup", onModifierChange, { signal });
    this._register(
      toDisposable(() => {
        listeners.abort();
        canvas.removeAttribute("tabindex");
      }),
    );
  }
}
