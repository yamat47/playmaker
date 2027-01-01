import {
  FIELD_ZONE_LABELS,
  type FieldZone,
  type LineInterpolation,
  type LineKind,
  type PlayerFill,
  type PlayerShape,
} from "../../common/index.js";
import type { SwatchToken } from "../theme/palette.js";

/** Languages the built-in UI ships. The host picks one at construction. */
export const PLAYMAKER_LOCALE_VALUES = ["en", "ja"] as const;

export type PlaymakerLocale = (typeof PLAYMAKER_LOCALE_VALUES)[number];

/**
 * Every string the toolbar carries. Its buttons show pictures, so most of these are names read by
 * assistive technology and shown as tooltips. Sentences whose word order differs between
 * languages are functions, so each dictionary decides the order itself.
 */
export interface Messages {
  /** Names the palette, the group of buttons that choose what a press on the field does. */
  readonly tools: string;
  /** The tool that selects and moves. The other tools are named after what they place. */
  readonly select: string;
  readonly undo: string;
  readonly redo: string;
  readonly delete: string;
  /** Finishes the line being drawn at its last placed point. */
  readonly finishLine: string;
  /** Drops the line being drawn. */
  readonly cancelLine: string;
  /** Names the control that chooses the zone. */
  readonly zoneLabel: string;
  readonly zone: Readonly<Record<FieldZone, string>>;
  /** Mirrors the whole play. */
  readonly flip: string;
  /** Ends a zoom: the field is drawn whole again. */
  readonly showWholeField: string;
  readonly playerLimit: (maxPlayers: number) => string;
  readonly lineLimit: (maxLines: number) => string;
  /** The tool that places a player, and the group of a selected player's controls. */
  readonly player: string;
  /** The group of a selected line's controls, and of the controls shown while one is drawn. */
  readonly line: string;
  readonly label: string;
  readonly shape: string;
  readonly color: string;
  readonly kind: string;
  readonly interpolation: string;
  readonly shapes: Readonly<Record<PlayerShape, string>>;
  readonly fills: Readonly<Record<PlayerFill, string>>;
  /** The kinds of line, which also name the tools that draw them. */
  readonly kinds: Readonly<Record<LineKind, string>>;
  readonly interpolations: Readonly<Record<LineInterpolation, string>>;
  readonly colors: Readonly<Record<SwatchToken, string>>;
  /** Name of the swatch that leaves the color to the theme. */
  readonly defaultColor: string;
  /** Name of a player swatch, from the color name and the fill name. */
  readonly swatch: (color: string, fill: string) => string;
}

export const en: Messages = {
  tools: "Tools",
  select: "Select",
  undo: "Undo",
  redo: "Redo",
  delete: "Delete",
  finishLine: "Finish the line",
  cancelLine: "Cancel the line",
  zoneLabel: "Ball position",
  zone: FIELD_ZONE_LABELS,
  flip: "Flip left and right",
  showWholeField: "Show the whole field",
  playerLimit: (maxPlayers) => `Up to ${maxPlayers} players`,
  lineLimit: (maxLines) => `Up to ${maxLines} lines`,
  player: "Player",
  line: "Line",
  label: "Label",
  shape: "Shape",
  color: "Color",
  kind: "Kind",
  interpolation: "Path",
  shapes: { circle: "Circle", square: "Square" },
  fills: { outline: "Outline", solid: "Solid" },
  kinds: { route: "Route", block: "Block", motion: "Motion" },
  interpolations: { straight: "Straight", bezier: "Curved" },
  colors: { swatch2: "Red", swatch3: "Blue", swatch4: "Green" },
  defaultColor: "Default",
  swatch: (color, fill) => `${color} ${fill.toLowerCase()}`,
};
