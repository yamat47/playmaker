import {
  Disposable,
  EDITOR_TOOL_VALUES,
  type EditorTool,
  FIELD_ZONE_VALUES,
  type IEditorUi,
  isLineTool,
  isToolAvailable,
  MAX_LINES,
  MAX_PLAYERS,
  resolveKeyAction,
  toDisposable,
} from "../../common/index.js";
import type { Messages } from "../i18n/index.js";
import { createIconButton } from "./focus.js";
import { createIcon, type IconName } from "./icons.js";
import { SelectionControls } from "./selection-controls.js";
import { resolveShortcutKeys, type ShortcutKeys, withShortcut } from "./shortcuts.js";

const TOOL_ICONS: Readonly<Record<EditorTool, IconName>> = {
  select: "select",
  "add-player": "player",
  route: "route",
  block: "block",
  motion: "motion",
};

/**
 * Disabled state is shown with aria-disabled, not disabled. With disabled, focus falls to the
 * body from a button that became disabled right after it was pressed, and the shortcuts
 * received inside the editing UI stop working.
 */
function setEnabled(button: HTMLButtonElement, enabled: boolean): void {
  button.setAttribute("aria-disabled", String(!enabled));
}

/**
 * An icon button that setEnabled can disable. aria-disabled stops no click by itself, so the press
 * is dropped here.
 */
function createDisableableButton(
  icon: IconName,
  name: string,
  onClick: () => void,
): HTMLButtonElement {
  const button = createIconButton(icon, name, () => {
    if (button.getAttribute("aria-disabled") !== "true") {
      onClick();
    }
  });
  return button;
}

/**
 * The one bar above the diagram, in three parts. First the palette of what a press on the field
 * places, with Undo and Redo. Then what acts on the whole play: the ball position and the flip.
 * Last what belongs to the selected player or line, which SelectionControls fills in and empties
 * as the selection changes. Where the three do not fit in one row, the stylesheet shows the
 * selection's part in the place of the play's while it holds something.
 */
export class Toolbar extends Disposable {
  readonly element: HTMLElement;
  private readonly controls: HTMLElement;
  private readonly play: HTMLElement;
  private readonly toolButtons = new Map<EditorTool, HTMLButtonElement>();
  private readonly zoneSelect: HTMLSelectElement;
  private readonly undoButton: HTMLButtonElement;
  private readonly redoButton: HTMLButtonElement;
  private readonly selection: SelectionControls;
  private readonly messages: Messages;

  /**
   * @param focusFallback The element that takes the focus back from a control that must not keep
   *   it: the canvas, which the shortcuts and a typed label reach from.
   */
  constructor(
    parent: HTMLElement,
    controller: IEditorUi,
    focusFallback: HTMLElement,
    messages: Messages,
  ) {
    super();
    this.messages = messages;
    const shortcuts = resolveShortcutKeys();
    this.element = document.createElement("div");
    this.element.className = "playmaker-toolbar";
    this.controls = this.addPart("playmaker-toolbar__controls");
    this.play = this.addPart("playmaker-toolbar__play");

    this.addPalette(controller);
    this.addSeparator(this.controls);
    this.undoButton = this.addHistoryButton("undo", messages.undo, shortcuts, () =>
      controller.undo(),
    );
    this.redoButton = this.addHistoryButton("redo", messages.redo, shortcuts, () =>
      controller.redo(),
    );
    // The line before the play's part belongs to it, and goes when the part gives up its place.
    this.addSeparator(this.play);
    this.zoneSelect = this.addZoneSelect(controller, focusFallback);
    this.play.appendChild(createIconButton("flip", messages.flip, () => controller.flip()));

    parent.appendChild(this.element);
    this._register(toDisposable(() => this.element.remove()));
    this.selection = this._register(
      new SelectionControls(this.element, controller, focusFallback, messages, shortcuts),
    );
    this._register(controller.onDidChangeViewState(() => this.sync(controller)));
    this.sync(controller);
  }

  /** Re-reads the swatch colors from the theme variables. */
  refresh(): void {
    this.selection.refresh();
  }

  private addPart(className: string): HTMLElement {
    const part = document.createElement("div");
    part.className = className;
    this.element.appendChild(part);
    return part;
  }

  // The tools as one row of joined buttons: exactly one is pressed, and a tool that places
  // something is named after what it places, as the selection's controls name that thing.
  private addPalette(controller: IEditorUi): void {
    const { messages } = this;
    const palette = document.createElement("div");
    palette.className = "playmaker-toolbar__segment";
    palette.setAttribute("role", "group");
    palette.setAttribute("aria-label", messages.tools);
    for (const tool of EDITOR_TOOL_VALUES) {
      const button = createDisableableButton(TOOL_ICONS[tool], this.toolName(tool), () =>
        controller.setTool(tool),
      );
      palette.appendChild(button);
      this.toolButtons.set(tool, button);
    }
    this.controls.appendChild(palette);
  }

  private toolName(tool: EditorTool): string {
    if (isLineTool(tool)) {
      return this.messages.kinds[tool];
    }
    return tool === "add-player" ? this.messages.player : this.messages.select;
  }

  private addHistoryButton(
    action: "undo" | "redo",
    name: string,
    shortcuts: ShortcutKeys,
    onClick: () => void,
  ): HTMLButtonElement {
    const button = createDisableableButton(action, name, onClick);
    button.title = withShortcut(name, shortcuts[action]);
    this.controls.appendChild(button);
    return button;
  }

  /**
   * The ball position as a native select. A select keeps the focus after a choice, and from there
   * a typed character would change the zone (a select jumps to the option that starts with it)
   * where the user meant a label or a shortcut. So the focus goes back to the canvas once a zone
   * is chosen, and before a character key reaches the select.
   */
  private addZoneSelect(controller: IEditorUi, focusFallback: HTMLElement): HTMLSelectElement {
    const { messages } = this;
    const wrapper = document.createElement("span");
    wrapper.className = "playmaker-toolbar__select";
    const select = document.createElement("select");
    select.setAttribute("aria-label", messages.zoneLabel);
    select.title = messages.zoneLabel;
    for (const zone of FIELD_ZONE_VALUES) {
      const option = document.createElement("option");
      option.value = zone;
      option.textContent = messages.zone[zone];
      select.appendChild(option);
    }
    select.addEventListener("change", () => {
      const zone = FIELD_ZONE_VALUES.find((value) => value === select.value);
      if (zone !== undefined) {
        controller.setFieldZone(zone);
      }
      focusFallback.focus({ preventScroll: true });
    });
    select.addEventListener("keydown", (e) => {
      if (resolveKeyAction(e) === "type-label") {
        focusFallback.focus({ preventScroll: true });
      }
    });
    wrapper.append(select, createIcon("chevron"));
    this.play.appendChild(wrapper);
    return select;
  }

  private addSeparator(part: HTMLElement): void {
    const sep = document.createElement("span");
    sep.className = "playmaker-toolbar__sep";
    sep.setAttribute("aria-hidden", "true");
    part.appendChild(sep);
  }

  /** Why a tool cannot be pressed when a count limit is reached. */
  private unavailableReason(tool: EditorTool): string {
    return isLineTool(tool)
      ? this.messages.lineLimit(MAX_LINES)
      : this.messages.playerLimit(MAX_PLAYERS);
  }

  private sync(controller: IEditorUi): void {
    const state = controller.getViewState();
    for (const [tool, btn] of this.toolButtons) {
      const available = isToolAvailable(tool, state);
      btn.setAttribute("aria-pressed", String(tool === state.tool));
      setEnabled(btn, available);
      btn.title = available ? this.toolName(tool) : this.unavailableReason(tool);
    }
    this.zoneSelect.value = state.fieldZone;
    setEnabled(this.undoButton, state.canUndo);
    setEnabled(this.redoButton, state.canRedo);
  }
}
