import type { FieldState, FieldZone } from "../model/play-data.js";
import type { FieldPosition } from "../model/player.js";

/**
 * Width between the sidelines. The rule says 160 feet (53⅓ yards), but it is rounded to 53 yards
 * so that the center (26.5) lands on a 0.5 yard grid point. The difference from the real
 * dimension is 1 foot, which does not show in the diagram.
 */
export const FIELD_WIDTH_YARDS = 53;

/**
 * Vertical length shown in the middle zone. The red zone windows are deeper than this so that
 * the yard numbers are not cut off at the edge. zoneWindowLength gives the length per window.
 */
export const ZONE_WINDOW_LENGTH_YARDS = 30;

/**
 * Distance (in yards) from the center of the field to the hash marks, per league.
 * The gap between the left and right hashes is 40 feet in the NCAA, 18.5 feet in the NFL, and
 * 53⅓ feet in the NFHS. The values are rounded to grid points (0.5 yard steps) so that players
 * can be placed on the hashes. There is no API for the consumer to pick a league; the diagram
 * is drawn with DEFAULT_FIELD_LEAGUE.
 */
export const HASH_CENTER_OFFSET_YARDS_BY_LEAGUE = {
  ncaa: 6.5,
  nfl: 3,
  nfhs: 9,
} as const;

export type FieldLeague = keyof typeof HASH_CENTER_OFFSET_YARDS_BY_LEAGUE;

/** Fields in Japan are usually lined with the NCAA hash spacing. */
export const DEFAULT_FIELD_LEAGUE: FieldLeague = "ncaa";

/**
 * Depth shown in the red zone windows, from the goal line back. It is wider than the actual red
 * zone (20 yards) so the 20 yard line does not sit on the window edge with its numbers cut off.
 */
export const RED_ZONE_DEPTH_YARDS = 25;

/** Yard line interval. browser draws the lines; shared so grid dots are not placed on them. */
export const YARD_LINE_INTERVAL_YARDS = 5;

/** End zone depth. Absolute yards run from -10 at the own end line to 110 at the opponent's. */
export const END_ZONE_DEPTH_YARDS = 10;

export interface YardWindow {
  /** Absolute yard of the near side of the window (screen bottom, behind the offense). */
  readonly startYard: number;
  /** Absolute yard of the far side of the window (screen top, ahead of the offense). */
  readonly endYard: number;
}

/**
 * Range of absolute yards shown for a zone. Absolute yards put the own goal line at 0 and the
 * opponent's goal line at 100, growing toward the offense direction (screen top). The red zone
 * windows show the end zone as well.
 */
export function fieldZoneWindow(zone: FieldZone): YardWindow {
  switch (zone) {
    case "own-redzone":
      return { startYard: -END_ZONE_DEPTH_YARDS, endYard: RED_ZONE_DEPTH_YARDS };
    case "redzone":
      return { startYard: 100 - RED_ZONE_DEPTH_YARDS, endYard: 100 + END_ZONE_DEPTH_YARDS };
    case "middle": {
      const half = ZONE_WINDOW_LENGTH_YARDS / 2;
      return { startYard: 50 - half, endYard: 50 + half };
    }
  }
}

export function zoneWindowLength(zone: FieldZone): number {
  const { startYard, endYard } = fieldZoneWindow(zone);
  return endYard - startYard;
}

/** Width to vertical length ratio of the zone window. Red zone windows are taller than middle. */
export function fieldWindowAspect(zone: FieldZone): number {
  return FIELD_WIDTH_YARDS / zoneWindowLength(zone);
}

/**
 * Clamps a position into the zone window (between the sidelines laterally, edge to edge
 * vertically). Keeps a drag released off screen or a click in the margin from placing a
 * player or point at an invisible position.
 */
export function clampToZoneWindow(position: FieldPosition, field: FieldState): FieldPosition {
  const { startYard, endYard } = fieldZoneWindow(field.zone);
  return {
    lateralYard: Math.min(Math.max(position.lateralYard, 0), FIELD_WIDTH_YARDS),
    downfieldYard: Math.min(
      Math.max(position.downfieldYard, startYard - field.losYard),
      endYard - field.losYard,
    ),
  };
}

/**
 * Number painted on the field (1..50) for an absolute yard. Counted from both goals (...40, 50,
 * 40...). Returns null for the goal lines and the end zones, where no number is painted.
 */
export function displayYardNumber(absoluteYard: number): number | null {
  if (absoluteYard <= 0 || absoluteYard >= 100) {
    return null;
  }
  return 50 - Math.abs(50 - absoluteYard);
}

/** Returns the absolute yards inside the zone window that are multiples of stepYards, ascending. */
export function yardLinesInWindow(zone: FieldZone, stepYards: number): number[] {
  if (stepYards <= 0) {
    throw new Error("Playmaker: stepYards must be a positive number.");
  }
  const { startYard, endYard } = fieldZoneWindow(zone);
  const lines: number[] = [];
  // A non-integer stepYards accumulates error over repeated additions, so a little slack
  // keeps the line at the far edge of the window from being dropped.
  const first = Math.ceil(startYard / stepYards) * stepYards;
  for (let y = first; y <= endYard + 1e-9; y += stepYards) {
    lines.push(y);
  }
  return lines;
}

export interface CanvasPoint {
  readonly x: number;
  readonly y: number;
}

/**
 * Which part of the zone window the viewport shows, for a screen too small to press a marker on
 * with the whole window in it.
 */
export interface FieldView {
  /** How many times the size at which the whole zone window fits the viewport. At least 1. */
  readonly zoom: number;
  /** The point of the field at the center of the viewport. */
  readonly center: { readonly lateralYard: number; readonly absoluteYard: number };
}

/**
 * At 4 times the fitted size a marker is as wide as a fingertip on a phone held upright, where
 * the field is 7 px to the yard.
 */
export const MAX_FIELD_ZOOM = 4;

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

/**
 * Fits the zone window into the center of the viewport, keeping its aspect ratio, or shows the
 * part of it a view asks for, and converts between yards and Canvas px. Field lines and numbers
 * use absolute yards; players and lines use positions relative to the LOS (FieldPosition).
 */
export class FieldGeometry {
  readonly viewportWidth: number;
  readonly viewportHeight: number;
  readonly zone: FieldZone;
  /** Absolute yard of the LOS. The downfieldYard of a FieldPosition is the distance from here. */
  readonly losYard: number;
  readonly yardWindow: YardWindow;
  /**
   * The view as it is shown: the zoom within 1 and MAX_FIELD_ZOOM, and the center moved so that
   * the viewport shows no more of the margin around the field than it does with the whole window
   * in it. Along a side where the field is no larger than the viewport, it is in the middle.
   */
  readonly view: FieldView;
  /** Pixels per yard. The same value vertically and horizontally. */
  readonly scale: number;
  readonly fieldPixelWidth: number;
  readonly fieldPixelHeight: number;
  /** Canvas coordinates of the field's top left; the margin left by the aspect ratio mismatch. */
  readonly offsetX: number;
  readonly offsetY: number;
  /** Pixels per yard with the whole zone window in the viewport. */
  private readonly fitScale: number;

  /** Without a view, the whole zone window is shown. */
  constructor(viewportWidth: number, viewportHeight: number, field: FieldState, view?: FieldView) {
    this.viewportWidth = viewportWidth;
    this.viewportHeight = viewportHeight;
    this.zone = field.zone;
    this.losYard = field.losYard;
    this.yardWindow = fieldZoneWindow(field.zone);
    const { startYard, endYard } = this.yardWindow;
    const windowLength = endYard - startYard;
    const w = Math.max(0, viewportWidth);
    const h = Math.max(0, viewportHeight);
    this.fitScale = Math.min(w / FIELD_WIDTH_YARDS, h / windowLength);
    const zoom = clamp(view?.zoom ?? 1, 1, MAX_FIELD_ZOOM);
    this.scale = this.fitScale * zoom;
    this.fieldPixelWidth = FIELD_WIDTH_YARDS * this.scale;
    this.fieldPixelHeight = windowLength * this.scale;
    // Half of what the viewport shows, in yards. Not read where the field is no larger than the
    // viewport, which includes a viewport of size 0, whose scale cannot divide.
    const halfWidth = w / (2 * this.scale);
    const halfHeight = h / (2 * this.scale);
    const middle = { lateralYard: FIELD_WIDTH_YARDS / 2, absoluteYard: (startYard + endYard) / 2 };
    const center = view?.center ?? middle;
    this.view = {
      zoom,
      center: {
        lateralYard:
          this.fieldPixelWidth <= w
            ? middle.lateralYard
            : clamp(center.lateralYard, halfWidth, FIELD_WIDTH_YARDS - halfWidth),
        absoluteYard:
          this.fieldPixelHeight <= h
            ? middle.absoluteYard
            : clamp(center.absoluteYard, startYard + halfHeight, endYard - halfHeight),
      },
    };
    this.offsetX = w / 2 - this.view.center.lateralYard * this.scale;
    this.offsetY = h / 2 - (endYard - this.view.center.absoluteYard) * this.scale;
  }

  /**
   * The view after a gesture that takes the point of the field at `from` to `to`, both in Canvas
   * px, and multiplies the zoom by `factor`: two fingers that spread apart or slide together, or
   * one that drags the field. The result is as asked; the geometry built from it keeps the zoom
   * and the center within their limits.
   */
  viewMovedBy(from: CanvasPoint, to: CanvasPoint, factor: number): FieldView {
    const zoom = clamp(this.view.zoom * factor, 1, MAX_FIELD_ZOOM);
    const scale = this.fitScale * zoom;
    if (scale <= 0) {
      return this.view;
    }
    return {
      zoom,
      center: {
        lateralYard: this.lateralYardForX(from.x) - (to.x - this.viewportWidth / 2) / scale,
        absoluteYard: this.absoluteYardForY(from.y) + (to.y - this.viewportHeight / 2) / scale,
      },
    };
  }

  xForLateralYard(lateralYard: number): number {
    return this.offsetX + lateralYard * this.scale;
  }

  yForAbsoluteYard(absoluteYard: number): number {
    return this.offsetY + (this.yardWindow.endYard - absoluteYard) * this.scale;
  }

  toCanvas(position: FieldPosition): CanvasPoint {
    return {
      x: this.xForLateralYard(position.lateralYard),
      y: this.yForAbsoluteYard(this.losYard + position.downfieldYard),
    };
  }

  // With a size 0 viewport, scale is 0 and cannot divide; return the field's top left, not NaN.
  lateralYardForX(x: number): number {
    return this.scale > 0 ? (x - this.offsetX) / this.scale : 0;
  }

  absoluteYardForY(y: number): number {
    return this.scale > 0
      ? this.yardWindow.endYard - (y - this.offsetY) / this.scale
      : this.yardWindow.endYard;
  }

  fromCanvas(point: CanvasPoint): FieldPosition {
    return {
      lateralYard: this.lateralYardForX(point.x),
      downfieldYard: this.absoluteYardForY(point.y) - this.losYard,
    };
  }

  /** Inclusive of both edges. */
  containsYard(absoluteYard: number): boolean {
    return absoluteYard >= this.yardWindow.startYard && absoluteYard <= this.yardWindow.endYard;
  }
}
