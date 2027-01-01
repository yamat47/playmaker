import {
  type CanvasPoint,
  Disposable,
  Emitter,
  FieldGeometry,
  type FieldPosition,
  type FieldView,
  type ImageExportOptions,
  type SceneData,
  toDisposable,
} from "../../common/index.js";
import { loadFieldFont } from "../theme/field-font-face.js";
import { createThemeReader } from "../theme/theme-reader.js";
import { renderSceneToPng } from "./export-png.js";
import {
  createDefaultLayers,
  type EditorDecorations,
  paintLayers,
  renderFrameFor,
  type SurfaceLayers,
} from "./layer.js";

/**
 * Owns the canvas size, the DPR, and when to redraw, and draws the given diagram layer by layer.
 * What to draw (preview composition, selection highlight) is decided by whoever passes the diagram.
 */
export class CanvasSurface extends Disposable {
  readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly layers: SurfaceLayers;
  private scene: SceneData;
  private decorations: EditorDecorations | undefined;
  // The part of the field that is shown, or undefined for the whole zone window.
  private view: FieldView | undefined;
  private readonly _onDidChangeView = this._register(new Emitter<void>());
  /** Fires when the part of the field that is shown changes. */
  readonly onDidChangeView = this._onDidChangeView.event;
  private frameRequest: number | undefined;
  private dpr = 0;
  // Removes the DPR watchers all at once on dispose.
  private readonly lifetime = new AbortController();

  constructor(
    parent: HTMLElement,
    scene: SceneData,
    decorations: EditorDecorations | undefined,
    layers: SurfaceLayers = createDefaultLayers(),
  ) {
    super();
    this.scene = scene;
    this.decorations = decorations;
    this.layers = layers;

    this.canvas = document.createElement("canvas");
    this.canvas.className = "playmaker-canvas";
    parent.appendChild(this.canvas);
    this._register(toDisposable(() => this.canvas.remove()));

    const ctx = this.canvas.getContext("2d");
    if (!ctx) {
      throw new Error("Playmaker: could not get a 2D canvas context.");
    }
    this.ctx = ctx;

    const observer = new ResizeObserver(() => this.resize());
    observer.observe(parent);
    this._register(
      toDisposable(() => {
        observer.disconnect();
        this.lifetime.abort();
        this.cancelFrame();
      }),
    );

    // The first draw is left to the ResizeObserver notification after observe. When constructed,
    // the host has not placed the toolbar, so a draw here would be thrown away by the
    // resize that follows.
    this.watchDevicePixelRatio();
    this.redrawWhenFontLoads();
  }

  /** Theme variables are re-read per draw, so a call after the host changes them takes effect. */
  refresh(): void {
    this.invalidate();
  }

  /**
   * Replaces the diagram and the editing decorations. Drawing happens on the next frame, so
   * replacing them any number of times within the same frame draws only once.
   * Omitting the decorations skips editing-only layers like the grid and selection highlight
   * (view mode).
   */
  setScene(scene: SceneData, decorations: EditorDecorations | undefined): void {
    this.scene = scene;
    this.decorations = decorations;
    this.invalidate();
  }

  /** Converts clientX / clientY of a mouse event into a position in yards on the field. */
  clientToYard(clientX: number, clientY: number): FieldPosition {
    const rect = this.canvas.getBoundingClientRect();
    return this.measure().fromCanvas({ x: clientX - rect.left, y: clientY - rect.top });
  }

  /** Whether the canvas shows a part of the zone window, larger, rather than the whole of it. */
  get isZoomed(): boolean {
    return this.view !== undefined;
  }

  /**
   * Takes the point of the field at `from` to `to`, both in client coordinates, and multiplies the
   * zoom by `factor`. The zoom stops at the whole zone window and at MAX_FIELD_ZOOM, and the field
   * does not leave the canvas.
   */
  moveView(from: CanvasPoint, to: CanvasPoint, factor: number): void {
    const rect = this.canvas.getBoundingClientRect();
    const local = ({ x, y }: CanvasPoint): CanvasPoint => ({ x: x - rect.left, y: y - rect.top });
    this.setView(this.measure().viewMovedBy(local(from), local(to), factor));
  }

  /** Shows the whole zone window again. */
  showWholeField(): void {
    this.setView(undefined);
  }

  /** A length in CSS px on the canvas as a length in yards at the scale the field is drawn. */
  pxToYards(px: number): number {
    const { scale } = this.measure();
    return scale > 0 ? px / scale : 0;
  }

  /**
   * Exports the given play diagram as a PNG (Blob) with the colors of the screen's theme variables.
   * The colors are fixed at call time: if the host reverts the variables while the font loads, or
   * if it disposes and the canvas leaves the host, the exported colors do not change.
   */
  exportToPngBlob(data: SceneData, options?: ImageExportOptions): Promise<Blob> {
    return renderSceneToPng(data, createThemeReader(this.host), this.layers, options);
  }

  /**
   * Draws with the fallback font first to avoid a blank screen, then redraws once the bundled font
   * has loaded.
   */
  private redrawWhenFontLoads(): void {
    void loadFieldFont().then(() => {
      if (!this.isDisposed) {
        this.invalidate();
      }
    });
  }

  /** Rebuilds the drawing buffer to match the container size and the DPR. */
  private resize(): void {
    const dpr = window.devicePixelRatio || 1;
    const { clientWidth, clientHeight } = this.host;
    const width = Math.max(1, Math.round(clientWidth * dpr));
    const height = Math.max(1, Math.round(clientHeight * dpr));
    // Even if the element resized, the drawn diagram is reusable if the buffer size and DPR match.
    if (width === this.canvas.width && height === this.canvas.height && dpr === this.dpr) {
      return;
    }
    this.dpr = dpr;
    this.canvas.width = width;
    this.canvas.height = height;
    // From here on, drawing uses CSS px coordinates. The geometry is computed in CSS px as well.
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    // Rebuilding the buffer clears its contents, so draw now instead of waiting for the next frame.
    this.cancelFrame();
    this.render();
  }

  // A resolution media query fires change only once, when it no longer matches the current DPR.
  // Each time the browser zoom or the monitor changes, it is re-attached with the new DPR.
  private watchDevicePixelRatio(): void {
    const query = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
    query.addEventListener(
      "change",
      () => {
        this.resize();
        this.watchDevicePixelRatio();
      },
      { once: true, signal: this.lifetime.signal },
    );
  }

  private invalidate(): void {
    // No drawing before the initial size is known. resize draws once it is.
    if (this.frameRequest !== undefined || this.dpr === 0) {
      return;
    }
    this.frameRequest = requestAnimationFrame(() => {
      this.frameRequest = undefined;
      this.render();
    });
  }

  private cancelFrame(): void {
    if (this.frameRequest !== undefined) {
      cancelAnimationFrame(this.frameRequest);
      this.frameRequest = undefined;
    }
  }

  private render(): void {
    const frame = renderFrameFor(this.measure(), this.scene, createThemeReader(this.host));
    paintLayers(this.ctx, this.layers, frame, this.decorations);
  }

  private measure(): FieldGeometry {
    const { clientWidth, clientHeight } = this.host;
    return new FieldGeometry(clientWidth, clientHeight, this.scene.field, this.view);
  }

  /**
   * Keeps the view as the geometry shows it, so a drag past an edge does not have to be dragged
   * back before the field moves again, and keeps no view at all at zoom 1, which is the whole
   * window wherever its center was asked to be.
   */
  private setView(asked: FieldView | undefined): void {
    const before = this.measure().view;
    this.view = asked;
    const shown = this.measure().view;
    this.view = shown.zoom > 1 ? shown : undefined;
    if (
      shown.zoom !== before.zoom ||
      shown.center.lateralYard !== before.center.lateralYard ||
      shown.center.absoluteYard !== before.center.absoluteYard
    ) {
      this._onDidChangeView.fire();
      this.invalidate();
    }
  }

  // The size and the theme variables are read from the element the canvas was placed in.
  private get host(): HTMLElement {
    return this.canvas.parentElement ?? this.canvas;
  }
}
