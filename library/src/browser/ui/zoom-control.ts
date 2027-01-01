import { Disposable, type Event, toDisposable } from "../../common/index.js";
import type { Messages } from "../i18n/index.js";
import { createIconButton } from "./focus.js";

/** What the control reads of the canvas and asks of it. */
export interface IZoomableSurface {
  readonly isZoomed: boolean;
  readonly onDidChangeView: Event<void>;
  showWholeField(): void;
}

/**
 * A button over the corner of the field, there only while a part of the field is shown, that
 * brings the whole of it back. Two fingers sliding together do the same, but they stop at the
 * whole field without saying so, and this is one tap from anywhere. It is an element of its own
 * and not drawn on the canvas, so it is never in an exported PNG.
 */
export class ZoomControl extends Disposable {
  constructor(stage: HTMLElement, surface: IZoomableSurface, messages: Messages) {
    super();
    const button = createIconButton("fit", messages.showWholeField, () => surface.showWholeField());
    button.classList.add("playmaker-zoom");
    const update = () => {
      button.hidden = !surface.isZoomed;
    };
    update();
    stage.appendChild(button);
    this._register(surface.onDidChangeView(update));
    this._register(toDisposable(() => button.remove()));
  }
}
