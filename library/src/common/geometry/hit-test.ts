import type { Line } from "../model/line.js";
import type { FieldPosition, Player } from "../model/player.js";
import { PLAYER_RADIUS_YARDS } from "../model/player.js";
import { drawnLinePath } from "./line-path.js";
import { segments } from "./polyline.js";

/**
 * Returns the topmost drawn player overlapping target. Later elements are drawn on top, so the
 * search runs from the end. Square players are also hit by their circumscribed circle; the
 * difference is too small to justify a per-shape hit test.
 */
export function hitTestPlayer(
  players: readonly Player[],
  target: FieldPosition,
  radiusYards: number = PLAYER_RADIUS_YARDS,
): Player | undefined {
  if (radiusYards <= 0) {
    throw new Error("Playmaker: radiusYards must be a positive number.");
  }
  const r2 = radiusYards * radiusYards;
  for (const player of [...players].reverse()) {
    const dx = player.position.lateralYard - target.lateralYard;
    const dy = player.position.downfieldYard - target.downfieldYard;
    if (dx * dx + dy * dy <= r2) {
      return player;
    }
  }
  return undefined;
}

/**
 * The player whose marker lies nearest to target, with the gap between the two: 0 on the marker,
 * and at most reachYards. A pointer that is not a point, such as a fingertip, presses what is
 * nearest to it rather than what is drawn on top. Of two players as near, the one drawn on top.
 */
export function nearestPlayer(
  players: readonly Player[],
  target: FieldPosition,
  reachYards: number,
): { readonly player: Player; readonly gap: number } | undefined {
  let nearest: { readonly player: Player; readonly gap: number } | undefined;
  for (const player of [...players].reverse()) {
    const gap = Math.max(0, pointDistance(target, player.position) - PLAYER_RADIUS_YARDS);
    if (gap <= reachYards && (nearest === undefined || gap < nearest.gap)) {
      nearest = { player, gap };
    }
  }
  return nearest;
}

/**
 * Distance (in yards) within which a line counts as hit. The line width is too thin to grab, so
 * this is kept separate from it. It is smaller than the player radius, which makes lines harder
 * to grab when pressing near a player.
 */
export const LINE_HIT_TOLERANCE_YARDS = 0.6;

export function distanceToSegment(p: FieldPosition, a: FieldPosition, b: FieldPosition): number {
  const abx = b.lateralYard - a.lateralYard;
  const aby = b.downfieldYard - a.downfieldYard;
  const apx = p.lateralYard - a.lateralYard;
  const apy = p.downfieldYard - a.downfieldYard;
  const lenSq = abx * abx + aby * aby;
  // If a and b are the same point, use the distance to a.
  const t = lenSq > 0 ? Math.max(0, Math.min(1, (apx * abx + apy * aby) / lenSq)) : 0;
  const dx = apx - t * abx;
  const dy = apy - t * aby;
  return Math.sqrt(dx * dx + dy * dy);
}

/** +Infinity when there are no points. */
function distanceToPolyline(p: FieldPosition, points: readonly FieldPosition[]): number {
  const only = points.length === 1 ? points[0] : undefined;
  if (only !== undefined) {
    return pointDistance(p, only);
  }
  let min = Number.POSITIVE_INFINITY;
  for (const [a, b] of segments(points)) {
    min = Math.min(min, distanceToSegment(p, a, b));
  }
  return min;
}

/**
 * Returns the topmost drawn line overlapping target. The distance is measured to the same
 * polyline used for drawing (`drawnLinePath`), so curves are hit exactly as they appear, and the
 * part of a line hidden under the marker it ends on is not hit. A line without its start player
 * is not drawn, so it is not hit either.
 */
export function hitTestLine(
  lines: readonly Line[],
  players: readonly Player[],
  target: FieldPosition,
  toleranceYards: number = LINE_HIT_TOLERANCE_YARDS,
): Line | undefined {
  if (toleranceYards <= 0) {
    throw new Error("Playmaker: toleranceYards must be a positive number.");
  }
  for (const line of [...lines].reverse()) {
    if (distanceToPolyline(target, drawnLinePath(line, players)) <= toleranceYards) {
      return line;
    }
  }
  return undefined;
}

/**
 * The drawn line nearest to target, with the gap between target and the band in which the line
 * counts as hit: 0 inside the band, and at most reachYards. Of two lines as near, the one drawn
 * on top.
 */
export function nearestLine(
  lines: readonly Line[],
  players: readonly Player[],
  target: FieldPosition,
  reachYards: number,
): { readonly line: Line; readonly gap: number } | undefined {
  let nearest: { readonly line: Line; readonly gap: number } | undefined;
  for (const line of [...lines].reverse()) {
    const distance = distanceToPolyline(target, drawnLinePath(line, players));
    const gap = Math.max(0, distance - LINE_HIT_TOLERANCE_YARDS);
    if (gap <= reachYards && (nearest === undefined || gap < nearest.gap)) {
      nearest = { line, gap };
    }
  }
  return nearest;
}

/** Radius (in yards) for grabbing the waypoint and end point handles of the selected line. */
export const WAYPOINT_HANDLE_RADIUS_YARDS = 0.9;

export function pointDistance(a: FieldPosition, b: FieldPosition): number {
  return Math.hypot(a.lateralYard - b.lateralYard, a.downfieldYard - b.downfieldYard);
}

/** The handles shown on the selected line. */
export interface LineHandles {
  readonly waypointHandles: readonly FieldPosition[];
  /** Where the line is drawn to, which is the end point unless the line stops at a marker. */
  readonly endpointHandle: FieldPosition;
  /**
   * Halfway along each segment; dragging one inserts a waypoint there, which bends the line.
   * Empty at the waypoint limit.
   */
  readonly insertHandles: readonly FieldPosition[];
}

/** The grabbed handle and its position when a line handle is hit. */
export type LineHandleHit =
  | { readonly kind: "endpoint"; readonly point: FieldPosition }
  | { readonly kind: "waypoint"; readonly index: number; readonly point: FieldPosition }
  | { readonly kind: "insert"; readonly index: number; readonly point: FieldPosition };

/**
 * The handles in the order they are tested: the end point before the waypoints, so that an attempt
 * to move the tip is not stolen by the last waypoint, and later waypoints first, because they are
 * drawn in front. Insert handles come last: on a short segment they sit close to the points that
 * bound it, and moving an existing point is the likelier intent.
 */
function handlesInHitOrder(handles: LineHandles): LineHandleHit[] {
  return [
    { kind: "endpoint", point: handles.endpointHandle },
    ...handles.waypointHandles
      .map((point, index): LineHandleHit => ({ kind: "waypoint", index, point }))
      .reverse(),
    ...handles.insertHandles
      .map((point, index): LineHandleHit => ({ kind: "insert", index, point }))
      .reverse(),
  ];
}

/** Returns the line handle hit by target, the first in the order above. */
export function hitLineHandle(
  handles: LineHandles,
  target: FieldPosition,
): LineHandleHit | undefined {
  return handlesInHitOrder(handles).find(
    (hit) => pointDistance(target, hit.point) <= WAYPOINT_HANDLE_RADIUS_YARDS,
  );
}

/**
 * The line handle nearest to target, with the gap between target and the handle: 0 on it, and at
 * most reachYards. Of two handles as near, the first in the order hitLineHandle tests them.
 */
export function nearestLineHandle(
  handles: LineHandles,
  target: FieldPosition,
  reachYards: number,
): { readonly hit: LineHandleHit; readonly gap: number } | undefined {
  let nearest: { readonly hit: LineHandleHit; readonly gap: number } | undefined;
  for (const hit of handlesInHitOrder(handles)) {
    const gap = Math.max(0, pointDistance(target, hit.point) - WAYPOINT_HANDLE_RADIUS_YARDS);
    if (gap <= reachYards && (nearest === undefined || gap < nearest.gap)) {
      nearest = { hit, gap };
    }
  }
  return nearest;
}
