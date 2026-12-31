import {
  DEFAULT_PLAYER_FILL,
  Disposable,
  type IEditorUi,
  LINE_INTERPOLATION_VALUES,
  LINE_KIND_VALUES,
  type Line,
  PLAYER_FILL_VALUES,
  PLAYER_SHAPE_VALUES,
  type Player,
  type PlayerFill,
  toDisposable,
} from "../../common/index.js";
import type { Messages } from "../i18n/index.js";
import { normalizeCssColor } from "../theme/css-color.js";
import { LINE_COLOR_TOKENS, SWATCH_TOKENS } from "../theme/palette.js";
import { createThemeReader } from "../theme/theme-reader.js";
import type { ThemeReader } from "../theme/tokens.js";
import { createButton, createIconButton, nameButton, replaceKeepingFocus } from "./focus.js";
import type { IconName } from "./icons.js";
import { type ShortcutKeys, withShortcut } from "./shortcuts.js";

/** A color offered for the selected item, with the name it is offered under. */
interface ColorOption {
  readonly name: string;
  /** The color it sets, or undefined for the theme's default color, which sets no color. */
  readonly value: string | undefined;
}

/**
 * One round color button. An outline swatch colors only its rim; a solid one fills the inside.
 * A swatch with a value is painted in it; the default swatch is painted by paintDefault, because
 * the default color can depend on the selected item.
 */
interface SwatchChoice extends ColorOption {
  readonly fill: PlayerFill;
}

/**
 * Whether a swatch shows the saved color: the default swatch an absent color, any other swatch the
 * same color once normalized like the theme colors. A saved color that cannot be read, which can
 * come from outside, matches no swatch.
 */
function showsColor(choice: ColorOption, color: string | undefined): boolean {
  if (choice.value === undefined) {
    return color === undefined;
  }
  return color !== undefined && normalizeCssColor(color) === choice.value;
}

function paintSwatch(btn: HTMLButtonElement, fill: PlayerFill, color: string): void {
  if (fill === "outline") {
    btn.style.borderColor = color;
  } else {
    btn.style.backgroundColor = color;
  }
}

function createSwatch({ name, fill, value }: SwatchChoice, onClick: () => void): HTMLButtonElement {
  const btn = createButton("playmaker-toolbar__swatch", onClick);
  nameButton(btn, name);
  if (fill === "outline") {
    btn.classList.add("playmaker-toolbar__swatch--outline");
  }
  if (value !== undefined) {
    paintSwatch(btn, fill, value);
  }
  return btn;
}

/** A row of swatches, with what changes after it is built. */
interface SwatchRow<T extends SwatchChoice> {
  /** Marks as pressed the swatches whose choice isPressed accepts. */
  press(isPressed: (choice: T) => boolean): void;
  /** Repaints the swatches of the theme's default color, which can depend on the selected item. */
  paintDefault(color: string): void;
}

/**
 * What the controls are about. Selection is single, and starting a drawing clears it, so there is
 * never more than one of a player, a line, and a line being drawn.
 */
type Subject =
  | { readonly kind: "player"; readonly player: Player }
  | { readonly kind: "line"; readonly line: Line }
  | { readonly kind: "drawing" }
  | { readonly kind: "none" };

/** The controls on display, and for a selected item the function that writes its values into them. */
type ShownControls =
  | { readonly kind: "player"; readonly id: string; readonly update: (player: Player) => void }
  | { readonly kind: "line"; readonly id: string; readonly update: (line: Line) => void }
  | { readonly kind: "drawing"; readonly update: () => void }
  | { readonly kind: "none" };

/**
 * The part of the toolbar that belongs to what is selected: a player's label, shape, and color, a
 * line's kind, path, and color, and the button that deletes either. While a line is drawn it holds
 * the buttons that finish and cancel it. With nothing selected it is empty.
 */
export class SelectionControls extends Disposable {
  readonly element: HTMLElement;
  private readonly controller: IEditorUi;
  private readonly focusFallback: HTMLElement;
  private readonly messages: Messages;
  private readonly shortcuts: ShortcutKeys;
  // While the selected item stays the same, the controls are kept and only their values are
  // written. Rebuilding them would remove the input Tab just moved to after a commit, and drop
  // the focus.
  private shown: ShownControls | undefined;
  // The label input of the player on display, focused when the editor asks for a label.
  private labelInput: HTMLInputElement | undefined;

  /**
   * @param focusFallback Where the focus goes when a selection change rebuilds the controls and
   *   removes the one that had it.
   */
  constructor(
    parent: HTMLElement,
    controller: IEditorUi,
    focusFallback: HTMLElement,
    messages: Messages,
    shortcuts: ShortcutKeys,
  ) {
    super();
    this.controller = controller;
    this.focusFallback = focusFallback;
    this.messages = messages;
    this.shortcuts = shortcuts;
    this.element = document.createElement("div");
    this.element.className = "playmaker-toolbar__selection";

    // The controls are rebuilt under the pointer: Finish gives way to the kinds of the line it
    // finished, and Route lands where Finish was. The second click of a double-click, which is
    // how a line is finished on the field, would press it and turn the line into a route. A
    // second press of a choice or a swatch changes nothing, so no repeated click is passed on.
    const dropRepeatedClick = (e: MouseEvent) => {
      if (e.detail > 1) {
        e.stopPropagation();
      }
    };
    this.element.addEventListener("click", dropRepeatedClick, { capture: true });

    parent.appendChild(this.element);
    this._register(toDisposable(() => this.element.remove()));
    this._register(controller.onDidChangeViewState(() => this.sync()));
    this._register(controller.onDidRequestLabelEdit(() => this.focusLabel()));
    this.sync();
  }

  /**
   * The default colors and swatches are read from the theme variables, so a call after the host
   * changes the variables picks up the change.
   */
  refresh(): void {
    this.shown = undefined;
    this.sync();
  }

  private sync(): void {
    const subject = this.subject();
    const shown = this.shown;
    if (subject.kind === "player" && shown?.kind === "player" && shown.id === subject.player.id) {
      shown.update(subject.player);
      return;
    }
    if (subject.kind === "line" && shown?.kind === "line" && shown.id === subject.line.id) {
      shown.update(subject.line);
      return;
    }
    if (subject.kind === "drawing" && shown?.kind === "drawing") {
      shown.update();
      return;
    }
    if (subject.kind === "none" && shown?.kind === "none") {
      return;
    }
    replaceKeepingFocus(this.element, this.focusFallback, () => {
      this.shown = this.rebuild(subject);
    });
  }

  private subject(): Subject {
    if (this.controller.getViewState().isDrawing) {
      return { kind: "drawing" };
    }
    const player = this.controller.getSelectedPlayer();
    if (player !== undefined) {
      return { kind: "player", player };
    }
    const line = this.controller.getSelectedLine();
    if (line !== undefined) {
      return { kind: "line", line };
    }
    return { kind: "none" };
  }

  private focusLabel(): void {
    this.labelInput?.focus({ preventScroll: true });
    this.labelInput?.select();
  }

  private rebuild(subject: Subject): ShownControls {
    this.element.replaceChildren();
    this.labelInput = undefined;
    switch (subject.kind) {
      case "player": {
        this.nameGroup(this.element, this.messages.player);
        const update = this.addPlayerControls();
        update(subject.player);
        return { kind: "player", id: subject.player.id, update };
      }
      case "line": {
        this.nameGroup(this.element, this.messages.line);
        const update = this.addLineControls();
        update(subject.line);
        return { kind: "line", id: subject.line.id, update };
      }
      case "drawing": {
        this.nameGroup(this.element, this.messages.line);
        const update = this.addDrawingControls();
        update();
        return { kind: "drawing", update };
      }
      case "none":
        this.element.removeAttribute("role");
        this.element.removeAttribute("aria-label");
        return { kind: "none" };
    }
  }

  private addPlayerControls(): (player: Player) => void {
    const { controller, messages } = this;
    // Reading the theme computes the styles of the buttons already built, and a button styled
    // before it is marked as pressed fades into the pressed look. So the theme is read first.
    const read = createThemeReader(this.element);
    const colors = this.colorOptions(read);
    const defaultColor = read("playerColor");
    const setLabel = this.addLabel(messages.label);
    const setShape = this.addChoices(messages.shape, PLAYER_SHAPE_VALUES, messages.shapes, (v) =>
      controller.updateSelectedPlayer({ shape: v }),
    );
    // Eight swatches, outline and solid for the default color and each of the three colors.
    // Instead of a separate "solid or outline" choice, both are picked at once. The default
    // swatches leave the color to the theme, so a player keeps following the host's
    // --playmaker-player-color.
    const choices = PLAYER_FILL_VALUES.flatMap((fill) =>
      colors.map(({ name, value }) => ({
        name: messages.swatch(name, messages.fills[fill]),
        fill,
        value,
      })),
    );
    const swatches = this.addSwatches(choices, ({ value, fill }) =>
      controller.updateSelectedPlayer({
        color: value ?? null,
        fill: fill === DEFAULT_PLAYER_FILL ? null : fill,
      }),
    );
    swatches.paintDefault(defaultColor);
    this.addDelete();
    return (player) => {
      setLabel(player.label);
      setShape(player.shape);
      const fill = player.fill ?? DEFAULT_PLAYER_FILL;
      swatches.press((choice) => showsColor(choice, player.color) && choice.fill === fill);
    };
  }

  private addLineControls(): (line: Line) => void {
    const { controller, messages } = this;
    // Read before the buttons are built, as for a player.
    const read = createThemeReader(this.element);
    const choices = this.colorOptions(read).map((color) => ({ ...color, fill: "solid" as const }));
    const setKind = this.addChoices(messages.kind, LINE_KIND_VALUES, messages.kinds, (v) =>
      controller.updateSelectedLine({ kind: v }),
    );
    const setInterpolation = this.addChoices(
      messages.interpolation,
      LINE_INTERPOLATION_VALUES,
      messages.interpolations,
      (v) => controller.updateSelectedLine({ interpolation: v }),
    );
    const swatches = this.addSwatches(choices, ({ value }) =>
      controller.updateSelectedLine({ color: value ?? null }),
    );
    this.addDelete();
    return (line) => {
      setKind(line.kind);
      setInterpolation(line.interpolation);
      // The theme's default color differs by kind, so the default swatch follows the kind. The
      // read comes after the kind and the path are marked, so it styles their buttons as pressed.
      swatches.paintDefault(read(LINE_COLOR_TOKENS[line.kind]));
      swatches.press((choice) => showsColor(choice, line.color));
    };
  }

  // The two ways out of a drawing, which are otherwise a double-click or Enter, and Esc. With no
  // text on the screen to say so, the buttons are what shows that a line is waiting to be finished.
  // Finish cannot be pressed until a point is placed: with only the starting player there is no
  // line to add, and a commit drops the drawing as Cancel does.
  private addDrawingControls(): () => void {
    const { controller, messages, shortcuts } = this;
    const finish = createIconButton("finish", messages.finishLine, () => {
      if (finish.getAttribute("aria-disabled") !== "true") {
        controller.commitLine();
      }
    });
    finish.classList.add("playmaker-toolbar__button--primary");
    finish.title = withShortcut(messages.finishLine, shortcuts.finishLine);
    const cancel = createIconButton("cancel", messages.cancelLine, () =>
      controller.cancelInteraction(),
    );
    cancel.title = withShortcut(messages.cancelLine, shortcuts.cancelLine);
    this.element.append(finish, cancel);
    return () => {
      finish.setAttribute("aria-disabled", String(!controller.getViewState().canFinishLine));
    };
  }

  /** The theme's default color, then the palette colors read from the theme. */
  private colorOptions(read: ThemeReader): ColorOption[] {
    return [
      { name: this.messages.defaultColor, value: undefined },
      ...SWATCH_TOKENS.map((token) => ({ name: this.messages.colors[token], value: read(token) })),
    ];
  }

  private addDelete(): void {
    const { controller, messages, shortcuts } = this;
    const button = createIconButton("delete", messages.delete, () => controller.deleteSelection());
    button.title = withShortcut(messages.delete, shortcuts.delete);
    this.element.appendChild(button);
  }

  private nameGroup(group: HTMLElement, name: string): void {
    group.setAttribute("role", "group");
    group.setAttribute("aria-label", name);
  }

  private addGroup(className: string, name: string): HTMLElement {
    const group = document.createElement("div");
    group.className = className;
    this.nameGroup(group, name);
    this.element.appendChild(group);
    return group;
  }

  /**
   * The label input. Typing shows the label on the diagram at once; leaving the input commits it
   * as one edit. Enter commits and hands the keys back to the canvas, so placing the next player
   * needs no click on the canvas first, and Esc drops what was typed. Keys that confirm or cancel
   * an IME conversion are left to the IME.
   */
  private addLabel(name: string): (value: string) => void {
    const { controller } = this;
    const input = document.createElement("input");
    input.type = "text";
    input.className = "playmaker-toolbar__input";
    // The placeholder is the only text that says what the input is for, and it goes away with the
    // first character, so the name is set for assistive technology as well.
    input.placeholder = name;
    input.setAttribute("aria-label", name);
    let committed = "";
    input.addEventListener("input", () => controller.previewLabel(input.value));
    input.addEventListener("change", () => controller.updateSelectedPlayer({ label: input.value }));
    input.addEventListener("keydown", (e) => {
      // Safari reports the key that ends an IME conversion with isComposing false, and only
      // keyCode 229 tells it apart.
      if (e.isComposing || e.keyCode === 229) {
        return;
      }
      if (e.key === "Escape") {
        input.value = committed;
        controller.discardLabelDraft();
      }
      if (e.key === "Enter" || e.key === "Escape") {
        // Moving the focus away fires change, which commits a typed label.
        this.focusFallback.focus({ preventScroll: true });
      }
    });
    this.labelInput = input;
    this.element.appendChild(input);
    // While a label is typed, the input holds the typing, and the player's committed label must
    // not overwrite it. Any edit commits the typing before the controls are told about it.
    return (value) => {
      if (controller.getViewState().isTypingLabel) {
        return;
      }
      committed = value;
      input.value = value;
    };
  }

  /** A row of color swatches. The chosen choice is passed to onChange. */
  private addSwatches<T extends SwatchChoice>(
    choices: readonly T[],
    onChange: (choice: T) => void,
  ): SwatchRow<T> {
    const group = this.addGroup("playmaker-toolbar__swatches", this.messages.color);
    const swatches = choices.map((choice) => {
      const btn = createSwatch(choice, () => onChange(choice));
      group.appendChild(btn);
      return { btn, choice };
    });
    return {
      press: (isPressed) => {
        for (const { btn, choice } of swatches) {
          btn.setAttribute("aria-pressed", String(isPressed(choice)));
        }
      },
      paintDefault: (color) => {
        for (const { btn, choice } of swatches) {
          if (choice.value === undefined) {
            paintSwatch(btn, choice.fill, color);
          }
        }
      },
    };
  }

  /**
   * A row of joined buttons, one per option, with the current one pressed. With two or three
   * options, buttons show every choice at once and take one click, where a dropdown takes two.
   * Each option is drawn by the icon of the same name.
   */
  private addChoices<T extends IconName>(
    name: string,
    options: readonly T[],
    optionNames: Readonly<Record<T, string>>,
    onChange: (v: T) => void,
  ): (value: T) => void {
    const group = this.addGroup("playmaker-toolbar__segment", name);
    const buttons = options.map((option) => {
      const btn = createIconButton(option, optionNames[option], () => onChange(option));
      group.appendChild(btn);
      return { btn, option };
    });
    return (value) => {
      for (const { btn, option } of buttons) {
        btn.setAttribute("aria-pressed", String(option === value));
      }
    };
  }
}
