const SVG_NS = "http://www.w3.org/2000/svg";

/** One stroke of an icon, on a 24 by 24 grid. */
interface IconStroke {
  readonly d: string;
  /** Filled with the stroke color, for an arrowhead or one half of the flip. */
  readonly filled?: true;
  /** Drawn dashed, as the library draws a motion line. */
  readonly dash?: string;
}

// The arrowhead a route and a motion end with, pointing up and to the right.
const ARROWHEAD: IconStroke = { d: "M20 4 13.4 5.8 18.2 10.6z", filled: true };

/**
 * The pictures on the toolbar. A line tool shows the line it draws: the route its arrowhead, the
 * block its bar, the motion its dashes, so the three are told apart the way the diagram tells them.
 */
const ICONS = {
  select: [{ d: "M6 3.5v15l4-3.7 2.9 6.2 2.3-1.1-2.9-6.1H18z" }],
  player: [{ d: "M12 5.5a6.5 6.5 0 1 0 0 13 6.5 6.5 0 1 0 0-13z" }],
  route: [{ d: "M4 20 15.8 8.2" }, ARROWHEAD],
  block: [{ d: "M4 20 17 7" }, { d: "M13.5 3.5l7 7" }],
  motion: [{ d: "M4 20 15.8 8.2", dash: "2.8 3.2" }, ARROWHEAD],
  undo: [{ d: "M8.5 13.5 4 9l4.5-4.5" }, { d: "M4 9h10a5.5 5.5 0 0 1 0 11h-3" }],
  redo: [{ d: "M15.5 13.5 20 9l-4.5-4.5" }, { d: "M20 9H10a5.5 5.5 0 0 0 0 11h3" }],
  flip: [
    { d: "M12 3v18", dash: "2 2.4" },
    { d: "M8.5 7v10h-5z" },
    { d: "M15.5 7v10h5z", filled: true },
  ],
  delete: [
    { d: "M4 7h16" },
    { d: "M9.5 7V4.5h5V7" },
    { d: "M6.5 7l.9 12a1.6 1.6 0 0 0 1.6 1.5h6a1.6 1.6 0 0 0 1.6-1.5l.9-12" },
    { d: "M10 11v5.5M14 11v5.5" },
  ],
  finish: [{ d: "M5 12.5l5 5L19.5 7" }],
  cancel: [{ d: "M6 6l12 12M18 6 6 18" }],
  circle: [{ d: "M12 5a7 7 0 1 0 0 14 7 7 0 1 0 0-14z" }],
  square: [{ d: "M5.5 5.5h13v13h-13z" }],
  straight: [{ d: "M4 18 11 7l4.5 8L20 6" }],
  bezier: [{ d: "M4 18c2-9 5-12 7.5-7s5 4 8.5-5" }],
  chevron: [{ d: "M7 10l5 5 5-5" }],
  fit: [{ d: "M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" }],
} as const satisfies Record<string, readonly IconStroke[]>;

export type IconName = keyof typeof ICONS;

/**
 * An icon in the color of the text around it. It is hidden from assistive technology: the button
 * that holds it carries the name.
 */
export function createIcon(name: IconName): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  svg.classList.add("playmaker-icon");
  const strokes: readonly IconStroke[] = ICONS[name];
  for (const stroke of strokes) {
    const path = document.createElementNS(SVG_NS, "path");
    path.setAttribute("d", stroke.d);
    if (stroke.filled) {
      path.setAttribute("fill", "currentColor");
    }
    if (stroke.dash !== undefined) {
      path.setAttribute("stroke-dasharray", stroke.dash);
    }
    svg.appendChild(path);
  }
  return svg;
}
